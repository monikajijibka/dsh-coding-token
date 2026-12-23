#!/usr/bin/env node
// Mechanical structural check for a code-review ledger.
// CLI: node check-ledger.mjs <ledger.json> [--expect-triage <N>]
// Exits 0 only when findings/triage/guards, the route/scope record, and (for divide-and-verify)
// the hunter/verifier records are structurally complete; prints `ledger: OK (...)`.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const HEADER_RE = /^A=(\d+) B=(\d+) C=(\d+)$/
const DISPOSITION_RE = /^(checked-no-issue|finding:([A-Z][0-9]*-[0-9]+))$/
const FINDING_ID_RE = /^[A-Z][0-9]*-[0-9]+$/
const ROUTES = new Set(['fast', 'single', 'divide', 'fallback'])
const VERDICTS = new Set(['CONFIRMED', 'REFUTED', 'UNVERIFIED'])
const COVERAGE = new Set(['complete', 'partial', 'unread'])
const isNonNegInt = (v) => Number.isInteger(v) && v >= 0

// Merge [start,end] ranges (1-based, inclusive) into sorted disjoint ranges.
function mergeRanges(ranges) {
  const valid = ranges.filter(r => Array.isArray(r) && r.length === 2 && Number.isInteger(r[0]) && Number.isInteger(r[1]) && r[0] >= 1 && r[1] >= r[0])
  const sorted = valid.map(r => [r[0], r[1]]).sort((a, b) => a[0] - b[0])
  const out = []
  for (const [s, e] of sorted) {
    if (out.length && s <= out[out.length - 1][1] + 1) out[out.length - 1][1] = Math.max(out[out.length - 1][1], e)
    else out.push([s, e])
  }
  return out
}

export function parseLedger(text) {
  return JSON.parse(String(text).replace(/^\uFEFF/, ''))
}

