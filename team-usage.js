// dsh-coding-token - team token accounting (v7.27).
//
// The `codingTokens` projection folds ONE session. Hunters/verifiers run in child
// sessions, so a parent-only total under-reports a divide-and-verify review. This
// zero-dependency collector reads the parent session log for lead usage and the
// subagent catalog, then resolves each child's usage from its projection cache
// (`codingTokens` row) when present, or folds the child session log's
// assistant/message usage otherwise. Nothing is invented: a child with neither
// source is reported in `missing` instead of being counted as zero.

import { existsSync, readdirSync, statSync, lstatSync, openSync, readSync, closeSync, fstatSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { homedir } from 'node:os'
import zlib from 'node:zlib'
import { aggregateTeamUsage, costPerFinding, formatTeamSummary } from './stats.js'

// v7.34: short-TTL cache so repeated budget checks in one turn do not re-read and
// decompress the whole session log on every subagent/wait call. The budget gate is
// coarse, so a ~1.5s staleness is acceptable; callers needing a fresh total pass
// cacheTtlMs:0 (or call collectTeamUsage directly).
const usageCache = new Map()
export function collectTeamUsageCached(opts = {}, ttlMs = 1500) {
  if (!(ttlMs > 0)) return collectTeamUsage(opts)
  const key = JSON.stringify({ s: opts.sessionId || null, w: opts.workspace || null, r: opts.recentMinutes ?? 360, roots: opts.roots || null, log: opts.logFile || null })
  const now = Date.now()
  const hit = usageCache.get(key)
  if (hit && now - hit.at < ttlMs) return hit.value
  const value = collectTeamUsage(opts)
  usageCache.set(key, { at: now, value })
  if (usageCache.size > 64) { const oldest = [...usageCache.entries()].sort((a, b) => a[1].at - b[1].at)[0]; usageCache.delete(oldest[0]) }
  return value
}
export function clearTeamUsageCache() { usageCache.clear() }

export const MAX_LOG_COMPRESSED_BYTES = 32 * 1024 * 1024
export const MAX_LOG_DECOMPRESSED_BYTES = 128 * 1024 * 1024
export const MAX_LOG_EVENTS = 250000
export const MAX_LOG_LINE_BYTES = 1024 * 1024
export const MAX_PROJCACHE_BYTES = 8 * 1024 * 1024
export const MAX_TEAM_SUBAGENTS = 256

export const CORE_BUCKETS = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']
export const FULL_REVIEW_BUDGET = Object.freeze({ leadSteps: 30, teamTokens: 3000000 })
/** v7.35: single-agent review budget gate (lead steps + lead tokens since review start). */
export const SINGLE_REVIEW_BUDGET = Object.freeze({ leadSteps: 25, teamTokens: 2000000, wrapUpSteps: 3 })
/** v7.38: implementation-turn budget (code-implement / team-coding turns). */
export const IMPLEMENT_BUDGET = Object.freeze({ leadSteps: 15, teamTokens: 1500000, wrapUpSteps: 3 })

/** v7.30: machine-readable stage gate for the v7.29 whole-review budget. */
export function reviewBudgetGate(usage, limits = FULL_REVIEW_BUDGET) {
  const rawSteps = usage && usage.lead ? usage.lead.calls : undefined
  const rawTokens = usage && usage.team ? usage.team.totalTokens : undefined
  const hasMissingField = usage != null && Object.hasOwn(usage, 'missing')
  const missingInvalid = hasMissingField && !Array.isArray(usage.missing)
  const missing = Array.isArray(usage?.missing) ? usage.missing.length : 0
  // Counters must be finite, non-negative safe integers. Incomplete child
  // accounting is also unavailable: a partial team sum must never pass a budget.
  const leadSteps = Number.isSafeInteger(rawSteps) && rawSteps >= 0 ? rawSteps : null
  const teamTokens = !missingInvalid && missing === 0 && Number.isSafeInteger(rawTokens) && rawTokens >= 0 ? rawTokens : null
  const reasons = []
  if (leadSteps === null) reasons.push('lead.calls unavailable')
  else if (leadSteps >= limits.leadSteps) reasons.push(`lead steps ${leadSteps} >= ${limits.leadSteps}`)
  if (missingInvalid) reasons.push('team usage missing-list unavailable')
  else if (missing > 0) reasons.push(`team usage incomplete: ${missing} subagent(s) unavailable`)
  else if (teamTokens === null) reasons.push('team.totalTokens unavailable')
  else if (teamTokens >= limits.teamTokens) reasons.push(`team tokens ${teamTokens} >= ${limits.teamTokens}`)
  return { decision: reasons.length ? 'STOP' : 'CONTINUE', leadSteps, teamTokens, limits: { ...limits }, reasons }
}
const ALL_BUCKETS = [...CORE_BUCKETS, 'reasoningTokens']

/** Storage roots; env-overridable so tests can point at fixtures. */
export function defaultRoots() {
  const base = process.env.CODING_TOKEN_DSH_ROOT || join(homedir(), '.dsh')
  return {
    sessionsRoot: process.env.CODING_TOKEN_SESSIONS_ROOT || join(base, 'sessions'),
    projcacheRoot: process.env.CODING_TOKEN_PROJCACHE_ROOT || join(base, 'storages', 'session_projcache', 'sessions'),
  }
}

function num(v) { return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0 }

function readBoundedFile(file, limit, label) {
  const pathStat = lstatSync(file)
  if (!pathStat.isFile()) throw new Error(`${label} is not a regular file`)
  const fd = openSync(file, 'r')
  try {
    const openedStat = fstatSync(fd)
    if (!openedStat.isFile() || openedStat.dev !== pathStat.dev || openedStat.ino !== pathStat.ino) {
      throw new Error(`${label} changed while opening; refusing to read it`)
    }
    const size = openedStat.size
    if (size > limit) throw new Error(`${label} exceeds size limit (${size} > ${limit} bytes)`)
    const buf = Buffer.alloc(size)
    let offset = 0
    while (offset < size) {
      const n = readSync(fd, buf, offset, size - offset, offset)
      if (n === 0) break
      offset += n
    }
    return offset === size ? buf : buf.subarray(0, offset)
  } finally {
    closeSync(fd)
  }
}

export function readLogText(file) {
  const buf = readBoundedFile(file, MAX_LOG_COMPRESSED_BYTES, 'session log')
  let text
  if (buf.length >= 4 && buf[0] === 0x28 && buf[1] === 0xb5 && buf[2] === 0x2f && buf[3] === 0xfd) {
    text = zlib.zstdDecompressSync(buf, { maxOutputLength: MAX_LOG_DECOMPRESSED_BYTES }).toString('utf8')
  } else {
    text = buf.toString('utf8')
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_LOG_DECOMPRESSED_BYTES) throw new Error('session log exceeds decompressed size limit')
  return text
}

export function parseEvents(text) {
  const out = []
  let offset = 0
  let records = 0
  while (offset < text.length) {
    const end = text.indexOf('\n', offset)
    const trailingFragment = end < 0
    const stop = trailingFragment ? text.length : end
    const line = text.slice(offset, stop)
    offset = trailingFragment ? text.length : end + 1
    if (!line.trim()) continue
    // Bound work by input records, not successfully parsed JSON events. Otherwise
    // an attacker can force a full scan of millions of malformed lines.
    if (++records > MAX_LOG_EVENTS) throw new Error('session log exceeds event count limit')
    if (Buffer.byteLength(line, 'utf8') > MAX_LOG_LINE_BYTES) throw new Error('session log contains a line exceeding the size limit')
    try { out.push(JSON.parse(line)) } catch {
      // v7.41: a live session log may be read while its final record is still
      // being appended. Only an unterminated trailing fragment is tolerated;
      // any malformed complete line is still a hard error (refuse to undercount).
      if (trailingFragment) continue
      throw new Error('session log contains a malformed JSON record; refusing to undercount usage')
    }
  }
  return out
}

function usageOfEvent(e) {
  const u = (e && e.data && (e.data.usage || (e.data.message && e.data.message.usage))) || {}
  const st = {}
  for (const b of ALL_BUCKETS) st[b] = num(u[b])
  st.credits = typeof u.workbuddyCredits === 'number' && Number.isFinite(u.workbuddyCredits) ? u.workbuddyCredits : null
  return st
}

function foldUsage(events) {
  const st = {}
  for (const b of ALL_BUCKETS) st[b] = 0
  let credits = 0
  let creditsSeen = 0
  let calls = 0
  for (const e of events) {
    if (e.type !== 'assistant/message') continue
    const u = usageOfEvent(e)
    for (const b of ALL_BUCKETS) st[b] += u[b]
    if (u.credits !== null) { credits += u.credits; creditsSeen++ }
    calls++
  }
  return { ...st, credits: creditsSeen ? credits : null, calls }
}

function stateFromProjcache(file) {
  const j = JSON.parse(readBoundedFile(file, MAX_PROJCACHE_BYTES, 'session projection cache').toString('utf8'))
  const val = j && j.record && j.record.rows && j.record.rows.codingTokens && j.record.rows.codingTokens.val
  if (!val || typeof val !== 'object') return null
  const st = {}
  for (const b of ALL_BUCKETS) st[b] = num(val[b])
  st.credits = null // projcache codingTokens row carries no per-call credits
  st.calls = num(val.calls)
  return st
}

// v7.29: elapsedSec is execution wall time. `plugin:*` (and other host bookkeeping)
// events can arrive long after the child's turn/end and must not inflate it.
const EXECUTION_TIME_TYPES = new Set(['assistant/message', 'step/end', 'turn/end'])
function lastEventTime(events) {
  let t = null
  for (const e of events) {
    if (!EXECUTION_TIME_TYPES.has(e.type)) continue
    if (typeof e.time === 'number' && Number.isFinite(e.time) && (t === null || e.time > t)) t = e.time
  }
  return t
}

function safePathSegment(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && value !== '.' && value !== '..' && /^[A-Za-z0-9._-]+$/.test(value)
}

function findSessionDir(sessionsRoot, sessionId) {
  if (!safePathSegment(sessionId)) return null
  let wsDirs = []
  try { wsDirs = readdirSync(sessionsRoot, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name) } catch { return null }
  for (const ws of wsDirs) {
    const p = join(sessionsRoot, ws, sessionId)
    if (existsSync(join(p, 'session.v4.jsonl.zstd'))) return p
  }
  return null
}

/** Pick the newest session dir under sessionsRoot whose log matches the workspace cwd and has subagents. */
export function findRecentSession(sessionsRoot, workspace, recentMinutes = 360) {
  const cutoff = Date.now() - recentMinutes * 60000
  let best = null
  let wsDirs = []
  try { wsDirs = readdirSync(sessionsRoot, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name) } catch { return null }
  for (const ws of wsDirs) {
    let entries = []
    try { entries = readdirSync(join(sessionsRoot, ws), { withFileTypes: true }).filter(d => d.isDirectory()) } catch { continue }
    for (const d of entries) {
      const log = join(sessionsRoot, ws, d.name, 'session.v4.jsonl.zstd')
      let mtime = 0
      try { mtime = statSync(log).mtimeMs } catch { continue }
      if (mtime < cutoff) continue
      let text = ''
      try { text = readLogText(log) } catch { continue }
      const first = text.split('\n').find(l => l.trim())
      let head = null
      try { head = JSON.parse(first || 'null') } catch { head = null }
      if (!head || head.type !== 'session') continue
      if (workspace && resolve(head.cwd || '') !== resolve(workspace)) continue
      if (!text.includes('"subagent/catalog"')) continue
      if (!best || mtime > best.mtime) best = { sessionId: d.name, mtime, log }
    }
  }
  return best
}

/**
 * Collect lead + subagent usage for one parent session.
 */
export function collectTeamUsage(opts = {}) {
  const roots = opts.roots || defaultRoots()
  let sessionId = opts.sessionId
  let logFile = opts.logFile
  if (!logFile) {
    if (!sessionId && opts.workspace) {
      const hit = findRecentSession(roots.sessionsRoot, opts.workspace, opts.recentMinutes)
      if (!hit) throw new Error('no recent session with subagents found for workspace ' + opts.workspace)
      sessionId = hit.sessionId
      logFile = hit.log
    } else if (sessionId) {
      const dir = findSessionDir(roots.sessionsRoot, sessionId)
      if (!dir) throw new Error('session log not found for ' + sessionId)
      logFile = join(dir, 'session.v4.jsonl.zstd')
    } else {
      throw new Error('collectTeamUsage needs sessionId or workspace')
    }
  }
  const events = parseEvents(readLogText(logFile))
  const head = events.find(e => e.type === 'session') || {}
  const lead = foldUsage(events)
  const interrupted = new Set()
  for (const e of events) {
    if (e.type === 'tool/ptc-dispatch' && e.data && e.data.name === 'interrupt_agent') {
      const a = e.data.arguments || {}
      const n = a.agent || a.name || a.subagent
      if (typeof n === 'string' && n.trim() && interrupted.size < MAX_TEAM_SUBAGENTS) interrupted.add(n.trim().slice(0, 128))
    }
  }
  const subagents = []
  const missing = []
  const sources = {}
  // Catalog events may be repeated as child metadata is updated. Count each
  // child once, and cap unique children so a hostile parent log cannot trigger
  // hundreds of thousands of filesystem scans.
  const catalog = new Map()
  let omittedSubagents = 0
  for (const e of events) {
    if (e.type !== 'subagent/catalog' || !e.data || !e.data.childId) continue
    const childId = String(e.data.childId)
    if (catalog.has(childId)) catalog.set(childId, e)
    else if (catalog.size < MAX_TEAM_SUBAGENTS) catalog.set(childId, e)
    else omittedSubagents++
  }
  for (const e of catalog.values()) {
    const rawName = typeof e.data.name === 'string' ? e.data.name : String(e.data.childId)
    const name = rawName.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 120)
    const childId = String(e.data.childId)
    if (!safePathSegment(childId)) {
      missing.push({ name, childId, reason: 'invalid child session id; refusing path traversal' })
      continue
    }
    let st = null
    let source = 'missing'
    let childEvents = null
    const pc = join(roots.projcacheRoot, childId + '.json')
    if (existsSync(pc)) {
      try { st = stateFromProjcache(pc); if (st) source = 'projcache' } catch { st = null }
    }
    const dir = findSessionDir(roots.sessionsRoot, childId)
    if (dir) {
      try { childEvents = parseEvents(readLogText(join(dir, 'session.v4.jsonl.zstd'))) } catch { childEvents = null }
    }
    if (!st && childEvents) {
      try { const folded = foldUsage(childEvents); if (folded.calls > 0) { st = folded; source = 'log-fold' } } catch { st = null }
    }
    if (!st) { missing.push({ name, childId, reason: 'no projection cache and no readable session log' }); continue }
    sources[source] = (sources[source] || 0) + 1
    const role = /^hunter/i.test(name) ? 'hunter' : /^verifier/i.test(name) ? 'verifier' : 'subagent'
    const created = Number(e.data.childCreatedAt)
    const ended = childEvents ? lastEventTime(childEvents) : null
    const elapsedSec = Number.isFinite(created) && ended !== null && ended >= created ? Math.round((ended - created) / 100) / 10 : null
    subagents.push({ name, childId, role, interrupted: interrupted.has(name), source, elapsedSec, ...st })
  }
  if (omittedSubagents) missing.push({ name: `${omittedSubagents} additional subagent(s) omitted by safety limit`, childId: null, reason: `unique subagent limit is ${MAX_TEAM_SUBAGENTS}` })
  const members = [{ role: 'lead', state: lead, interrupted: false }, ...subagents.map(s => ({ role: s.role, state: s, interrupted: s.interrupted }))]
  const team = aggregateTeamUsage(members)
  const childCredits = subagents.reduce((a, s) => a + (s.credits === null ? 0 : s.credits), 0)
  const creditsObservedChildren = subagents.filter(s => s.credits !== null).length
  const timed = subagents.filter(s => typeof s.elapsedSec === 'number')
  const slowest = timed.length ? timed.reduce((a, b) => (b.elapsedSec > a.elapsedSec ? b : a)) : null
  const timing = {
    timed: timed.length,
    untimed: subagents.length - timed.length,
    totalSec: timed.length ? Math.round(timed.reduce((a, s) => a + s.elapsedSec, 0) * 10) / 10 : null,
    averageSec: timed.length ? Math.round((timed.reduce((a, s) => a + s.elapsedSec, 0) / timed.length) * 10) / 10 : null,
    slowest: slowest ? { name: slowest.name, elapsedSec: slowest.elapsedSec } : null,
    interruptedSec: timed.length ? Math.round(timed.filter(s => s.interrupted).reduce((a, s) => a + s.elapsedSec, 0) * 10) / 10 : null,
  }
  return {
    sessionId,
    workspace: head.cwd || opts.workspace || null,
    collectedAt: new Date().toISOString(),
    lead,
    subagents,
    missing,
    team,
    credits: {
      lead: lead.credits,
      childrenObserved: creditsObservedChildren,
      childrenTotal: creditsObservedChildren ? childCredits : null,
      complete: lead.credits !== null && creditsObservedChildren === subagents.length,
    },
    sources,
    timing,
  }
}

