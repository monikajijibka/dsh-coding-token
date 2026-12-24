/**
 * dsh-coding-token/focus — preset-scoped focus layer for the Coding preset.
 *
 * Mounted INSIDE the `coding` preset only (so sibling presets keep their own tools
 * and prompt sections untouched). Positive tool policy, section masks and a
 * runtime progress reminder:
 *
 *  1. Keep only the positive Coding allow list (`tool-policy.js`) for inherited
 *     tools, with a legacy deny fallback when a host rejects the allow mask; the
 *     preset's own tools are not filtered by restrict. Tools registered directly
 *     in an agent scope (dsh-cua's `cua_run_code`) are also removed from the
 *     Coding SDK/program bindings by the filtered PTC root (`tool-registry.js`)
 *     and denied at execution by the guard installed here.
 *  2. Shadow a few large host prompt sections with empty text in this scope:
 *     CUA guidance, the team playbook, timeline planning, deliverable-file hints,
 *     the web-surface blurb, @file-reference hints and harness source note.
 *     The plugins stay loaded globally; only this preset's prompt gets smaller.
 *  3. Hard output budget: clamp `maxTokens` on every model request from this
 *     preset via the `agent/request` waterfall (default 32,768), because the
 *     persona's 1-2k target alone is advisory.
 *  4. v7.31 runtime review budget: after code-review is loaded in a turn, an
 *     execution guard blocks new subagent/subagent_fork/wait_agent calls at
 *     30 assistant steps or 3M team tokens since the review started; a prune
 *     notice reminds the model not to reload a pruned skill/reference.
 */
export const name = 'coding-focus'
export const inject = ['tools', 'systemPrompt']

import { ALLOW_TOOLS, HIDDEN_PER_AGENT_TOOLS, LEGACY_DENY_TOOLS, allowedToolsForPlatform } from './tool-policy.js'
import { collectTeamUsageCached, reviewBudgetGate, SINGLE_REVIEW_BUDGET, IMPLEMENT_BUDGET } from './team-usage.js'
import { createLoopMonitor, extractToolFingerprint } from './loop-check.js'
import { isLoopCheckEnabled } from './loop-check-state.js'
import { toolCallsOf, parseWorkStateMarker } from './work-state.js'

export { ALLOW_TOOLS, HIDDEN_PER_AGENT_TOOLS, LEGACY_DENY_TOOLS, allowedToolsForPlatform }

/** Legacy deny list kept only as a fallback when a host rejects the positive allow list. */
export const DENY_TOOLS = LEGACY_DENY_TOOLS

/**
 * Install the positive inherited-tool allow list. If a host rejects it because
 * an allowed name is unknown there, retry with the known subset parsed from the
 * host's diagnostic; if even that fails, fall back to the legacy deny list.
 * The execution guard is the final backstop for tools registered directly in an
 * agent scope (which tools.restrict() cannot filter).
 */
function installToolPolicy(ctx, warnOnce) {
  const wanted = allowedToolsForPlatform()
  let restricted = false
  try {
    ctx.effect(() => ctx.tools.restrict({ allow: [...wanted] }), 'coding-focus: allow only coding tools')
    restricted = true
  } catch (error) {
    warnOnce('focus allowlist', error)
  }
  if (!restricted) {
    // Older hosts (or a provider that is not registered yet) may reject the
    // positive list. The custom PTC root still filters program bindings by the
    // same ALLOW_TOOLS and the guard below denies execution, so the legacy
    // deny mask remains a safe fallback for the direct model surface.
    ctx.effect(() => ctx.tools.restrict({ deny: [...LEGACY_DENY_TOOLS] }), 'coding-focus: legacy deny fallback')
  }
  if (typeof ctx.tools.guard === 'function') {
    const allowed = new Set([...wanted, 'run_code'])
    ctx.effect(
      () => ctx.tools.guard(exec => exec && typeof exec.name === 'string' && !allowed.has(exec.name)
        ? `Coding preset: tool "${exec.name}" is not available in this preset.`
        : undefined),
      'coding-focus: tool execution guard',
    )
  }
}

/** Host prompt sections shadowed with empty text inside the Coding preset. */
export const HIDE_SECTIONS = Object.freeze([
  { name: 'computer-use:dsh-cua', order: 3000 },
  { name: 'agent-team-playbook:instructions@100', order: 100 },
  { name: 'timeline:planning', order: 120 },
  { name: 'ui:deliverable-file-references', order: 9000 },
  { name: 'app:web-surface', order: 10100 },
  { name: 'context:file-reference', order: 900 },
  { name: 'harness:source', order: 10000 },
])

/** Default hard ceiling on output tokens per model request (reasoning included). */
export const DEFAULT_MAX_OUTPUT_TOKENS = 32768

function resolveMaxOutputTokens(config) {
  const value = config?.maxOutputTokens
  return Number.isSafeInteger(value) && value > 0 ? value : DEFAULT_MAX_OUTPUT_TOKENS
}

/** Default consecutive silent tool steps before a progress reminder. */
export const DEFAULT_PROGRESS_QUIET_STEPS = 5

/** v7.45: steps at which the single-review budget emits a fixed early wrap-up warning (before the 25-step gate). */
export const SINGLE_REVIEW_WARN_STEPS = 20

/** v7.49: a step whose output (reasoning included) reaches this many tokens earns a fixed next-step nudge. */
export const OUTPUT_BLOAT_TOKENS = 8192
/** v7.49: fraction of SINGLE_REVIEW_BUDGET.teamTokens at which a fixed early token-budget warning appears. */
export const SINGLE_REVIEW_TOKEN_WARN_RATIO = 0.75

const PROGRESS_AFTER_SPEECH = 'Your last {n} tool steps had no visible assistant text. Before your next tool call, tell the user what you have found and what you will do next in one short chat message in the user\'s language. Put that message in the SAME assistant message that also calls the tools - a progress message without a tool call ends the turn, so never end the turn with progress text alone while work is unfinished. Honor an explicit request for silence.'
const PROGRESS_START = 'You started this turn with {n} tool steps and no visible text. Before your next tool call, tell the user in one sentence what you are doing and why, in the user\'s language. Put that sentence in the SAME assistant message that also calls the tools - a progress message without a tool call ends the turn, so never end the turn with progress text alone while work is unfinished. Honor an explicit request for silence.'

function resolveQuietSteps(config) {
  const value = config?.progressEverySteps
  return Number.isSafeInteger(value) && value > 0 ? value : DEFAULT_PROGRESS_QUIET_STEPS
}

/**
 * Apply the Coding-only mask.
 * @param ctx - preset-scoped Cordis context (has tools + systemPrompt).
 * @param config - optional { maxOutputTokens, progressEverySteps, progressReminder }.
 */
/** v7.31: runtime budget stop tools - spawning or waiting is denied once the review gate is hit. */
const REVIEW_STOP_TOOLS = new Set(['subagent', 'subagent_fork', 'wait_agent'])
const REVIEW_EXPLORATION_TOOLS = new Set(['read', 'grep', 'glob', 'read_image'])
const PRUNE_RELOAD_NOTICE = 'A prior skill/reference tool result was pruned. If you already wrote a compact checklist/ledger, use it and do NOT reload the code-review skill or its references. If you have NOT written one yet, reload the code-review skill ONCE now and immediately write a short checklist to the ledger before more file reads. If a fact is missing, state it as unverified instead.'