export function checkLedger(data, options = {}) {
  const errors = []
  const err = (m) => errors.push(m)
  const obj = data && typeof data === 'object' && !Array.isArray(data) ? data : null
  if (!obj) return { ok: false, errors: ['ledger must be a JSON object with findings, triage and guards arrays'], counts: { findings: 0, triage: 0, guards: 0 } }
  // ---- Per-round identity (v7.23): isolate this review from older ledgers ----
  if (typeof obj.review_id !== 'string' || !obj.review_id.trim()) err('review_id is required (unique per-round id; never reuse another round\'s ledger/verifier records as this round\'s results)')
  if (obj.generated_at !== undefined && (typeof obj.generated_at !== 'string' || !obj.generated_at.trim())) err('generated_at must be a non-empty timestamp string when present')
  if (obj.model !== undefined) {
    if (typeof obj.model !== 'string' || !obj.model.trim()) err('model must be a non-empty provider/model string when present (record the actual model for comparison)')
    else if (!/^[^\s/]+\/[^\s/]+$/.test(obj.model.trim())) err('model must be written as provider/model (e.g. deepseek-account/deepseek-flash or workbuddy/deepseek-v4.1-flash), not the bare model name')
  }
  if (obj.reasoning !== undefined) {
    const allowed = ['off', 'minimal', 'low', 'medium', 'high', 'max', 'unspecified']
    if (typeof obj.reasoning !== 'string' || !obj.reasoning.trim()) err('reasoning must be a non-empty reasoning tier string when present')
    else if (!allowed.includes(obj.reasoning.trim())) err(`reasoning must be the ACTUAL effort tier reported by host/model selection (${allowed.join('|')}); never write "default" as a placeholder - use "unspecified" only when the host reports none (observed v7.25: actual max recorded as default)`)
  }
  const findings = Array.isArray(obj.findings) ? obj.findings : null
  const triage = Array.isArray(obj.triage) ? obj.triage : null
  const guards = Array.isArray(obj.guards) ? obj.guards : null
  if (!findings) err('findings must be an array')
  if (!triage) err('triage must be an array')
  if (!guards) err('guards must be an array')
  const ids = new Set()
  if (findings) {
    findings.forEach((f, i) => {
      const p = `findings[${i}]`
      if (!f || typeof f !== 'object' || Array.isArray(f)) { err(`${p} must be an object`); return }
      if (typeof f.id !== 'string' || !FINDING_ID_RE.test(f.id)) err(`${p}.id must match e.g. P2-1`)
      else if (ids.has(f.id)) err(`${p}.id duplicate: ${f.id}`)
      else ids.add(f.id)
      if (typeof f.file !== 'string' || !f.file.trim()) err(`${p}.file is required`)
      if (!Number.isInteger(f.line) || f.line < 1) err(`${p}.line must be a positive integer`)
      if (typeof f.quote !== 'string' || !f.quote.trim()) err(`${p}.quote is required (verbatim)`)
      if (typeof f.claim !== 'string' || !f.claim.trim()) err(`${p}.claim is required`)
      if (typeof f.severity !== 'string' || !/^P[0-9]+$/.test(f.severity)) err(`${p}.severity must be P0/P1/P2...`)
    })
  }
  let entryCount = 0
  if (triage) {
    if (!triage.length || typeof triage[0] !== 'string') err('triage[0] must be the header line A=<n> B=<n> C=<n>')
    else {
      const hm = triage[0].trim().match(HEADER_RE)
      if (!hm) err('triage[0] must look like A=<n> B=<n> C=<n>')
      else {
        const expect = { A: Number(hm[1]), B: Number(hm[2]), C: Number(hm[3]) }
        const seen = { A: 0, B: 0, C: 0 }
        for (let i = 1; i < triage.length; i++) {
          const line = triage[i]
          const p = `triage[${i}]`
          if (typeof line !== 'string') { err(`${p} must be a string`); continue }
          const m = line.match(/^([ABC])\|([^|]+)\|([^|]*)\|(.*)$/)
          if (!m) { err(`${p} malformed; expected group|name|disposition|reason`); continue }
          seen[m[1]] += 1
          entryCount += 1
          const disp = m[3].trim()
          const reason = m[4].trim()
          if (!disp) err(`${p} (${m[1]}|${m[2]}) has an EMPTY disposition - fill checked-no-issue or finding:<id>`)
          else {
            const dm = disp.match(DISPOSITION_RE)
            if (!dm) err(`${p} (${m[1]}|${m[2]}) invalid disposition '${disp}' (allowed: checked-no-issue or finding:<id>)`)
            else if (dm[2] && !ids.has(dm[2])) err(`${p} (${m[1]}|${m[2]}) references missing finding:${dm[2]}`)
          }
          if (!reason) err(`${p} (${m[1]}|${m[2]}) has an EMPTY reason`)
        }
        for (const g of ['A', 'B', 'C']) {
          if (seen[g] !== expect[g]) err(`triage counts mismatch for ${g}: header says ${expect[g]} but found ${seen[g]} entries`)
        }
        if (triage.length !== 1 + expect.A + expect.B + expect.C) err(`triage line count is ${triage.length}, expected 1 + A + B + C = ${1 + expect.A + expect.B + expect.C}`)
      }
    }
  }
  if (guards) {
    guards.forEach((g, i) => {
      if (typeof g !== 'string' || !g.trim()) { err(`guards[${i}] must be a non-empty string`); return }
      for (const m of g.matchAll(/finding[:\s]+([A-Z][0-9]*-[0-9]+)/g)) {
        if (!ids.has(m[1])) err(`guards[${i}] references missing finding:${m[1]}`)
      }
    })
  }

  // ---- Route / scope / hunter+verifier records (v7.17) -------------------
  const route = obj.route
  if (!ROUTES.has(route)) err('route must be "fast", "single", "divide" or "fallback"')
  const scope = {}
  for (const key of ['files_scanned', 'files_requested', 'files_read', 'modules']) {
    const v = obj[key]
    if (!isNonNegInt(v)) err(`${key} must be a non-negative integer`)
    else scope[key] = v
  }
  if (isNonNegInt(obj.files_requested) && obj.files_requested < 1) err('files_requested must be >= 1 (count every requested file: headers, sources, startup/assembly, collapsed folders)')
  if (isNonNegInt(obj.files_read) && obj.files_read < 1) err('files_read must be >= 1')
  if (scope.files_requested !== undefined && scope.files_read !== undefined && scope.files_read > scope.files_requested) err(`files_read (${scope.files_read}) cannot exceed files_requested (${scope.files_requested})`)
  if (isNonNegInt(obj.modules) && obj.modules < 1) err('modules must be >= 1')
  const filesUnread = Array.isArray(obj.files_unread) ? obj.files_unread : null
  if (!filesUnread) err('files_unread must be an array of {file, reason} (empty when every requested file was actually read)')
  else {
    filesUnread.forEach((entry, i) => {
      const p = `files_unread[${i}]`
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) { err(`${p} must be an object {file, reason}`); return }
      if (typeof entry.file !== 'string' || !entry.file.trim()) err(`${p}.file is required`)
      if (typeof entry.reason !== 'string' || !entry.reason.trim()) err(`${p}.reason is required (why this requested file was not read)`)
    })
    if (scope.files_read !== undefined && scope.files_requested !== undefined && scope.files_read + filesUnread.length !== scope.files_requested) {
      err(`files_read (${scope.files_read}) + files_unread (${filesUnread.length}) must equal files_requested (${scope.files_requested}); count only distinct requested files actually opened by the lead or a subagent`)
    }
  }

  // ---- Per-file coverage list (v7.23): upgrade the numeric sum to a file manifest ----
  const files = Array.isArray(obj.files) ? obj.files : null
  if (!files) err('files must be an array of per-file coverage {file, total_lines, read_ranges, coverage} (one entry per requested file)')
  else {
    const covCount = { complete: 0, partial: 0, unread: 0 }
    const fileNames = new Set()
    files.forEach((fe, i) => {
      const p = `files[${i}]`
      if (!fe || typeof fe !== 'object' || Array.isArray(fe)) { err(`${p} must be an object {file, total_lines, read_ranges, coverage}`); return }
      if (typeof fe.file !== 'string' || !fe.file.trim()) err(`${p}.file is required`)
      else if (fileNames.has(fe.file)) err(`${p}.file duplicate: ${fe.file}`)
      else fileNames.add(fe.file)
      if (!COVERAGE.has(fe.coverage)) err(`${p}.coverage must be complete|partial|unread`)
      else covCount[fe.coverage] += 1
      if (!Number.isInteger(fe.total_lines) || fe.total_lines < 1) err(`${p}.total_lines must be a positive integer (physical line count, not a non-empty-line count)`)
      if (!Array.isArray(fe.read_ranges)) err(`${p}.read_ranges must be an array of [start,end] pairs`)
      else {
        for (const rg of fe.read_ranges) if (!Array.isArray(rg) || rg.length !== 2 || !Number.isInteger(rg[0]) || !Number.isInteger(rg[1]) || rg[0] < 1 || rg[1] < rg[0]) err(`${p}.read_ranges entries must be [start,end] with 1<=start<=end`)
        if (fe.coverage === 'unread' && fe.read_ranges.length > 0) err(`${p} is unread but lists read_ranges`)
        if (fe.coverage === 'partial' && fe.read_ranges.length === 0) err(`${p} is partial but lists no read_ranges`)
        if (fe.coverage === 'complete' && Number.isInteger(fe.total_lines) && fe.total_lines >= 1) {
          const merged = mergeRanges(fe.read_ranges)
          if (!(merged.length === 1 && merged[0][0] === 1 && merged[0][1] >= fe.total_lines)) err(`${p} is complete but read_ranges do not cover lines 1..${fe.total_lines}`)
        }
      }
    })
    if (scope.files_requested !== undefined && files.length !== scope.files_requested) err(`files.length (${files.length}) must equal files_requested (${scope.files_requested}); enumerate every requested file, never shrink the scope`)
    if (scope.files_read !== undefined && covCount.complete + covCount.partial !== scope.files_read) err(`files complete+partial (${covCount.complete + covCount.partial}) must equal files_read (${scope.files_read})`)
    if (filesUnread && covCount.unread !== filesUnread.length) err(`files unread (${covCount.unread}) must equal files_unread.length (${filesUnread.length})`)
  }

  // ---- Cross-module state-transition table (v7.24) ----
  const stateTransitions = Array.isArray(obj.state_transitions) ? obj.state_transitions : null
  if (!stateTransitions) err('state_transitions must be an array of rows {initial, operation, immediate, next, final} ([] allowed for fast/fallback)')
  else stateTransitions.forEach((row, i) => {
    const p = `state_transitions[${i}]`
    if (!row || typeof row !== 'object' || Array.isArray(row)) { err(`${p} must be an object {initial, operation, immediate, next, final}`); return }
    for (const k of ['initial', 'operation', 'immediate', 'next', 'final']) if (typeof row[k] !== 'string' || !row[k].trim()) err(`${p}.${k} must be a non-empty string`)
  })

  const hunters = Array.isArray(obj.hunters) ? obj.hunters : null
  if (!hunters) err('hunters must be an array of per-spawn objects {name, scope, status, replaced_by?} ([] for fast/fallback)')
  else {
    const names = new Map()
    hunters.forEach((h, i) => {
      const p = `hunters[${i}]`
      if (!h || typeof h !== 'object' || Array.isArray(h)) { err(`${p} must be an object {name, scope, status, replaced_by?}; one entry per spawned hunter (never merge names like hunter-a/a1/a2)`); return }
      if (typeof h.name !== 'string' || !h.name.trim()) err(`${p}.name is required (unique spawned hunter name)`)
      else if (names.has(h.name)) err(`${p}.name duplicate: ${h.name}`)
      else names.set(h.name, i)
      if (typeof h.scope !== 'string' || !h.scope.trim()) err(`${p}.scope is required (exact file/line scope)`)
      if (!['completed', 'interrupted'].includes(h.status)) err(`${p}.status must be "completed" or "interrupted"`)
      if (h.replaced_by !== undefined) {
        if (!Array.isArray(h.replaced_by)) err(`${p}.replaced_by must be an array of replacement hunter names when present`)
        else if (h.status !== 'interrupted' && h.replaced_by.length > 0) err(`${p} has status "completed" but non-empty replaced_by; only interrupted hunters are replaced`)
        else h.replaced_by.forEach((n, j) => { if (typeof n !== 'string' || !n.trim()) err(`${p}.replaced_by[${j}] must be a non-empty hunter name`) })
      }
      if (h.taken_over_by !== undefined && (typeof h.taken_over_by !== 'string' || !h.taken_over_by.trim())) err(`${p}.taken_over_by must be a non-empty string when present`)
      if (h.status === 'interrupted') {
        const hasRepl = Array.isArray(h.replaced_by) && h.replaced_by.length > 0
        if (!hasRepl && !(typeof h.taken_over_by === 'string' && h.taken_over_by.trim())) err(`${p} (${h.name || '?'}) is interrupted with no replaced_by; record taken_over_by (e.g. "lead") so every interrupted hunter is disclosed`)
      } else if (h.status === 'completed' && h.taken_over_by !== undefined) err(`${p} has status "completed" but taken_over_by; only interrupted hunters are taken over`)
    })
    for (let i = 0; i < hunters.length; i++) {
      const h = hunters[i]
      if (!h || typeof h !== 'object' || h.status !== 'interrupted' || !Array.isArray(h.replaced_by)) continue
      for (const n of h.replaced_by) {
        if (typeof n !== 'string' || !n.trim()) continue
        const idx = names.get(n)
        if (idx === undefined) err(`hunters[${i}] (${h.name}) replaced_by references unknown hunter "${n}" (each replacement needs its own hunter entry)`)
        else if (idx <= i) err(`hunters[${i}] (${h.name}) replaced_by "${n}" must be a later hunter entry`)
      }
    }
  }

  const verifiers = Array.isArray(obj.verifiers) ? obj.verifiers : null
  if (!verifiers) err('verifiers must be an array of {candidate, verdict, verifier, reason} records')
  else verifiers.forEach((v, i) => {
    const p = `verifiers[${i}]`
    if (!v || typeof v !== 'object' || Array.isArray(v)) { err(`${p} must be an object`); return }
    if (typeof v.candidate !== 'string' || !v.candidate.trim()) err(`${p}.candidate is required (stable finding id for CONFIRMED, or a temporary candidate label for REFUTED/UNVERIFIED)`)
    if (!VERDICTS.has(v.verdict)) err(`${p}.verdict must be CONFIRMED, REFUTED or UNVERIFIED`)
    if (typeof v.verifier !== 'string' || !v.verifier.trim()) err(`${p}.verifier is required (independent verifier name or subagent session id)`)
    if (typeof v.reason !== 'string' || !v.reason.trim()) err(`${p}.reason is required`)
    if (v.corrected_claim !== undefined && (typeof v.corrected_claim !== 'string' || !v.corrected_claim.trim())) err(`${p}.corrected_claim must be a non-empty string when present`)
    if (v.corrected_severity !== undefined && (typeof v.corrected_severity !== 'string' || !/^P[0-9]+$/.test(v.corrected_severity))) err(`${p}.corrected_severity must look like P0, P1, P2 or P3 when present`)
    if (v.follows !== undefined && (typeof v.follows !== 'string' || !v.follows.trim())) err(`${p}.follows must be a non-empty original candidate label when present`)
    if (v.verdict !== 'CONFIRMED' && v.corrected_severity !== undefined && !(typeof v.corrected_claim === 'string' && v.corrected_claim.trim())) err(`${p} has corrected_severity without corrected_claim (record both from the verifier)`)
    if (typeof v.corrected_claim === 'string' && v.corrected_claim.trim() && v.corrected_severity === undefined) err(`${p} has corrected_claim but no corrected_severity (record both from the verifier)`)
    // ---- Verifier result dimensions (v7.23): mechanism / reachability / severity ----
    // A confirmed mechanism must not be wholesale REFUTED over a severity/framing disagreement.
    if (v.mechanism !== undefined && !VERDICTS.has(v.mechanism)) err(`${p}.mechanism must be CONFIRMED, REFUTED or UNVERIFIED when present`)
    if (v.reachability !== undefined && (typeof v.reachability !== 'string' || !v.reachability.trim())) err(`${p}.reachability must be a non-empty string when present (e.g. NORMAL_INPUT|FAULT_ONLY|CONFIG|UNREACHABLE|UNKNOWN)`)
    if (v.severity !== undefined && (typeof v.severity !== 'string' || !/^P[0-9]+$/.test(v.severity))) err(`${p}.severity must look like P0, P1, P2 or P3 when present`)
    if (v.mechanism === 'CONFIRMED') {
      if (v.severity === undefined) err(`${p} has mechanism CONFIRMED but no severity; state the defect severity separately from the verdict`)
      if (v.verdict === 'REFUTED' && !(typeof v.corrected_claim === 'string' && v.corrected_claim.trim())) err(`${p} has mechanism CONFIRMED but verdict REFUTED without corrected_claim; a real mechanism must not be dismissed over a severity/framing disagreement`)
    }
    // ---- Severity anchor (v7.24): FAULT_ONLY + watchdog defaults to P2 ----
    // Raising a fault-only defect to P0/P1 must be argued with explicit escalation evidence;
    // the classification must not drift with whoever writes the report.
    if (v.reachability === 'FAULT_ONLY' && (v.severity === 'P0' || v.severity === 'P1')) {
      if (!(typeof v.escalation_evidence === 'string' && v.escalation_evidence.trim())) err(`${p} has reachability FAULT_ONLY but severity ${v.severity} without escalation_evidence; CPU-fault-only defects covered by an independent watchdog default to P2 - provide the normal-input path or deterministic pre-reset safety failure in escalation_evidence to raise above P2`)
    } else if (v.severity === 'P0' || v.severity === 'P1') {
      // v7.26: P0/P1 of ANY reachability needs an explicit escalation argument (catches NORMAL_INPUT P2->P1 drift, e.g. the reset command).
      if (!(typeof v.escalation_evidence === 'string' && v.escalation_evidence.trim())) err(`${p} has severity ${v.severity} (${v.reachability || 'reachability unset'}) without escalation_evidence; any P0/P1 must justify why the impact is major/reachable above the default P2 (v7.26 anchor, e.g. reset short-window defaults to P2)`)
    }
    if (v.reachability === 'UNREACHABLE' && (v.severity === 'P0' || v.severity === 'P1')) err(`${p} is UNREACHABLE but severity ${v.severity}; an unreachable defect cannot be numbered P0/P1`)
  })

  // ---- Subagent accounting (v7.21) ----------------------------------------
  // Every spawned hunter is one object in hunters (replacements included); the four count
  // fields make the report disclosure mechanically checkable and stop merged entries such
  // as "hunter-a/a1/a2" from hiding interrupted spawns.
  const spawnedCounts = {}
  for (const key of ['hunters_spawned', 'hunters_completed', 'hunters_interrupted', 'verifiers_spawned']) {
    if (!isNonNegInt(obj[key])) err(`${key} must be a non-negative integer (subagent accounting; 0 for fast/fallback)`)
    else spawnedCounts[key] = obj[key]
  }
  if (hunters && spawnedCounts.hunters_spawned !== undefined) {
    if (spawnedCounts.hunters_spawned !== hunters.length) err(`hunters_spawned (${spawnedCounts.hunters_spawned}) must equal hunters.length (${hunters.length}); record one entry per spawned hunter, never merge replacements`)
    const completed = hunters.filter(h => h && h.status === 'completed').length
    const interrupted = hunters.filter(h => h && h.status === 'interrupted').length
    if (spawnedCounts.hunters_completed !== undefined && spawnedCounts.hunters_completed !== completed) err(`hunters_completed (${spawnedCounts.hunters_completed}) must equal the number of completed hunter entries (${completed})`)
    if (spawnedCounts.hunters_interrupted !== undefined && spawnedCounts.hunters_interrupted !== interrupted) err(`hunters_interrupted (${spawnedCounts.hunters_interrupted}) must equal the number of interrupted hunter entries (${interrupted})`)
    if (spawnedCounts.hunters_completed !== undefined && spawnedCounts.hunters_interrupted !== undefined && spawnedCounts.hunters_completed + spawnedCounts.hunters_interrupted !== spawnedCounts.hunters_spawned) err(`hunters_completed (${spawnedCounts.hunters_completed}) + hunters_interrupted (${spawnedCounts.hunters_interrupted}) must equal hunters_spawned (${spawnedCounts.hunters_spawned})`)
  }
  if (verifiers && spawnedCounts.verifiers_spawned !== undefined) {
    const identityCounts = new Map()
    for (const v of verifiers) {
      if (!v || typeof v.verifier !== 'string' || !v.verifier.trim()) continue
      const id = v.verifier.trim()
      identityCounts.set(id, (identityCounts.get(id) || 0) + 1)
    }
    const identities = new Set(identityCounts.keys())
    if (spawnedCounts.verifiers_spawned !== identities.size) err(`verifiers_spawned (${spawnedCounts.verifiers_spawned}) must equal the number of distinct spawned verifier identities in verifiers (${identities.size}); count spawned verifiers, not candidate records`)
    if (spawnedCounts.verifiers_spawned > 12) err(`verifiers_spawned (${spawnedCounts.verifiers_spawned}) exceeds the v7.25 budget of 12 verifier sessions; pack up to 2 related candidates per verifier and send low-confidence candidates beyond the budget to unverified suggestions`)
    for (const [id, n] of identityCounts) if (n > 2) err(`verifier ${id} has ${n} records; one verifier may handle at most 2 related candidates (v7.25 budget)`)
  }

  // ---- Corrected candidates must be re-verified (v7.20) -------------------
  // When a verifier refutes the original candidate but reports a corrected defect
  // at P0/P1/P2, the corrected claim is a NEW candidate: it needs a follow-up
  // verifier record with follows=<original candidate> from a DIFFERENT verifier.
  // The chain resolves only as a CONFIRMED numbered finding, or as a fresh-verifier
  // REFUTED/UNVERIFIED record with no remaining corrected P0-P2 defect.
  if (verifiers) {
    const needsFollowup = v => v && v.verdict !== 'CONFIRMED' && typeof v.corrected_claim === 'string' && v.corrected_claim.trim()
      && typeof v.corrected_severity === 'string' && /^P[0-9]+$/.test(v.corrected_severity) && Number(v.corrected_severity.slice(1)) <= 2
    for (const v of verifiers) {
      if (v && typeof v.follows === 'string' && v.follows.trim() && !verifiers.some(p => p && p.candidate === v.follows)) {
        err(`verifiers record "${v.candidate}" has follows="${v.follows}" which does not match any verifier record candidate`)
      }
    }
    const visited = new Set()
    const validateChain = (v, ancestors) => {
      if (!needsFollowup(v)) return true
      if (ancestors.has(v.candidate)) { err(`corrected-candidate follows chain has a cycle at "${v.candidate}"`); return false }
      if (visited.has(v)) return true
      visited.add(v)
      const nextAncestors = new Set(ancestors); nextAncestors.add(v.candidate)
      const followers = verifiers.filter(w => w && w.follows === v.candidate)
      if (followers.length === 0) {
        err(`verifier record "${v.candidate}" is ${v.verdict} with corrected_severity ${v.corrected_severity}; a corrected P0-P2 candidate MUST be re-verified by a NEW independent verifier (add a verifier record with candidate="<finding id or new label>", follows="${v.candidate}")`)
        return false
      }
      const independent = followers.filter(w => typeof w.verifier === 'string' && w.verifier.trim() && w.verifier !== v.verifier)
      if (independent.length === 0) {
        err(`corrected candidate "${v.candidate}" follow-up must use a different independent verifier (follows="${v.candidate}" cannot be the same verifier "${v.verifier}")`)
        return false
      }
      let resolved = false
      for (const w of independent) {
        if (w.verdict === 'CONFIRMED') {
          if (!ids.has(w.candidate)) err(`follow-up CONFIRMED record for corrected candidate "${v.candidate}" must use a numbered finding id as candidate (got "${w.candidate}")`)
          else resolved = true
          // v7.26: upgrading an original corrected P3 residual to a numbered P0-P2 follow-up requires explicit escalation evidence.
          if (w.verdict === 'CONFIRMED' && /^P[0-9]+$/.test(String(v.corrected_severity)) && Number(v.corrected_severity.slice(1)) >= 3 && /^P[0-9]+$/.test(String(w.severity)) && Number(w.severity.slice(1)) <= 2) {
            if (!(typeof w.escalation_evidence === 'string' && w.escalation_evidence.trim())) err(`follow-up CONFIRMED record "${w.candidate}" (${w.severity}) follows a corrected ${v.corrected_severity} candidate "${v.candidate}" but has no escalation_evidence; upgrading a P3 residual to P0-P2 requires justification`)
          }
        } else if (needsFollowup(w)) {
          if (validateChain(w, nextAncestors)) resolved = true
        } else {
          resolved = true
        }
      }
      if (!resolved) err(`corrected candidate "${v.candidate}" (${v.corrected_severity}) has no resolving fresh-verifier follow-up: need a CONFIRMED numbered finding or a REFUTED/UNVERIFIED follow-up with no remaining P0-P2 corrected defect`)
      return resolved
    }
    for (const v of verifiers) {
      if (!v || visited.has(v) || !needsFollowup(v)) continue
      validateChain(v, new Set())
    }
    // v7.26: voluntary follow-up that upgrades an original corrected P3 residual to P0-P2 must justify the upgrade.
    for (const w of verifiers) {
      if (!w || w.verdict !== 'CONFIRMED' || typeof w.follows !== 'string' || !w.follows.trim()) continue
      const orig = verifiers.find(p => p && p.candidate === w.follows)
      if (!orig) continue
      const origP3 = /^P[0-9]+$/.test(String(orig.corrected_severity)) && Number(orig.corrected_severity.slice(1)) >= 3
      const followHigh = /^P[0-9]+$/.test(String(w.severity)) && Number(w.severity.slice(1)) <= 2
      if (origP3 && followHigh && !(typeof w.escalation_evidence === 'string' && w.escalation_evidence.trim())) err(`follow-up CONFIRMED record "${w.candidate}" (${w.severity}) follows a corrected ${orig.corrected_severity} candidate "${orig.candidate}" but has no escalation_evidence; upgrading a P3 residual to P0-P2 requires justification`)
    }
  }

  // ---- Team token accounting (v7.27, optional but mechanically checked) -------
  // team_usage is produced by team-usage.js (lead + every subagent session). The gate
  // only checks internal arithmetic and coverage of spawned subagents; it never
  // invents numbers.
  if (obj.team_usage !== undefined) {
    const p0 = 'team_usage'
    const tu = obj.team_usage
    if (!tu || typeof tu !== 'object' || Array.isArray(tu)) err(`${p0} must be an object {lead, subagents, totals, totalTokens, interruptedTokens} produced by team-usage.js`)
    else {
      const readBuckets = (o, p) => {
        const out = {}
        let ok = true
        for (const b of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']) {
          if (!isNonNegInt(o[b])) { err(`${p}.${b} must be a non-negative integer`); ok = false; out[b] = 0 } else out[b] = o[b]
        }
        return ok ? out : null
      }
      const lead = tu.lead && typeof tu.lead === 'object' ? readBuckets(tu.lead, `${p0}.lead`) : (err(`${p0}.lead is required (parent session buckets)`), null)
      const subs = Array.isArray(tu.subagents) ? tu.subagents : (err(`${p0}.subagents must be an array (one entry per child session)`), [])
      const subStates = []
      const tuNames = new Set()
      subs.forEach((s, i) => {
        const p = `${p0}.subagents[${i}]`
        if (!s || typeof s !== 'object' || Array.isArray(s)) { err(`${p} must be an object`); return }
        if (typeof s.name !== 'string' || !s.name.trim()) err(`${p}.name is required`)
        else if (tuNames.has(s.name)) err(`${p}.name duplicate: ${s.name}`)
        else tuNames.add(s.name)
        if (s.elapsedSec !== undefined && s.elapsedSec !== null && !(typeof s.elapsedSec === 'number' && Number.isFinite(s.elapsedSec) && s.elapsedSec >= 0)) err(`${p}.elapsedSec must be a non-negative number of seconds (or null when the child log is unavailable)`)
        const b = readBuckets(s, p)
        if (b) subStates.push({ name: String(s.name || ''), interrupted: s.interrupted === true, b })
      })
      if (!tu.totals || typeof tu.totals !== 'object') err(`${p0}.totals is required`)
      else if (lead) {
        for (const b of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']) {
          const childSum = subStates.reduce((a, s) => a + s.b[b], 0)
          if (!isNonNegInt(tu.totals[b])) err(`${p0}.totals.${b} must be a non-negative integer`)
          else if (tu.totals[b] !== lead[b] + childSum) err(`${p0}.totals.${b} (${tu.totals[b]}) must equal lead (${lead[b]}) + sum of subagents (${childSum})`)
        }
      }
      const totalsSum = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'].reduce((a, b) => a + (tu.totals && isNonNegInt(tu.totals[b]) ? tu.totals[b] : 0), 0)
      if (!isNonNegInt(tu.totalTokens)) err(`${p0}.totalTokens is required and must be a non-negative integer`)
      else if (tu.totalTokens !== totalsSum) err(`${p0}.totalTokens (${tu.totalTokens}) must equal the sum of totals buckets (${totalsSum})`)
      const waste = subStates.filter(s => s.interrupted).reduce((a, s) => a + s.b.inputTokens + s.b.outputTokens + s.b.cacheReadTokens + s.b.cacheWriteTokens, 0)
      if (!isNonNegInt(tu.interruptedTokens)) err(`${p0}.interruptedTokens is required and must be a non-negative integer`)
      else if (tu.interruptedTokens !== waste) err(`${p0}.interruptedTokens (${tu.interruptedTokens}) must equal the sum of interrupted subagent tokens (${waste})`)
      if (route === 'divide') {
        const spawned = new Set()
        for (const h of hunters || []) if (h && typeof h === 'object' && typeof h.name === 'string' && h.name.trim()) spawned.add(h.name.trim())
        for (const v of verifiers || []) if (v && typeof v.verifier === 'string' && v.verifier.trim()) spawned.add(v.verifier.trim())
        const missingNames = new Set((Array.isArray(tu.missing) ? tu.missing : []).map(m => (m && typeof m.name === 'string' ? m.name.trim() : '')))
        for (const n of spawned) {
          if (!tuNames.has(n) && !missingNames.has(n)) err(`${p0}: spawned subagent "${n}" is absent from team_usage.subagents and team_usage.missing; run team-usage.js or list it in missing with a reason`)
        }
      }
    }
  }

  const scopeReady = ['files_scanned', 'files_requested', 'files_read', 'modules'].every(k => scope[k] !== undefined)
  if (ROUTES.has(route) && scopeReady && hunters && verifiers) {
    const maxFiles = Math.max(scope.files_scanned, scope.files_requested, scope.files_read)
    const needsDivide = maxFiles >= 12 || scope.modules >= 6 || (maxFiles >= 9 && scope.modules > 1)
    const rule = `files: scanned ${scope.files_scanned}, requested ${scope.files_requested}, read ${scope.files_read}; modules ${scope.modules}`
    if (route === 'fast') {
      if (needsDivide) err(`route "fast" is NOT allowed for this scope: ${rule}. >=12 files or >=6 modules (or 9-11 files with >1 module) MUST use route "single" (single-agent with full gates) or "divide"; use "fallback" with fallback_reason only when subagent capability is unavailable`)
      if (hunters.length || verifiers.length) err('route "fast" must not list hunters/verifiers (small audits stay single-agent)')
      for (const k of Object.keys(spawnedCounts)) if (spawnedCounts[k] !== 0) err(`route "fast" must have ${k}=0 (no subagents spawned)`)
    } else if (route === 'single') {
      // v7.32: large single-agent review. Any scope size is allowed, but the full
      // mechanical gates (triage, per-file coverage, findings, guards, quote check)
      // still apply above; no subagents are spawned. This is the default route for a
      // single-agent audit of a large tree, so cheap does not mean skipping gates.
      if (hunters.length || verifiers.length) err('route "single" must not list hunters/verifiers (a single-agent review spawns no subagents; use "divide" to delegate)')
      for (const k of Object.keys(spawnedCounts)) if (spawnedCounts[k] !== 0) err(`route "single" must have ${k}=0 (no subagents spawned)`)
    } else if (route === 'fallback') {
      if (!needsDivide) err('route "fallback" is only for a scope that requires divide-and-verify when subagent capability is unavailable; use route "fast" for small audits')
      if (typeof obj.fallback_reason !== 'string' || !obj.fallback_reason.trim()) err('route "fallback" requires a non-empty fallback_reason (why subagent capability is unavailable)')
      if (hunters.length || verifiers.length) err('route "fallback" must not list hunters/verifiers (no subagent ran)')
      for (const k of Object.keys(spawnedCounts)) if (spawnedCounts[k] !== 0) err(`route "fallback" must have ${k}=0 (no subagents spawned)`)
    } else if (route === 'divide') {
      const rootNames = new Set()
      for (const h of hunters) if (h && typeof h === 'object' && typeof h.name === 'string' && h.name.trim()) rootNames.add(h.name)
      for (const h of hunters) if (h && typeof h === 'object' && h.status === 'interrupted' && Array.isArray(h.replaced_by)) for (const n of h.replaced_by) rootNames.delete(n)
      if (rootNames.size < 2 || rootNames.size > 3) err(`route "divide" requires 2-3 root hunters (got ${rootNames.size}); initial partitions are root entries, replacements are extra hunter entries`)
      if (!verifiers.length) err('route "divide" requires at least one independent verifier record in verifiers')
      if (stateTransitions && stateTransitions.length === 0) err('route "divide" requires a non-empty state_transitions table (rows {initial, operation, immediate, next, final}); a divide review must trace command final effects, not only whether a guard was called')
      for (const id of ids) {
        const recs = verifiers.filter(v => v && v.candidate === id)
        if (!recs.some(v => v.verdict === 'CONFIRMED')) err(`finding ${id} has no CONFIRMED independent verifier record (verifiers[].candidate="${id}", verdict="CONFIRMED")`)
        if (recs.some(v => v.verdict === 'REFUTED' || v.verdict === 'UNVERIFIED')) err(`finding ${id} also has a REFUTED/UNVERIFIED verifier record; only CONFIRMED candidates may be numbered`)
      }
    }
  }
  // v7.54: optional binding to this round's triage output (--expect-triage N).
  // A stale ledger from an earlier review with a different triage count fails.
  const et = options && options.expectTriage
  if (et !== undefined) {
    if (!Number.isInteger(et) || et < 0) err('--expect-triage must be a non-negative integer')
    else if (entryCount !== et) err(`--expect-triage ${et} does not match ledger triage count ${entryCount} (ledger is not from this review's triage)`)
  }
  return { ok: errors.length === 0, errors, counts: { findings: findings ? findings.length : 0, triage: entryCount, guards: guards ? guards.length : 0 } }
}

