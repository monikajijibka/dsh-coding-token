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
import { toolCallsOf } from './work-state.js'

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

const PROGRESS_AFTER_SPEECH = 'Your last {n} tool steps had no visible assistant text. Before your next tool call, tell the user what you have found and what you will do next in one short chat message in the user\'s language. Honor an explicit request for silence.'
const PROGRESS_START = 'You started this turn with {n} tool steps and no visible text. Before your next tool call, tell the user in one sentence what you are doing and why, in the user\'s language. Honor an explicit request for silence.'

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
const PRUNE_RELOAD_NOTICE = 'A prior skill/reference tool result was pruned. Do NOT reload the code-review skill or its references to recover it; use the compact checklist/ledger you already wrote. If a fact is missing, state it as unverified instead.'

function visibleTextOf(event) {
  const d = event && event.data
  const blocks = (d && d.message && d.message.content) || (d && d.content)
  if (!Array.isArray(blocks)) return ''
  return blocks.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n')
}
function isScratchReviewPath(p) {
  const x = String(p || '')
  return /(^|[\\/])\.review(?:-scratch)?([\\/]|$)/i.test(x) || /(^|[\\/])(ledger|triage|verdicts?|review-notes)[^\\/]*\.json$/i.test(x)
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
  // v7.39: only script tools; an apply_patch body mentioning `git diff` is not evidence.
  if (!isScriptTool(call)) return false
  const text = scriptTextOf(call)
  if (!text) return false
  if (/(?:^|[\s;&|(])git\s+diff\b/i.test(text)) return true
  if (/(?:^|[\s;&|(])diff\s+--no-index\b/i.test(text)) return true
  return invokesScript(text, 'verify-quotes\\.mjs\\b') || invokesScript(text, 'check-ledger\\.mjs\\b')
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

/** v7.31: make the whole-review budget an execution guard, not only prose. */
function installReviewBudgetGuard(ctx, deps, warnOnce) {
  const collect = deps && typeof deps.collectTeamUsage === 'function' ? deps.collectTeamUsage : collectTeamUsageCached
  const states = new WeakMap()
  const stateOf = (session) => {
    let state = states.get(session)
    if (!state) { state = { reviewActive: false, implementActive: false, steps: 0, turnTokens: 0, baselineTeamTokens: null, pruneNotice: false, edited: false, teamUsageCollected: false, teamUsagePending: false, teamTokensReportPending: false, fixVerifyPending: false, fixVerifyEvidence: false, wrapAtStep: null, gateTriage: false, gateLedgerCmd: 0, gateLedgerPassed: false, gateQuotesCmd: 0, gateQuotesPassed: false, gatesPending: false, eventSeq: 0 }; states.set(session, state) }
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
      if (event.type === 'turn/start') {
        state.reviewActive = false; state.implementActive = false; state.steps = 0; state.turnTokens = 0; state.baselineTeamTokens = null; state.pruneNotice = false; state.edited = false; state.teamUsageCollected = false; state.wrapAtStep = null; state.fixVerifyEvidence = false
        if (!state.gatesPending) { state.gateTriage = false; state.gateLedgerCmd = 0; state.gateLedgerPassed = false; state.gateQuotesCmd = 0; state.gateQuotesPassed = false }
        return
      }
      if (event.type === 'assistant/message') {
        state.steps += 1
        const u = (event.data && (event.data.usage || (event.data.message && event.data.message.usage))) || {}
        const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
        state.turnTokens += n(u.inputTokens) + n(u.outputTokens) + n(u.cacheReadTokens) + n(u.cacheWriteTokens)
        if (state.reviewActive && state.wrapAtStep === null && (state.steps >= SINGLE_REVIEW_BUDGET.leadSteps || state.turnTokens >= SINGLE_REVIEW_BUDGET.teamTokens)) state.wrapAtStep = state.steps
        if (state.teamTokensReportPending && /team\s+tokens\b/i.test(visibleTextOf(event))) state.teamTokensReportPending = false
        state.pruneNotice = false
      }
      const skillName = codingSkillOf(event)
      if (skillName) {
        if (skillName === 'code-review') { state.reviewActive = true; if (state.baselineTeamTokens === null) state.baselineTeamTokens = teamTotal(session) }
        else state.implementActive = true
      } else if (event.type === 'compaction/prune' && (state.reviewActive || state.implementActive)) {
        state.pruneNotice = true
      }
      // v7.36/v7.38: track closeout obligations from actual tool calls (pwsh AND
      // run_code script text), remember missing ones at turn/end, and only clear
      // them on real evidence (gate output, diff review) rather than invocation.
      for (const call of toolCallsOf(event)) {
        const text = isScriptTool(call) ? scriptTextOf(call) : ''
        if (text && invokesScript(text, 'team-usage(?:\\.js)?\\b')) {
          state.teamUsageCollected = true
          state.teamUsagePending = false
          state.teamTokensReportPending = true
        }
        if (isSourceEditCall(call)) { state.edited = true; state.fixVerifyPending = true; state.fixVerifyEvidence = false }
        if (isDiffReviewCall(call)) state.fixVerifyEvidence = true
        if (text && invokesScript(text, 'triage\\.mjs\\b')) state.gateTriage = true
        if (text && invokesScript(text, 'check-ledger\\.mjs\\b')) state.gateLedgerCmd = state.eventSeq
        if (text && invokesScript(text, 'verify-quotes\\.mjs\\b')) state.gateQuotesCmd = state.eventSeq
      }
      if (event.type === 'tool/result') {
        const out = resultTextOf(event)
        if (state.gateLedgerCmd && state.eventSeq > state.gateLedgerCmd && /ledger:\s*OK\s*\(findings\s+\d+/.test(out)) state.gateLedgerPassed = true
        if (state.gateQuotesCmd && state.eventSeq > state.gateQuotesCmd) {
          const m = out.match(/summary:\s*(\d+)\s+pass,\s*(\d+)\s+fail/i)
          if (m && Number(m[2]) === 0) state.gateQuotesPassed = true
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
      if (!state || !(state.reviewActive || state.implementActive)) return undefined
      toolName = exec.name
      const budget = state.reviewActive ? SINGLE_REVIEW_BUDGET : IMPLEMENT_BUDGET
      const label = state.reviewActive ? 'single-review' : 'implement'
      const missing = missingObligations(state)
      // v7.35/v7.38: per-turn budget. Review turns use SINGLE_REVIEW_BUDGET,
      // implement turns use IMPLEMENT_BUDGET; at the gate the model must wrap up
      // (exploration and, while obligations are missing, spawn/wait are blocked).
      const turnGate = reviewBudgetGate({ lead: { calls: state.steps }, team: { totalTokens: state.turnTokens } }, budget)
      if (turnGate.decision === 'STOP') {
        if (state.wrapAtStep === null) state.wrapAtStep = state.steps
        const allowance = budget.wrapUpSteps ?? 0
        if (state.steps > state.wrapAtStep + allowance && toolName !== 'interrupt_agent') {
          return `Coding ${label} budget STOP (v7.38): ${turnGate.reasons.join('; ')}; wrap-up allowance exhausted after ${allowance} extra steps. No more tool calls — write the final report now` + (missing.length ? ` and state that these obligations were NOT completed: ${missing.join(', ')}.` : '.')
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
  ctx.systemPrompt.context({
    name: 'coding:single-review-budget',
    order: 125,
    text: (context) => {
      try {
        const session = context && context.agent && context.agent.session
        const state = session && states.get(session)
        if (!state || !state.reviewActive) return ''
        const gate = reviewBudgetGate({ lead: { calls: state.steps }, team: { totalTokens: state.turnTokens } }, SINGLE_REVIEW_BUDGET)
        if (gate.decision === 'CONTINUE') return ''
        const allowance = SINGLE_REVIEW_BUDGET.wrapUpSteps ?? 0
        const used = Math.max(0, state.steps - (state.wrapAtStep === null ? state.steps : state.wrapAtStep))
        if (used > allowance) return `Single-review budget STOP (v7.36): ${gate.reasons.join('; ')}; wrap-up allowance (${allowance}) exhausted. Do not call any more tools except interrupt_agent — write the final report now and report what is uncovered.`
        return `Single-review budget reached (v7.36): ${gate.reasons.join('; ')}. Stop exploring; use your ${allowance} wrap-up steps (${Math.max(0, allowance - used)} left) for ledger/check-ledger/verify-quotes/team-usage and the final report.`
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
        return 'A review turn ended without the required mechanical gates: ' + missing.join(', ') + '. Run those commands, include their actual passing output (ledger: OK / summary: N pass, 0 fail), and do not claim the review is complete until they pass.'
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
        const gate = reviewBudgetGate({ lead: { calls: state.steps }, team: { totalTokens: state.turnTokens } }, IMPLEMENT_BUDGET)
        if (gate.decision === 'CONTINUE') return ''
        const allowance = IMPLEMENT_BUDGET.wrapUpSteps ?? 0
        const used = Math.max(0, state.steps - (state.wrapAtStep === null ? state.steps : state.wrapAtStep))
        if (used > allowance) return `Implement budget STOP (v7.38): ${gate.reasons.join('; ')}; wrap-up allowance (${allowance}) exhausted. Do not call any more tools except interrupt_agent — write the final report now and report what is unverified.`
        return `Implement budget reached (v7.38): ${gate.reasons.join('; ')}. Stop exploring; use your ${allowance} wrap-up steps (${Math.max(0, allowance - used)} left) for verification, the diff review and the final report.`
      } catch (error) { warnOnce('implement budget context', error); return '' }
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
}