/** Human-readable report for the /tokens team command and review reports. */
export function renderTeamReport(res, confirmedFindings) {
  const lines = [formatTeamSummary(res.team, confirmedFindings)]
  lines.push(`  lead: ${res.lead.calls} model call(s); uncached ${res.lead.inputTokens}, output ${res.lead.outputTokens}, cache read ${res.lead.cacheReadTokens}`)
  for (const s of res.subagents) {
    const t = s.inputTokens + s.outputTokens + s.cacheReadTokens + s.cacheWriteTokens
    lines.push(`  ${s.role} ${s.name}${s.interrupted ? ' [interrupted]' : ''}: ${t} tokens (${s.source}${typeof s.elapsedSec === 'number' ? ', ' + s.elapsedSec + 's' : ''})`)
  }
  if (res.timing && res.timing.timed) lines.push(`  timing: total ${res.timing.totalSec}s, average ${res.timing.averageSec}s, slowest ${res.timing.slowest ? res.timing.slowest.name + ' ' + res.timing.slowest.elapsedSec + 's' : 'n/a'}; interrupted ${res.timing.interruptedSec ?? 0}s`)
  if (res.missing.length) lines.push('  missing (not counted): ' + res.missing.map(m => m.name).join(', '))
  if (res.credits.lead !== null) lines.push(`  workbuddy credits: lead ${res.credits.lead.toFixed(2)}${res.credits.childrenTotal !== null ? ' + children ' + res.credits.childrenTotal.toFixed(2) : ' (children n/a)'}`)
  return lines.join('\n')
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : ''
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  const args = process.argv.slice(2)
  const get = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined }
  try {
    const res = collectTeamUsage({
      sessionId: get('--session'),
      workspace: get('--workspace'),
      recentMinutes: Number(get('--recent') || 360),
    })
    if (args.includes('--gate')) {
      const gate = reviewBudgetGate(res)
      console.log(JSON.stringify(gate, null, 2))
      process.exitCode = gate.decision === 'STOP' ? 3 : 0
    } else if (args.includes('--json')) console.log(JSON.stringify(res, null, 2))
    else console.log(renderTeamReport(res, Number(get('--findings') || 0) || undefined))
  } catch (e) {
    console.error('team-usage: ' + (e && e.message ? e.message : String(e)))
    process.exit(1)
  }
}