export function parseCliArgs(argv) {
  const pos = []
  let expectTriage
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--expect-triage') {
      const v = argv[++i]
      expectTriage = v !== undefined && v !== '' && Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : NaN
    } else if (a.startsWith('--expect-triage=')) {
      const v = a.slice('--expect-triage='.length)
      expectTriage = v !== '' && Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : NaN
    } else {
      pos.push(a)
    }
  }
  return { file: pos[0], expectTriage }
}

function main(argv) {
  const { file, expectTriage } = parseCliArgs(argv)
  if (!file || file === '-h' || file === '--help' || Number.isNaN(expectTriage)) {
    console.log('usage: node check-ledger.mjs <ledger.json> [--expect-triage <N>]')
    process.exit(Number.isNaN(expectTriage) ? 2 : (file ? 0 : 2))
  }
  let data
  try { data = parseLedger(readFileSync(file, 'utf8')) }
  catch (e) { console.error('ledger: FAIL (cannot read/parse ' + file + ': ' + e.message + ')'); process.exit(1) }
  const r = checkLedger(data, expectTriage !== undefined ? { expectTriage } : {})
  if (r.ok) {
    console.log(`ledger: OK (findings ${r.counts.findings}, triage ${r.counts.triage}, guards ${r.counts.guards})`)
    process.exit(0)
  }
  console.error(`ledger: FAIL (${r.errors.length} error${r.errors.length === 1 ? '' : 's'})`)
  for (const e of r.errors) console.error('  - ' + e)
  process.exit(1)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main(process.argv.slice(2))