function visibleTextOf(event) {
  const d = event && event.data
  const blocks = (d && d.message && d.message.content) || (d && d.content)
  if (!Array.isArray(blocks)) return ''
  return blocks.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n')
}
// v7.51: detect a work-state block in either visible text or reasoning, matching
// the work-state fold's parse order. Reused only for the missing-reminder gate.
function hasWorkStateMarker(event) {
  const d = event && event.data
  const blocks = (d && d.message && d.message.content) || (d && d.content)
  if (!Array.isArray(blocks)) return false
  for (const block of blocks) {
    if (!block || (block.type !== 'text' && block.type !== 'reasoning') || typeof block.text !== 'string') continue
    if (parseWorkStateMarker(block.text)) return true
  }
  return false
}
function isScratchReviewPath(p) {
  const x = String(p || '')
  return /(^|[\\/])\.review(?:[\\/_-]|$)/i.test(x) || /(^|[\\/])(ledger|triage|verdicts?|review-notes)[^\\/]*\.json$/i.test(x)
}
function isSourceEditCall(call) {
  if (!call) return false
  if (call.name === 'apply_patch') {
    const text = String((call.args && call.args.input) || '')
    const paths = [...text.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map(m => m[1].trim())
    if (!paths.length) return true
    return paths.some(p => !isScratchReviewPath(p))
  }
  if (call.name === 'write' || call.name === 'edit') {
    const p = String((call.args && (call.args.file_path || call.args.path)) || '')
    return p ? !isScratchReviewPath(p) : true
  }
  return false
}

// v7.52: classify concrete edit targets so the snapshot guard only blocks real
// file mutations (never bare {name:'write'} test probes or review-scratch files).
function editTargetPaths(call) {
  if (!call) return null
  if (call.name === 'apply_patch') {
    const text = String((call.args && (call.args.input || call.args.patch)) || '')
    if (!text) return null
    return [...text.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map(m => m[1].trim())
  }
  if (call.name === 'write' || call.name === 'edit' || call.name === 'str_replace_editor') {
    const p = String((call.args && (call.args.file_path || call.args.path)) || '')
    return p ? [p] : null
  }
  return null
}

function isBuildArtifactPath(p) {
  return /\.(?:o|d|elf|hex|bin|map|su|lst)$/i.test(String(p || ''))
}

// Shell file mutations (Remove-Item, rm, del, Set-Content, Move-Item...) unless
// every targeted path is review scratch, a backup archive, or a build artifact.
// v7.53: shell parsing operates ONLY on pwsh/bash command strings (never on
// run_code's outer JS source or assistant/message blocks). A mutation verb counts
// only in command position (after start/;/newline/}) so labels like 'DEL '+$rel
// or strings inside scripts never match.
const SHELL_COMMAND_TOOLS = new Set(['pwsh', 'bash', 'shell'])
function shellCommandOf(call) {
  if (!call || !SHELL_COMMAND_TOOLS.has(call.name)) return ''
  const a = call.args
  if (!a) return ''
  if (typeof a === 'string') return a
  return typeof a.command === 'string' ? a.command : ''
}

function resolveShellVars(text) {
  const vars = {}
  for (const m of String(text).matchAll(/\$([A-Za-z_]\w*)\s*=\s*(?:'([^'\r\n]*)'|"([^"\r\n]*)")/g)) {
    vars[m[1]] = m[2] !== undefined ? m[2] : m[3]
  }
  return String(text).replace(/\$([A-Za-z_]\w*)/g, (tok, k) => Object.hasOwn(vars, k) ? vars[k] : tok)
}

function shellCommandStatements(text) {
  const resolved = resolveShellVars(text)
  const out = []
  for (const m of resolved.matchAll(/(?:^|[;{}|\n]\s*)\s*(?:&\s*)?(Remove-Item|rm|del|Set-Content|Add-Content|Move-Item|Copy-Item)\b([^;|}\n]*)/gi)) {
    out.push({ verb: m[1].toLowerCase(), args: m[2] || '' })
  }
  return out
}

function isShellMutationText(text) {
  const t = String(text || '')
  if (!t) return false
  for (const { verb, args } of shellCommandStatements(t)) {
    // Strip build intermediate artifacts including globs (build\*.o, *.elf...).
    const seg = args.replace(/[^\s,;|&'"]*\.(?:o|d|elf|hex|bin|map|su)(?![A-Za-z0-9])/gi, ' ')
    if (verb === 'copy-item') {
      // Copy-Item into backups/scratch is snapshot evidence, not a source edit;
      // Copy-Item overwriting a project/source target requires a snapshot.
      const tail = seg.slice(-90)
      if (/backups?[\\/]|\.review/i.test(tail)) continue
      const paths = seg.match(/[A-Za-z0-9_\\/.:-]+[\\/][A-Za-z0-9_\\/.:-]+|[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,6}/g) || []
      const real = paths.filter(p => !/^-[a-z]/i.test(p) && !/^(?:SilentlyContinue|Continue)$/i.test(p) && !/^Core\b/i.test(p) && !/^Src\b/i.test(p))
      if (real.some(p => !isScratchReviewPath(p) && !isBuildArtifactPath(p)) || /\$[A-Za-z_]/.test(seg)) return true
      continue
    }
    if (/\$[A-Za-z_]/.test(seg)) return true
    const paths = seg.match(/[A-Za-z0-9_\\/.:-]+[\\/][A-Za-z0-9_\\/.:-]+|[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,6}/g) || []
    const real = paths.filter(p => !/^-[a-z]/i.test(p) && !/^(?:SilentlyContinue|Continue)$/i.test(p))
    if (!real.every(p => isScratchReviewPath(p) || isBuildArtifactPath(p) || /backups?[\\/]/i.test(p))) return true
  }
  return false
}

// Evidence of a real pre-edit snapshot: project backup script snapshot run, or a
// Copy-Item whose destination resolves into a backup directory. Variable
// assignments like $bk='...backups\\...' are substituted first.
function isSnapshotCommand(text) {
  const t = String(text || '')
  if (!t) return false
  const resolved = resolveShellVars(t)
  if (/\bbackup\.(?:cmd|sh|ps1)\b[^\r\n]*\bsnapshot\b/i.test(resolved) && !/^\s*(?:Get-Content|Select-String|type)\b/i.test(resolved)) return true
  for (const { verb, args } of shellCommandStatements(resolved)) {
    if (verb === 'copy-item' && /backups?[\\/]/i.test(args.slice(-90))) return true
  }
  return false
}

function isNonScratchSourceEdit(call) {
  if (!call) return false
  const paths = editTargetPaths(call)
  if (paths) return paths.length === 0 || paths.some(p => !isScratchReviewPath(p) && !isBuildArtifactPath(p))
  const cmd = shellCommandOf(call)
  if (cmd) return isShellMutationText(cmd)
  return false
}

const CODING_SKILL_NAMES = new Set(['code-review', 'code-implement', 'team-coding'])
const SCRIPT_TOOLS = new Set(['pwsh', 'run_code', 'bash', 'shell'])
function scriptTextOf(call) {
  if (!call || !call.args) return ''
  const a = call.args
  if (typeof a === 'string') return a
  for (const k of ['command', 'code', 'input', 'script']) if (typeof a[k] === 'string') return a[k]
  return ''
}
function isScriptTool(call) { return !!call && SCRIPT_TOOLS.has(call.name) }
function resultTextOf(event) {
  const d = event && event.data
  const blocks = (d && d.message && d.message.content) || (d && d.content)
  if (!Array.isArray(blocks)) return ''
  return blocks.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n')
}
function codingSkillOf(event) {
  if (!event || typeof event !== 'object') return null
  const data = event.data
  if ((event.type === 'tool/ptc-dispatch' || event.type === 'tool/call') && data && data.name === 'skill') {
    const args = data.arguments
    if (typeof args === 'string') { const m = args.match(/"name"\s*:\s*"([^"]+)"/); return m && CODING_SKILL_NAMES.has(m[1]) ? m[1] : null }
    return args && CODING_SKILL_NAMES.has(args.name) ? args.name : null
  }
  const blocks = event.type === 'assistant/message' && data && data.message && data.message.content
  if (!Array.isArray(blocks)) return null
  for (const block of blocks) {
    if (!block || block.type !== 'tool-call' || block.name !== 'skill') continue
    let value = block.arguments
    if (typeof value === 'string') { try { value = JSON.parse(value) } catch { continue } }
    if (value && CODING_SKILL_NAMES.has(value.name)) return value.name
  }
  return null
}
// v7.39: a script counts as executed only when it is actually invoked
// (node/npx + script path). Mentioning it in Get-Content / Select-String / a
// comment / a patch body is not execution. Quotes and backticks are allowed
// before the runner so run_code code strings still match.
const INVOCATION_HEAD = '(?:^|[\\s;&|(`\'"])(?:node(?:\\.exe)?|npx)\\s[^\\r\\n;]*'
function invokesScript(text, namePattern) {
  if (typeof text !== 'string' || !text) return false
  return new RegExp(INVOCATION_HEAD + namePattern, 'i').test(text)
}
function isDiffReviewCall(call) {
  // v7.53: real diff evidence must come from a shell command (pwsh/bash), not a
  // run_code JS string or ledger/quote gates (those are review gates, not diff review).
  const text = shellCommandOf(call)
  if (!text) return false
  if (/(?:^|[\s;&|(])git\s+diff\b/i.test(text)) return true
  if (/(?:^|[\s;&|(])diff\s+--no-index\b/i.test(text)) return true
  if (/\bCompare-Object\b/i.test(text)) return true
  return false
}

// Build invocation in command position: build.cmd/build.ps1, make, npm test/run —
// never a bare word 'build' inside a path filter or directory-search label.
function isBuildCommandText(text) {
  const t = String(text || '')
  if (!t) return false
  if (/(?:^|[\s;&|'"`])(?:\.?[\\/])?(?:[^\s;&|'"`]*[\\/])?build\.(?:cmd|ps1|sh)\b/i.test(t)) return true
  if (/(?:^|[;\n]\s*|\|\s*)(?:&\s*)?make(?:\.exe)?(?:\s|$)/i.test(t)) return true
  if (/(?:^|[\s;&|])npm(?:\.cmd)?\s+(?:test|run\b)/i.test(t)) return true
  return false
}

// v7.54: extract the positional ledger file argument passed to a node script;
// returns null for --help / -h / flag-only invocations so they never arm gates.
function scriptPositionalArg(text, scriptBase) {
  const t = String(text || '')
  const re = new RegExp('(?:^|[\\s;&|(\'"])' + '(?:node(?:\\.exe)?|npx)\\s+[^\\r\\n;|&]*' + scriptBase + '\\s+([^\\s;|&]+)', 'i')
  const m = t.match(re)
  if (!m) return null
  const v = m[1].replace(/^['"]|['"]$/g, '')
  if (!v || v.startsWith('-')) return null
  return v
}
function triageLedgerOption(text) {
  const t = String(text || '')
  const m = t.match(/--ledger(?:=|\s+)['"]?([^'"\s;|&]+)['"]?/)
  return m ? m[1] : null
}
function normPathKey(p) {
  return String(p || '').replace(/^['"]|['"]$/g, '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '').toLowerCase()
}
function isLedgerJsonPath(p) {
  const k = normPathKey(p)
  return /(^|\/)ledger[^/]*\.json$/i.test(k)
}
function isSessionLedgerPath(state, p) {
  const k = normPathKey(p)
  if (!k) return false
  if (state.writtenLedgers && state.writtenLedgers[k]) return true
  // Legacy canonical default path accepted only after triage actually ran this review.
  return k === '.review-scratch/ledger.json' && !!state.gateTriage
}
function isSkillReferencePath(p) {
  const k = String(p || '').replace(/\\/g, '/')
  return /\/references\/[^/]+\.md$/i.test(k) && /code-review|code-implement|skills/i.test(k)
}

// v7.55: a review turn is finished only when the assistant actually produced the
// report (result card or final report headings). A progress message plus a
// work-state block is NOT a report.
const REPORT_MARKERS = /\*\*结果卡\*\*|\*\*Result card\*\*|##\s*Final report|##\s*审查结论|##\s*1\.\s*Conclusion|##\s*结论/
function reportDelivered(state) {
  return !!(state && state.reportSeen)
}
function hasOpenTodos(state) {
  return !!(state && state.openTodos > 0)
}

function missingObligations(state) {
  const out = []
  if (state.reviewActive) {
    if (!state.teamUsageCollected) out.push('team-usage')
    if (!state.gateTriage) out.push('triage.mjs')
    if (!state.gateLedgerPassed) out.push('check-ledger.mjs (ledger: OK)')
    if (!state.gateQuotesPassed) out.push('verify-quotes.mjs (0 fail)')
  }
  if (state.fixVerifyPending) out.push('fix-verify diff review')
  return out
}

/**
 * v7.44: freeze budget-gate context text at threshold labels.
 * reviewBudgetGate reasons carry live counters (lead steps 26 >= 25) and the wrap-up text
 * printed how many wrap-up steps were left; either changes on every step after the gate
 * opens, so DSH re-sends the whole runtime-context snapshot each time. Emit only the
 * threshold label: a new limit kind (e.g. team tokens) or the STOP phase still changes text.
 */
function budgetLimitLabels(gate, limits) {
  const out = []
  for (const reason of gate.reasons) {
    if (/^lead steps \d+ >= /.test(reason)) out.push(`lead steps limit ${limits.leadSteps} reached`)
    else if (/^team tokens \d+ >= /.test(reason)) out.push(`team tokens limit ${limits.teamTokens} reached`)
    else out.push(reason)
  }
  return out.join('; ')
}

/** v7.31: make the whole-review budget an execution guard, not only prose. */
function installReviewBudgetGuard(ctx, deps, warnOnce) {
  const collect = deps && typeof deps.collectTeamUsage === 'function' ? deps.collectTeamUsage : collectTeamUsageCached
  const states = new WeakMap()
  const stateOf = (session) => {
    let state = states.get(session)
    if (!state) { state = { reviewActive: false, implementActive: false, steps: 0, turnTokens: 0, turnUncachedTokens: 0, lastOutputTokens: 0, baselineTeamTokens: null, pruneNotice: false, edited: false, teamUsageCollected: false, teamUsagePending: false, teamTokensReportPending: false, fixVerifyPending: false, fixVerifyEvidence: false, wrapAtStep: null, gateTriage: false, gateLedgerCmd: 0, gateLedgerPassed: false, gateQuotesCmd: 0, gateQuotesPassed: false, gatesPending: false, eventSeq: 0, workStateSeen: false, skillStep: 0, patchMismatchNotice: false, codingSessionActive: false, turnSkillLoaded: false, workStateTurnUpdated: false, snapshotReady: false, loadedSkills: {}, pruneReloadAllowance: false, teamUsageAfterEdit: false, stepsSinceTeamUsage: -1, teamUsageStale: false, buildExitNonZero: false, stopSteers: 0, pendingNative: {}, buildCmdSeq: 0, writtenLedgers: {}, ledgerOkPath: '', gateLedgerPath: '', gateQuotesPath: '', refReadsAfterGate: 0, pruneReloadUsed: false, reportSeen: false, openTodos: 0, sawToolCallAfterPrompt: false }; states.set(session, state) }
    return state
  }
  const teamTotal = (session) => {
    try {
      if (!session || typeof session.id !== 'string' || !session.id) return null
      const usage = collect({ sessionId: session.id })
      // A partial sum is not a safe budget input: missing child logs/caches mean
      // the real team total may be higher than the reported total.
      if (usage && Object.hasOwn(usage, 'missing') && (!Array.isArray(usage.missing) || usage.missing.length > 0)) return null
      const total = usage && usage.team && usage.team.totalTokens
      return Number.isSafeInteger(total) && total >= 0 ? total : null
    } catch (error) {
      warnOnce('review budget usage', error)
      return null
    }
  }
  ctx.on('session/event', (session, event) => {
    try {
      if (!session || !event) return
      const state = stateOf(session)
      state.eventSeq += 1
      const deniedDispatch = event.type === 'tool/ptc-dispatch' && event.data && event.data.isError === true
      if (event.type === 'turn/start') {
        if (state.edited) state.snapshotReady = false
        state.reviewActive = false; state.implementActive = false; state.steps = 0; state.turnTokens = 0; state.turnUncachedTokens = 0; state.lastOutputTokens = 0; state.baselineTeamTokens = null; state.pruneNotice = false; state.edited = false; state.teamUsageCollected = false; state.wrapAtStep = null; state.fixVerifyEvidence = false; state.buildCmdSeq = 0
        state.pendingNative = {}
        state.workStateSeen = false; state.skillStep = 0; state.patchMismatchNotice = false
        state.turnSkillLoaded = false; state.workStateTurnUpdated = false; state.stopSteers = 0; state.loadedThisTurn = {}; state.refReadsAfterGate = 0
        if (!state.gatesPending) { state.gateTriage = false; state.gateLedgerCmd = 0; state.gateLedgerPassed = false; state.gateQuotesCmd = 0; state.gateQuotesPassed = false }
        return
      }
      if (event.type === 'assistant/message') {
        state.steps += 1
        const u = (event.data && (event.data.usage || (event.data.message && event.data.message.usage))) || {}
        const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
        state.turnTokens += n(u.inputTokens) + n(u.outputTokens) + n(u.cacheReadTokens) + n(u.cacheWriteTokens)
        state.turnUncachedTokens += n(u.inputTokens) + n(u.outputTokens) + n(u.cacheWriteTokens)
        state.lastOutputTokens = n(u.outputTokens)
        if (hasWorkStateMarker(event)) { state.workStateSeen = true; state.workStateTurnUpdated = true }
        state.openTodos = (() => {
          let n = 0
          for (const b of (event.data && event.data.message && event.data.message.content) || []) {
            if (b && b.type === 'text' && typeof b.text === 'string' && b.text.includes('work-state')) {
              const m = b.text.match(/```work-state\s*\n([\s\S]*?)\n```/)
              if (m) { try { const j = JSON.parse(m[1]); if (Array.isArray(j.todos)) n = j.todos.filter(t => t && typeof t === 'object' && t.done !== true).length } catch {} }
            }
          }
          return n
        })()
        state.patchMismatchNotice = false
        if (state.reviewActive && state.wrapAtStep === null && (state.steps >= SINGLE_REVIEW_BUDGET.leadSteps || state.turnTokens >= SINGLE_REVIEW_BUDGET.teamTokens)) state.wrapAtStep = state.steps
        if (state.teamTokensReportPending && /team\s+tokens\b/i.test(visibleTextOf(event))) state.teamTokensReportPending = false
        const vt = visibleTextOf(event)
        if (REPORT_MARKERS.test(vt)) state.reportSeen = true
        const blocks = (event.data && event.data.message && event.data.message.content) || []
        state.sawToolCallAfterPrompt = Array.isArray(blocks) && blocks.some(b => b && b.type === 'tool-call')
        state.pruneNotice = false
      }
      const skillName = codingSkillOf(event)
      if (skillName && !deniedDispatch) {
        state.skillStep = state.steps
        state.codingSessionActive = true
        state.turnSkillLoaded = true
        if (event.type === 'tool/call' || event.type === 'tool/ptc-dispatch') {
          state.loadedSkills[skillName] = (state.loadedSkills[skillName] || 0) + 1
          if (skillName === 'code-review' && state.pruneReloadAllowance) { state.pruneReloadAllowance = false; state.pruneReloadUsed = true }
          state.loadedThisTurn = state.loadedThisTurn || {}
          state.loadedThisTurn[skillName] = (state.loadedThisTurn[skillName] || 0) + 1
        }
        if (skillName === 'code-review') { state.reviewActive = true; if (state.baselineTeamTokens === null) state.baselineTeamTokens = teamTotal(session) }
        else state.implementActive = true
      } else if (event.type === 'compaction/prune' && (state.reviewActive || state.implementActive)) {
        state.pruneNotice = true
        state.pruneReloadAllowance = !state.pruneReloadUsed
      }

      // Gate/team-usage invocation latches keep recognizing run_code script text
      // (v7.38 tests). Edit, diff-review, snapshot and build evidence below only
      // come from real non-denied tool executions, never from run_code JS text.
      for (const call of toolCallsOf(event)) {
        if (event.type === 'tool/ptc-dispatch' && deniedDispatch) continue
        if (event.type !== 'tool/call' && event.type !== 'tool/ptc-dispatch') continue
        const text = isScriptTool(call) ? scriptTextOf(call) : ''
        if (text && invokesScript(text, 'team-usage(?:\\.js)?\\b')) {
          state.teamUsageCollected = true
          state.teamUsagePending = false
          state.teamTokensReportPending = true
          state.teamUsageAfterEdit = true
          state.teamUsageCmdSeq = state.eventSeq
          state.teamUsageStale = false
        }
        if (text && invokesScript(text, 'triage\\.mjs\\b')) state.gateTriage = true
        if (text && invokesScript(text, 'check-ledger\\.mjs\\b')) {
          const lp = scriptPositionalArg(text, 'check-ledger(?:\\.mjs)?')
          if (lp) { state.gateLedgerCmd = state.eventSeq; state.gateLedgerPath = normPathKey(lp) }
        }
        if (text && invokesScript(text, 'verify-quotes\\.mjs\\b')) {
          const qp = scriptPositionalArg(text, 'verify-quotes(?:\\.mjs)?')
          if (qp) { state.gateQuotesCmd = state.eventSeq; state.gateQuotesPath = normPathKey(qp) }
        }
      }
      // Native tool/call is written before guards: buffer direct native edit/shell
      // calls and only credit them once their tool/result succeeds.
      if (event.type === 'tool/call' && event.data && event.data.name !== 'run_code') {
        const cid = event.data.callId || ('seq-' + state.eventSeq)
        state.pendingNative[cid] = { name: event.data.name, args: event.data.arguments || {} }
      }
      const execCalls = []
      if (event.type === 'tool/ptc-dispatch' && !deniedDispatch && event.data && typeof event.data.name === 'string') {
        execCalls.push({ name: event.data.name, args: event.data.arguments || {} })
      } else if (event.type === 'tool/result') {
        const cid = (event.data && (event.data.toolCallId || (event.data.message && (event.data.message.toolCallId || (event.data.message.source && event.data.message.source.callId))))) || ''
        const pend = cid && state.pendingNative[cid]
        if (pend) {
          delete state.pendingNative[cid]
          const failed = !!(event.data.isError || event.data.error || (event.data.message && event.data.message.isError))
          if (!failed) execCalls.push(pend)
        }
      }
      for (const call of execCalls) {
        const cmd = shellCommandOf(call)
        const isTeamUsage = !!(cmd && invokesScript(cmd, 'team-usage(?:\\.js)?\\b'))
        if (state.teamUsageCollected && state.teamUsageCmdSeq && state.eventSeq > state.teamUsageCmdSeq && !isTeamUsage && call.name !== 'skill') {
          state.teamUsageStale = true
        }
        if (cmd && isSnapshotCommand(cmd)) state.snapshotReady = true
        if (isNonScratchSourceEdit(call) || (editTargetPaths(call) && isSourceEditCall(call))) {
          state.edited = true; state.fixVerifyPending = true; state.fixVerifyEvidence = false; state.teamUsageAfterEdit = false
        }
        if (cmd && isBuildCommandText(cmd)) state.buildCmdSeq = state.eventSeq
        if (isDiffReviewCall(call)) state.fixVerifyEvidence = true
        if (call.name === 'write' || call.name === 'edit') {
          const lp = call.args && (call.args.file_path || call.args.path)
          if (lp && isLedgerJsonPath(lp)) state.writtenLedgers[normPathKey(lp)] = true
        }
        if (cmd && invokesScript(cmd, 'triage\\.mjs\\b')) {
          const tl = triageLedgerOption(cmd)
          if (tl) state.writtenLedgers[normPathKey(tl)] = true
        }
      }
      if (event.type === 'tool/result') {
        const out = resultTextOf(event)
        if (state.gateLedgerCmd && state.eventSeq > state.gateLedgerCmd && isSessionLedgerPath(state, state.gateLedgerPath) && /ledger:\s*OK\s*\(findings\s+\d+/.test(out)) {
          state.gateLedgerPassed = true
          state.ledgerOkPath = state.gateLedgerPath
        }
        if (state.gateQuotesCmd && state.eventSeq > state.gateQuotesCmd && state.ledgerOkPath && state.gateQuotesPath === state.ledgerOkPath) {
          const m = out.match(/summary:\s*(\d+)\s+pass,\s*(\d+)\s+fail/i)
          if (m && Number(m[2]) === 0) state.gateQuotesPassed = true
        }
        if (out.includes('FS_PATCH_MISMATCH') || out.includes('Patch rejected before any change')) state.patchMismatchNotice = true
        if (state.buildCmdSeq && state.eventSeq > state.buildCmdSeq) {
          if (/\[exit (?:code: )?([1-9]\d*)\]/i.test(out) || /exit code: ([1-9]\d*)/i.test(out)) state.buildExitNonZero = true
          else if (/\[exit (?:code: )?0\]|exit code: 0/i.test(out)) state.buildExitNonZero = false
          // Consume once: a later unrelated tool result mentioning exit 1 must not re-arm.
          state.buildCmdSeq = 0
        }
      } else if (event.type === 'job/settled') {
        const label = String((event.data && event.data.label) || '')
        const detail = String((event.data && event.data.detail) || '')
        if (isBuildCommandText(label)) {
          if (/exit code: ([1-9]\d*)/i.test(detail)) state.buildExitNonZero = true
          else if (/exit code: 0/i.test(detail)) state.buildExitNonZero = false
          state.buildCmdSeq = 0
        }
      }
      if (state.fixVerifyPending && state.fixVerifyEvidence) state.fixVerifyPending = false
      if (state.gatesPending && state.gateTriage && state.gateLedgerPassed && state.gateQuotesPassed) state.gatesPending = false
      if (event.type === 'turn/end') {
        if (state.reviewActive && !state.teamUsageCollected) state.teamUsagePending = true
        if (state.edited && !state.fixVerifyEvidence) state.fixVerifyPending = true
        if (state.reviewActive && !(state.gateTriage && state.gateLedgerPassed && state.gateQuotesPassed)) state.gatesPending = true
      }
    } catch (error) {
      warnOnce('review budget tracking', error)
    }
  })
  ctx.tools.guard(exec => {
    let state = null
    let toolName = null
    try {
      if (!exec) return undefined
      const session = exec.agent && exec.agent.session
      state = session && states.get(session)
      toolName = exec && exec.name ? exec.name : null
      // v7.52 (G4): block repeat skill loads used to page through SKILL.md.
      if (state && toolName === 'skill') {
        let a = exec.arguments
        if (typeof a === 'string') { try { a = JSON.parse(a) } catch { a = {} } }
        const sName = a && typeof a.name === 'string' ? a.name : ''
        if (CODING_SKILL_NAMES.has(sName)) {
          const prevCount = state.loadedSkills[sName] || 0
          const thisTurn = (state.loadedThisTurn && state.loadedThisTurn[sName]) || 0
          const allowedReload = sName === 'code-review' && state.pruneReloadAllowance && !state.pruneReloadUsed && prevCount < 2
          if (!allowedReload && (prevCount >= 1 && (sName === 'code-review' || thisTurn >= 1))) {
            return 'coding skill "' + sName + '" is already loaded' + (sName === 'code-review' ? ' (one reload after a prune is allowed; it was already used or not needed)' : ' in this turn') + '. Do NOT call the skill tool again to read slices of SKILL.md — use read with offset/limit on coding-token/skills/' + sName + '/SKILL.md and read references/*.md directly.'
          }
        }
      }
      // v7.52 (G2): pre-edit snapshot gate on concrete file/shell mutations.
      if (state && !state.snapshotReady) {
        const args = exec.arguments && typeof exec.arguments === 'object' ? exec.arguments : {}
        if (isNonScratchSourceEdit({ name: toolName, args })) {
          return 'Pre-edit snapshot required (v7.52): no rollback snapshot has been taken since the last source edit. Run the project snapshot script first (for motor_control: motor_control\\backup.cmd snapshot pre-<change>) or Copy-Item the target files into a backups\\ folder, then retry this edit. An after-edit copy is not a pre-change snapshot.'
        }
      }
      if (!state || !(state.reviewActive || state.implementActive)) return undefined
      const budget = state.reviewActive ? SINGLE_REVIEW_BUDGET : IMPLEMENT_BUDGET
      const label = state.reviewActive ? 'single-review' : 'implement'
      const missing = missingObligations(state)
      // v7.35/v7.38: per-turn budget. Review turns use SINGLE_REVIEW_BUDGET,
      // implement turns use IMPLEMENT_BUDGET; at the gate the model must wrap up
      // (exploration and, while obligations are missing, spawn/wait are blocked).
      // v7.50: implement turns count uncached tokens only (input+output+cacheWrite).
      // cacheRead grows with the context on every step (~190k/step at 170k context),
      // so counting it made the 1.5M implement budget STOP after ~8 steps following a review.
      const turnBudgetTokens = state.reviewActive ? state.turnTokens : state.turnUncachedTokens
      const turnGate = reviewBudgetGate({ lead: { calls: state.steps }, team: { totalTokens: turnBudgetTokens } }, budget)
      if (turnGate.decision === 'STOP') {
        if (state.wrapAtStep === null) state.wrapAtStep = state.steps
        const allowance = budget.wrapUpSteps ?? 0
        if (state.steps > state.wrapAtStep + allowance && toolName !== 'interrupt_agent') {
          return `Coding ${label} budget STOP (v7.38): ${turnGate.reasons.join('; ')}; wrap-up allowance exhausted after ${allowance} extra steps. No more tool calls — write the final report now` + (missing.length ? ` and state that these obligations were NOT completed: ${missing.join(', ')}.` : '.')
        }
        // v7.54 (G2): within the wrap-up window allow a few reads of small SKILL
        // reference docs (ledger.md / report.md) so the model can write the exact
        // schema and result card format instead of guessing. Hard wrap-up exhaustion above still blocks everything.
        if (toolName === 'read') {
          const rp = exec.arguments && (exec.arguments.file_path || exec.arguments.path)
          if (isSkillReferencePath(rp) && (state.refReadsAfterGate || 0) < 4) {
            state.refReadsAfterGate = (state.refReadsAfterGate || 0) + 1
            return undefined
          }
        }
        const blocked = REVIEW_EXPLORATION_TOOLS.has(toolName) || (missing.length > 0 && REVIEW_STOP_TOOLS.has(toolName))
        if (blocked) {
          return `Coding ${label} budget STOP (v7.38): ${turnGate.reasons.join('; ')}. Stop exploring` + (missing.length ? ` and do not spawn/wait while obligations are missing (${missing.join(', ')})` : '') + `; use your ${allowance} wrap-up steps for the ledger/quote gates, team-usage and the final report.`
        }
      }
      if (!state.reviewActive) return undefined
      if (!REVIEW_STOP_TOOLS.has(toolName)) return undefined
      const current = teamTotal(session)
      if (state.baselineTeamTokens === null && current !== null) state.baselineTeamTokens = current
      const spent = current !== null && state.baselineTeamTokens !== null ? Math.max(0, current - state.baselineTeamTokens) : null
      const gate = reviewBudgetGate({ lead: { calls: state.steps }, team: { totalTokens: spent } })
      if (gate.decision === 'CONTINUE') return undefined
      return `Coding review budget STOP (v7.31): ${gate.reasons.join('; ')}. Do not spawn another agent or call wait_agent; use interrupt_agent for running children if needed, keep only CONFIRMED results, and report uncovered work.`
    } catch (error) {
      warnOnce('review budget guard', error)
      return state?.reviewActive && (toolName === null || REVIEW_STOP_TOOLS.has(toolName))
        ? 'Coding review budget STOP: token accounting failed; do not spawn agents or wait for agents. Continue only with bounded wrap-up and report that usage could not be verified.'
        : undefined
    }
  })
  // v7.52 (G3): hard closeout gate. When source edits lack a diff review or a
  // post-edit team-usage collection, steer the agent back for at most 2 steps
  // before letting the turn close (prevents infinite loops on provider errors).
  if (typeof ctx.on === 'function') {
    ctx.on('agent/turn-stopping', ({ agent } = {}) => {
      try {
        const session = agent && agent.session
        const state = session && states.get(session)
        if (!state || state.stopSteers >= 2) return
        if (!agent || typeof agent.steer !== 'function') return
        // Never fight a budget gate that is already wrapping up or stopping tools:
        // the budget STOP message tells the model to write the final report now.
        if (state.wrapAtStep !== null) return
        const turnBudget = state.reviewActive ? SINGLE_REVIEW_BUDGET : IMPLEMENT_BUDGET
        const budgetTokens = state.reviewActive ? state.turnTokens : state.turnUncachedTokens
        if ((state.reviewActive || state.implementActive) && reviewBudgetGate({ lead: { calls: state.steps }, team: { totalTokens: budgetTokens } }, turnBudget).decision === 'STOP') return
        // v7.55: an unfinished review that ended with a progress/work-state message
        // instead of a report. Pull it back so the turn does not close on prose.
        if (state.reviewActive && !reportDelivered(state) && hasOpenTodos(state)) {
          state.stopSteers += 1
          const uuid0 = (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') ? globalThis.crypto.randomUUID() : (String(Date.now()) + '-r' + state.stopSteers)
          agent.steer({ id: uuid0, role: 'user', content: [{ type: 'text', text: 'The review is not finished (v7.55): your last message was a progress update plus a work-state block with ' + state.openTodos + ' open todo(s), and no result card or final report was produced. Do not end the turn with progress text alone - continue with the tool calls that read the remaining requested files, then write the result card and the final report.' }], source: { kind: 'coding-focus', form: 'notice', summary: 'Review not finished: continue reading files, then deliver the report' } })
          return
        }
        if (!state.edited) return
        const needFix = state.fixVerifyPending || !state.fixVerifyEvidence
        const needUsage = !state.teamUsageAfterEdit
        if (!needFix && !needUsage) return
        state.stopSteers += 1
        state.fixVerifyPending = true
        const items = []
        if (needFix) items.push('a diff review of the changed hunks (git diff or backup/hash compare via Compare-Object; load code-review fix-verify path if needed)')
        if (needUsage) items.push('a fresh team-usage run AFTER the last edit')
        const msg = 'Turn closeout blocked by Coding verification gate (v7.52): source files were edited or deleted this turn, but the following are still missing: ' + items.join(' and ') + '. Do both now, then report the changed files, actual verification output and the latest team-tokens line.'
        const uuid = (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') ? globalThis.crypto.randomUUID() : (String(Date.now()) + '-' + state.stopSteers)
        agent.steer({ id: uuid, role: 'user', content: [{ type: 'text', text: msg }], source: { kind: 'coding-focus', form: 'notice', summary: 'Post-edit diff review and team-usage required before closeout' } })
      } catch (error) { warnOnce('turn-stopping fix-verify gate', error) }
    })
  }
  ctx.systemPrompt.context({
    name: 'coding:review-prune-notice',
    order: 124,
    text: (context) => {
      try {
        const session = context && context.agent && context.agent.session
        const state = session && states.get(session)
        return state && state.reviewActive && state.pruneNotice ? PRUNE_RELOAD_NOTICE : ''
      } catch (error) {
        warnOnce('review prune context', error)
        return ''
      }
    },
  })
  // v7.49: after a huge step output (mostly reasoning), nudge on the next request. Text is fixed
  // (no live counts) so repeated large steps do not keep re-sending a changing snapshot.
  ctx.systemPrompt.context({
    name: 'coding:output-bloat-notice',
    order: 131,
    text: (context) => {
      try {
        const session = context && context.agent && context.agent.session
        const state = session && states.get(session)
        if (!state || !state.reviewActive) return ''
        if ((state.lastOutputTokens || 0) < OUTPUT_BLOAT_TOKENS) return ''
        return 'Your previous step emitted a very large output (mostly reasoning); it is re-billed as uncached input this step. Do not re-derive: use the ledger and write the final report directly; keep this step\'s reasoning short.'
      } catch (error) {
        warnOnce('output bloat context', error)
        return ''
      }
    },
  })
  ctx.systemPrompt.context({
    name: 'coding:single-review-budget',
    order: 125,
    text: (context) => {
      try {
        const session = context && context.agent && context.agent.session
        const state = session && states.get(session)
        if (!state || !state.reviewActive) return ''
        const gate = reviewBudgetGate({ lead: { calls: state.steps }, team: { totalTokens: state.turnTokens } }, SINGLE_REVIEW_BUDGET)
        if (gate.decision === 'CONTINUE') {
          const tokenWarn = state.turnTokens >= SINGLE_REVIEW_BUDGET.teamTokens * SINGLE_REVIEW_TOKEN_WARN_RATIO
          const stepWarn = state.steps >= SINGLE_REVIEW_WARN_STEPS
          if (!tokenWarn && !stepWarn) return ''
          const parts = []
          if (tokenWarn) parts.push(`Single-review token budget warning (v7.49): team tokens are at ≥${Math.round(SINGLE_REVIEW_TOKEN_WARN_RATIO * 100)}% of the ${SINGLE_REVIEW_BUDGET.teamTokens} limit. Stop exploring now; reserve your remaining steps for ledger/check-ledger/verify-quotes/team-usage and the final report.`)
          if (stepWarn) parts.push(`Single-review budget warning (v7.45): you are near the ${SINGLE_REVIEW_BUDGET.leadSteps}-step limit. Stop exploring now; reserve your remaining steps for ledger/check-ledger/verify-quotes/team-usage and the final report.`)
          return parts.join(' ')
        }
        const allowance = SINGLE_REVIEW_BUDGET.wrapUpSteps ?? 0
        const used = Math.max(0, state.steps - (state.wrapAtStep === null ? state.steps : state.wrapAtStep))
        const labels = budgetLimitLabels(gate, SINGLE_REVIEW_BUDGET)
        if (used > allowance) return `Single-review budget STOP (v7.44): ${labels}; wrap-up allowance (${allowance}) exhausted. Do not call any more tools except interrupt_agent — write the final report now and report what is uncovered.`
        return `Single-review budget reached (v7.44): ${labels}. Stop exploring; use your ${allowance} wrap-up steps for ledger/check-ledger/verify-quotes/team-usage and the final report.`
      } catch (error) {
        warnOnce('single review budget context', error)
        return ''
      }
    },
  })
  // v7.36: host-level closeout obligations (shown on the next request after turn/end).
  ctx.systemPrompt.context({
    name: 'coding:team-usage-required', order: 126,
    text: (context) => {
      try {
        const session = context && context.agent && context.agent.session
        const state = session && states.get(session)
        if (!state || !state.teamUsagePending) return ''
        return 'A review turn ended without the required final team-usage collection. Run `node coding-token/team-usage.js --workspace . --recent 360` (or `--session <id>`) now and report its team-tokens line before any new exploration.'
      } catch (error) { warnOnce('team usage required context', error); return '' }
    },
  })
  ctx.systemPrompt.context({
    name: 'coding:fix-verify-required', order: 127,
    text: (context) => {
      try {
        const session = context && context.agent && context.agent.session
        const state = session && states.get(session)
        if (!state || !state.fixVerifyPending) return ''
        return 'An edit was made without a fix-verify review. Load/use the code-review fix-verify / diff review path on the changed hunks (not a full-tree re-read) and re-collect team-usage; a build pass alone is not a review.'
      } catch (error) { warnOnce('fix verify required context', error); return '' }
    },
  })
  ctx.systemPrompt.context({
    name: 'coding:review-gates-required', order: 128,
    text: (context) => {
      try {
        const session = context && context.agent && context.agent.session
        const state = session && states.get(session)
        if (!state || !state.gatesPending) return ''
        const missing = []
        if (!state.gateTriage) missing.push('triage.mjs')
        if (!state.gateLedgerPassed) missing.push('check-ledger.mjs (must print ledger: OK)')
        if (!state.gateQuotesPassed) missing.push('verify-quotes.mjs (must print 0 fail)')
        return 'A review turn ended without the required mechanical gates (check-ledger/verify-quotes must run on a ledger file written or produced by THIS review via triage --ledger, never an older pre-existing *ledger*.json; --help does not count): ' + missing.join(', ') + '. Run those commands, include their actual passing output (ledger: OK / summary: N pass, 0 fail), and do not claim the review is complete until they pass.'
      } catch (error) { warnOnce('review gates required context', error); return '' }
    },
  })
  ctx.systemPrompt.context({
    name: 'coding:team-tokens-line-required', order: 129,
    text: (context) => {
      try {
        const session = context && context.agent && context.agent.session
        const state = session && states.get(session)
        if (!state || !state.teamTokensReportPending) return ''
        return 'team-usage was collected, but the report has not included its team tokens line. Include the exact `team tokens: total <T> = lead <L> + subagents <S>; ...` line from the latest team-usage output before finishing.'
      } catch (error) { warnOnce('team tokens line required context', error); return '' }
    },
  })

  ctx.systemPrompt.context({
    name: 'coding:implement-budget', order: 130,
    text: (context) => {
      try {
        const session = context && context.agent && context.agent.session
        const state = session && states.get(session)
        if (!state || !state.implementActive || state.reviewActive) return ''
        const gate = reviewBudgetGate({ lead: { calls: state.steps }, team: { totalTokens: state.turnUncachedTokens } }, IMPLEMENT_BUDGET)
        if (gate.decision === 'CONTINUE') {
          if (state.turnUncachedTokens >= IMPLEMENT_BUDGET.teamTokens * SINGLE_REVIEW_TOKEN_WARN_RATIO) return `Implement budget warning (v7.50): uncached team tokens are at ≥75% of the ${IMPLEMENT_BUDGET.teamTokens} limit. Stop exploring; reserve your remaining steps for verification, the diff review and the final report.`
          return ''
        }
        const allowance = IMPLEMENT_BUDGET.wrapUpSteps ?? 0
        const used = Math.max(0, state.steps - (state.wrapAtStep === null ? state.steps : state.wrapAtStep))
        const labels = budgetLimitLabels(gate, IMPLEMENT_BUDGET)
        if (used > allowance) return `Implement budget STOP (v7.44): ${labels}; wrap-up allowance (${allowance}) exhausted. Do not call any more tools except interrupt_agent — write the final report now and report what is unverified.`
        return `Implement budget reached (v7.44): ${labels}. Stop exploring; use your ${allowance} wrap-up steps for verification, the diff review and the final report.`
      } catch (error) { warnOnce('implement budget context', error); return '' }
    },
  })

  // v7.51: the SKILL's must-emit rule was ignored in session-e3896d91. A fixed
  // host-side reminder fires two assistant steps after a coding skill load when
  // no valid work-state marker (visible text or reasoning) has been parsed.
  ctx.systemPrompt.context({
    name: 'coding:work-state-missing',
    order: 132,
    text: (context) => {
      try {
        const session = context && context.agent && context.agent.session
        const state = session && states.get(session)
        if (!state || state.workStateTurnUpdated) return ''
        if (state.turnSkillLoaded && (state.reviewActive || state.implementActive)) {
          if (state.steps - state.skillStep < 2) return ''
          return 'No fenced work-state JSON block has been emitted since the coding skill was loaded. Emit one now in your assistant message: ```work-state``` followed by JSON with keys goal, phase, constraints, facts ([{"text":"...","file":"..."}]) and todos ([{"text":"...","done":false}]) per references/work-state.md. Keep it updated at phase changes and before the final report. Emit it in the SAME assistant message that also calls the tools - a work-state block alone ends the turn, so never end the turn with a work-state block or progress text while the review is unfinished.'
        }
        if (!state.codingSessionActive || state.steps < 2) return ''
        return 'Work-state was not updated in this turn. Emit an updated ```work-state``` JSON block in your next assistant message with keys goal (this turn\'s actual goal; replace any stale read-only goal), phase, constraints, facts ([{"text":"...","file":"..."}]) and todos ([{"text":"...","done":false}]). Emit it in the SAME assistant message that also calls the tools - a work-state block alone ends the turn, so never end the turn with a work-state block or progress text while the review is unfinished.'
      } catch (error) { warnOnce('work state missing context', error); return '' }
    },
  })

  // v7.51: the failed hunk in e3896d91 passed a prefix of link.rsp's single line
  // as a whole old line. Remind once on the request after the rejection, then
  // let the next assistant message consume it.
  ctx.systemPrompt.context({
    name: 'coding:patch-hunk-mismatch',
    order: 133,
    text: (context) => {
      try {
        const session = context && context.agent && context.agent.session
        const state = session && states.get(session)
        if (!state || !state.patchMismatchNotice) return ''
        return 'apply_patch was rejected: a hunk -/+ line must equal one whole file line, not a prefix or fragment. Re-read the target now; for a single-line file use edit with a unique substring, or include the whole line in the patch. Do not retry the same hunk.'
      } catch (error) { warnOnce('patch hunk mismatch context', error); return '' }
    },
  })

  // v7.52 (G6): a team-usage snapshot taken before >=2 further assistant steps no
  // longer covers the whole run; prompt a fresh final run instead of reusing it.
  ctx.systemPrompt.context({
    name: 'coding:team-usage-stale',
    order: 134,
    text: (context) => {
      try {
        const session = context && context.agent && context.agent.session
        const state = session && states.get(session)
        return state && state.teamUsageStale
          ? 'Work continued after the last team-usage run, so that team-tokens number no longer covers the full session. Re-run team-usage right before the final report and report only that latest total, labeled with its call count or collection time (do not present an earlier partial snapshot as the final total).'
          : ''
      } catch (error) { warnOnce('team usage stale context', error); return '' }
    },
  })

  // v7.52 (G5): a build that printed Build OK but exited non-zero is NOT a pass.
  ctx.systemPrompt.context({
    name: 'coding:build-exit-check',
    order: 135,
    text: (context) => {
      try {
        const session = context && context.agent && context.agent.session
        const state = session && states.get(session)
        return state && state.buildExitNonZero
          ? 'A build command exited with a non-zero exit code even though it printed Build OK. Do not report the build as passed. Re-run the project build script directly without masking its status through a pipeline (for example .\\build.ps1 -Clean, or check $LASTEXITCODE right after build.cmd), confirm exit code 0, and state the real exit code in your answer.'
          : ''
      } catch (error) { warnOnce('build exit check context', error); return '' }
    },
  })

}

function createWarnOnce(ctx) {
  const seen = new Set()
  return (label, error) => {
    if (seen.has(label)) return
    seen.add(label)
    const detail = error && typeof error === 'object' && 'message' in error ? error.message : String(error)
    const message = `coding-focus: ${label} failed; falling back to host behavior: ${detail}`
    try {
      const logger = ctx?.logger
      if (logger && typeof logger.warn === 'function') logger.warn(message)
      else if (typeof console !== 'undefined' && typeof console.warn === 'function') console.warn(message)
    } catch {}
  }
}

/**
 * Apply the Coding-only mask.
 * @param ctx - preset-scoped Cordis context (has tools + systemPrompt).
 * @param config - optional { maxOutputTokens, progressEverySteps, progressReminder }.
 */
export function apply(ctx, config = {}, deps = {}) {
  // deps.collectTeamUsage is a test seam; production uses team-usage.js.
  const warnOnce = createWarnOnce(ctx)
  installToolPolicy(ctx, warnOnce)
  for (const section of HIDE_SECTIONS) {
    ctx.effect(
      () => ctx.systemPrompt.section({ name: section.name, order: section.order, text: '' }),
      `coding-focus: suppress ${section.name}`,
    )
  }
  // `computer-use:dsh-cua` is registered at per-agent scope (nearer than this
  // preset), so a same-name section here cannot shadow it. Drop it from the
  // assembled prompt for agents of this preset instead.
  // Fail-open: await next() outside the guard so host errors propagate; only
  // this layer's filtering is guarded and falls back to the host assembly.
  ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
    const assembled = await next()
    try {
      const sections = assembled?.sections
      if (!Array.isArray(sections)) throw new TypeError('assembled.sections is not an array')
      return {
        ...assembled,
        sections: sections.filter(section => !HIDE_SECTIONS.some(hidden => hidden.name === section?.name)),
      }
    } catch (error) {
      warnOnce('system-prompt/assemble filter', error)
      return assembled
    }
  })
  // Hard output ceiling: the prompt budget is advisory, so clamp every request
  // from this preset's agents. DSH treats maxTokens as the per-response cap
  // (reasoning included); the loop reports finish kind `max-tokens` when hit.
  // Fail-open: a failure in this layer's cap returns the host callConfig as-is.
  const maxOutputTokens = resolveMaxOutputTokens(config)
  ctx.on('agent/request', async (_context, next) => {
    const callConfig = await next()
    try {
      const current = callConfig?.maxTokens
      const capped = typeof current === 'number' && current > 0
        ? Math.min(current, maxOutputTokens)
        : maxOutputTokens
      return { ...callConfig, maxTokens: capped }
    } catch (error) {
      warnOnce('agent/request cap', error)
      return callConfig
    }
  })
  // Runtime progress reminder: models often ignore the persona's periodic
  // update request and stay silent through many tool steps. Track silent tool
  // steps from durable assistant messages and surface a runtime-context
  // reminder once the streak reaches progressEverySteps; any visible text or a
  // turn boundary clears the streak. Tracking/reminder failures are isolated
  // from the host event loop and never throw from the per-request text hook.
  if (config?.progressReminder !== false) {
    const quietSteps = resolveQuietSteps(config)
    const progress = new WeakMap()
    ctx.on('session/event', (session, event) => {
      try {
        if (event?.type === 'turn/start' || event?.type === 'turn/end') {
          progress.delete(session)
          return
        }
        if (event?.type !== 'assistant/message') return
        const blocks = event.data?.message?.content
        if (!Array.isArray(blocks)) return
        const row = progress.get(session) ?? { silent: 0, spoke: false }
        if (blocks.some(block => block?.type === 'text' && typeof block.text === 'string' && block.text.trim().length > 0)) {
          progress.set(session, { silent: 0, spoke: true })
        } else if (blocks.some(block => block?.type === 'tool-call')) {
          progress.set(session, { ...row, silent: Math.min(quietSteps, row.silent + 1) })
        }
      } catch (error) {
        warnOnce('progress tracking', error)
      }
    })
    ctx.systemPrompt.context({
      name: 'coding:progress-reminder',
      order: 123,
      text: (context) => {
        try {
          const agent = context?.agent
          const row = agent === undefined ? undefined : progress.get(agent.session)
          if (row === undefined || row.silent < quietSteps) return ''
          return (row.spoke ? PROGRESS_AFTER_SPEECH : PROGRESS_START).replace('{n}', String(quietSteps))
        } catch (error) {
          warnOnce('progress reminder context', error)
          return ''
        }
      },
    })
  }
  installReviewBudgetGuard(ctx, deps, warnOnce)
  // Loop-check factual reminder: the preset default comes from config.loopCheck
  // (the v0.3.0 Coding preset sets loopCheck: true). A per-session explicit
  // override from /loop-check on|off or the panel switch wins over that default.
  // Overrides live in loop-check-state.js for the host process only; nothing is
  // written into preset/profile config or the session log.
  {
    const loopCheckDefault = config?.loopCheck === true
    const loopConfig = {
      windowSize: 6,
      cooldownSteps: typeof config?.loopCheckCooldown === 'number' ? config.loopCheckCooldown : 20,
      maxPerSession: typeof config?.loopCheckMaxPerSession === 'number' ? config.loopCheckMaxPerSession : 5,
      minArgRepeat: 4,
      minConsecWindows: 1,
      clearRingOnTurn: true,
    }
    const loopBySession = new WeakMap()
    const getLoop = (session) => {
      let row = loopBySession.get(session)
      if (row === undefined) {
        const mon = createLoopMonitor({ ...loopConfig, enabled: false })
        row = { mon, enabled: loopCheckDefault, frozen: '' }
        loopBySession.set(session, row)
      }
      return row
    }
    ctx.on('session/event', (session, event) => {
      try {
        if (session === null || typeof session !== 'object' || event === null || typeof event !== 'object') return
        const row = getLoop(session)
        const want = isLoopCheckEnabled(session, loopCheckDefault)
        if (want !== row.enabled) {
          row.enabled = want
          row.frozen = ''
          row.mon.onTurnStart(session)
        }
        const type = event.type
        if (type === 'turn/start' || type === 'turn/end') {
          row.frozen = ''
          row.mon.onTurnStart(session)
          return
        }
        if (!row.enabled) return
        if (type !== 'tool/ptc-dispatch' && type !== 'tool/call') return
        row.mon.config.enabled = true
        const it = event.data
        if (!it) return
        const fp = extractToolFingerprint(it.name, it.arguments, it.isError, Array.isArray(it.content) ? it.content.map(b => b?.text || '').join('') : '')
        if (!fp) return
        const out = row.mon.onToolStep(session, fp)
        if (out && !row.frozen) row.frozen = out.text
      } catch (error) {
        warnOnce('loop-check tracking', error)
      }
    })
    ctx.systemPrompt.context({
      name: 'coding:loop-check-fact',
      order: 131,
      text: (context) => {
        try {
          const session = context?.agent?.session
          if (session === null || typeof session !== 'object') return ''
          if (!isLoopCheckEnabled(session, loopCheckDefault)) return ''
          const row = loopBySession.get(session)
          return row?.frozen || ''
        } catch (error) {
          warnOnce('loop-check context', error)
          return ''
        }
      },
    })
  }
}
