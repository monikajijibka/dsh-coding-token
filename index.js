/**
 * Host half of dsh-coding-token.
 *
 * Registers:
 *   - the `codingTokens` session projection (token usage + tool call tally),
 *   - the `/tokens` command (a human-readable summary, no model call).
 *
 * The client half (client.js) renders the session-panel section from the same
 * projection. The projection is registered at the host level, so every
 * session benefits; the `coding` agent preset in cordis.patch.yml is the
 * focused coding Agent itself.
 */
import {
  KEY, STATE_VERSION, emptyState, applyEvent, cacheHitRate, promptTokens, totalTokens, formatSummary,
} from './stats.js'
import { collectTeamUsage, renderTeamReport } from './team-usage.js'
import {
  CODING_PRESET_ID, loadStaticCodingPreset, loopCheckDefaultOfPreset, startCodingPresetPublisher,
} from './preset-runtime.js'
import {
  KEY as WORK_KEY, STATE_VERSION as WORK_STATE_VERSION, emptyWorkState, applyWorkEvent,
  renderWorkState, workStateView,
} from './work-state.js'
import { isLoopCheckEnabled, setLoopCheckEnabled, parseLoopCheckInput, nextLoopCheckEnabled } from './loop-check-state.js'

export const name = 'coding-token'

/** Session projections + systemPrompt are required; commands are optional (a headless profile may omit them). */
export const inject = ['sessionProjections', 'systemPrompt']

const NUMBER_FIELDS = [
  'calls', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens',
  'reasoningTokens', 'usageCalls', 'toolCalls', 'toolErrors', 'prunedResults', 'turns',
]

/** Minimal runtime validator for the persisted projection state (parse() contract). */
function assertState(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('codingTokens state must be an object')
  }
  for (const field of NUMBER_FIELDS) {
    const n = value[field]
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) {
      throw new TypeError(`codingTokens state.${field} must be a non-negative finite number`)
    }
  }
  if (value.tools === null || typeof value.tools !== 'object' || Array.isArray(value.tools)) {
    throw new TypeError('codingTokens state.tools must be an object')
  }
  for (const entry of Object.values(value.tools)) {
    if (entry === null || typeof entry !== 'object'
      || typeof entry.calls !== 'number' || typeof entry.errors !== 'number') {
      throw new TypeError('codingTokens state.tools entries must be { calls, errors }')
    }
  }
  if (value.cacheReported !== undefined && typeof value.cacheReported !== 'boolean') {
    throw new TypeError('codingTokens state.cacheReported must be a boolean when present')
  }
  if (value.ptcCalls !== undefined && (typeof value.ptcCalls !== 'number' || !Number.isFinite(value.ptcCalls) || value.ptcCalls < 0)) {
    throw new TypeError('codingTokens state.ptcCalls must be a non-negative finite number when present')
  }
  if (value.ptcErrors !== undefined && (typeof value.ptcErrors !== 'number' || !Number.isFinite(value.ptcErrors) || value.ptcErrors < 0)) {
    throw new TypeError('codingTokens state.ptcErrors must be a non-negative finite number when present')
  }
  if (value.pendingCalls !== undefined) {
    if (value.pendingCalls === null || typeof value.pendingCalls !== 'object' || Array.isArray(value.pendingCalls)) {
      throw new TypeError('codingTokens state.pendingCalls must be an object when present')
    }
    for (const name of Object.values(value.pendingCalls)) {
      if (typeof name !== 'string') throw new TypeError('codingTokens state.pendingCalls values must be tool names')
    }
  }
  return value
}

const stateSchema = {
  parse(value) { return assertState(value) },
  safeParse(value) {
    try { return { success: true, data: assertState(value) } }
    catch (error) { return { success: false, error } }
  },
}

/** Wire view shape: raw counters plus derived metrics and hints. */
function viewOf(state) {
  const prompt = promptTokens(state)
  const total = totalTokens(state)
  const hit = cacheHitRate(state)
  const tools = Object.keys(state.tools)
    .map(key => ({ name: key, calls: state.tools[key].calls, errors: state.tools[key].errors }))
    .sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name))
    .slice(0, 12)
  const hints = []
  if (state.usageCalls > 0 && hit !== null && hit < 0.5) {
    hints.push('缓存命中率偏低：尽量保持前缀稳定，避免频繁改写早期历史。')
  }
  if (state.toolErrors > 0) {
    hints.push(`有 ${state.toolErrors} 次工具调用失败：检查失败工具的参数与前置条件，避免重复试错。`)
  }
  if (state.toolCalls >= 20 && state.usageCalls > 0 && state.toolCalls / state.usageCalls > 12) {
    hints.push('单次模型响应触发的工具调用偏多：考虑把独立调用合进一个 run_code 程序或交给子 agent。')
  }
  if (state.prunedResults > 0) {
    hints.push(`已裁剪 ${state.prunedResults} 次过大的工具结果，节省了上下文。`)
  }
  return {
    usageCalls: state.usageCalls,
    turns: state.turns,
    inputTokens: state.inputTokens,
    outputTokens: state.outputTokens,
    cacheReadTokens: state.cacheReadTokens,
    cacheWriteTokens: state.cacheWriteTokens,
    reasoningTokens: state.reasoningTokens,
    promptTokens: prompt,
    totalTokens: total,
    cacheHitRate: hit,
    toolCalls: state.toolCalls,
    ptcCalls: state.ptcCalls ?? 0,
    toolErrors: state.toolErrors,
    ptcErrors: state.ptcErrors ?? 0,
    prunedResults: state.prunedResults,
    tools,
    hints,
  }
}

const viewSchema = {
  parse(value) {
    if (value === null || typeof value !== 'object' || typeof value.usageCalls !== 'number') {
      throw new TypeError('codingTokens view must be an object with usageCalls')
    }
    return value
  },
  safeParse(value) {
    try { return { success: true, data: viewSchema.parse(value) } }
    catch (error) { return { success: false, error } }
  },
}

/** One cached view per immutable state reference, so unchanged states do not republish. */
const viewCache = new WeakMap()
function stableView(state) {
  let cached = viewCache.get(state)
  if (cached === undefined) {
    cached = viewOf(state)
    viewCache.set(state, cached)
  }
  return cached
}

/** v7.32: runtime validator for the persisted codingWorkState projection (JSON-safe). */
function assertWorkState(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('codingWorkState state must be an object')
  for (const f of ['active', 'pruned']) if (typeof value[f] !== 'boolean') throw new TypeError(`codingWorkState.${f} must be a boolean`)
  for (const f of ['phase', 'goal']) if (typeof value[f] !== 'string') throw new TypeError(`codingWorkState.${f} must be a string`)
  for (const f of ['constraints', 'facts', 'hypotheses', 'counterexamples', 'todos']) if (!Array.isArray(value[f])) throw new TypeError(`codingWorkState.${f} must be an array`)
  for (const f of ['files', 'fileGen']) if (value[f] === null || typeof value[f] !== 'object' || Array.isArray(value[f])) throw new TypeError(`codingWorkState.${f} must be an object`)
  for (const f of ['reads', 'duplicateReads', 'step', 'lastEvidenceStep', 'updates']) { const n = value[f]; if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) throw new TypeError(`codingWorkState.${f} must be a non-negative finite number`) }
  if (value.handoff !== null && (typeof value.handoff !== 'object' || Array.isArray(value.handoff))) throw new TypeError('codingWorkState.handoff must be an object or null')
  return value
}
const workStateSchema = {
  parse(value) { return assertWorkState(value) },
  safeParse(value) { try { return { success: true, data: assertWorkState(value) } } catch (error) { return { success: false, error } } },
}
const workViewSchema = {
  parse(value) { if (value === null || typeof value !== 'object' || typeof value.active !== 'boolean') throw new TypeError('codingWorkState view must be an object with active'); return value },
  safeParse(value) { try { return { success: true, data: workViewSchema.parse(value) } } catch (error) { return { success: false, error } } },
}
const workViewCache = new WeakMap()
function stableWorkView(state) {
  let cached = workViewCache.get(state)
  if (cached === undefined) { cached = workStateView(state); workViewCache.set(state, cached) }
  return cached
}

/**
 * Plugin body.
 * @param ctx - Cordis context carrying sessionProjections (and usually commands).
 */
export async function apply(ctx) {
  // The /loop-check command is registered at the host level, so it resolves the
  // default from the published Coding preset and only applies it to a session
  // actually bound to that preset. Other presets keep the default-off behaviour.
  let agentPresets
  let codingPresetRuntime
  let staticLoopCheckDefault = false
  try { staticLoopCheckDefault = loopCheckDefaultOfPreset(loadStaticCodingPreset()) } catch {}
  const loopCheckDefaultFor = (agent) => {
    try {
      const session = agent?.session
      let presetId
      // A fresh Agent is composed under a preset before its session log records
      // the selection; the live binding therefore wins when available.
      try { presetId = agentPresets?.composedPreset?.(agent?.ctx) } catch {}
      if (presetId == null && session !== undefined) {
        try { presetId = agentPresets?.presetForSession?.(session) } catch {}
      }
      if (presetId !== CODING_PRESET_ID) return false
      const published = codingPresetRuntime?.lastGood
      return published === undefined ? staticLoopCheckDefault : loopCheckDefaultOfPreset(published)
    } catch { return false }
  }

  const handle = await ctx.sessionProjections.register({
    key: KEY,
    stateSchema,
    stateVersion: STATE_VERSION,
    init: () => emptyState(),
    apply: applyEvent,
    wire: { viewSchema, view: stableView, summary: false },
  })

  // v7.32: compaction-durable working state for long coding tasks.
  const workHandle = await ctx.sessionProjections.register({
    key: WORK_KEY,
    stateSchema: workStateSchema,
    stateVersion: WORK_STATE_VERSION,
    init: () => emptyWorkState(),
    apply: applyWorkEvent,
    wire: { viewSchema: workViewSchema, view: stableWorkView, summary: false },
  })
  // v7.35: systemPrompt is declared in inject (ctx.get at host root returned
  // undefined in the 556c4af9 run, so the context never reached the model).
  // Inject the compact working state into coding sessions only (renderWorkState
  // returns '' unless a coding skill/marker activated it).
  const systemPrompt = ctx.systemPrompt ?? (typeof ctx.get === 'function' ? ctx.get('systemPrompt') : undefined)
  if (systemPrompt && typeof systemPrompt.context === 'function') {
    ctx.effect(() => systemPrompt.context({
      name: 'coding:work-state',
      order: 122,
      text: (context) => {
        try {
          const session = context && context.agent && context.agent.session
          if (session === undefined) return ''
          return renderWorkState(workHandle.stateOf(session))
        } catch { return '' }
      },
    }), 'coding-token: work-state context')
  }

  // Optional command surface: absent in headless profiles, present in Web/CLI.
  // ctx.get() returns undefined for an unmounted optional service; a direct
  // ctx.commands access would throw unless `commands` were a required inject.
  const commands = typeof ctx.get === 'function' ? ctx.get('commands') : undefined
  if (commands !== undefined) {
    ctx.effect(() => commands.register({
      definitionId: 'dsh-coding-token/tokens',
      name: 'tokens',
      description: '显示本会话的 token 用量、缓存命中与工具调用统计；`/tokens team` 额外汇总全部子代理会话（不消耗模型 token）',
      handler: (invocation) => {
        try {
          const session = invocation?.agent?.session
          if (session === undefined) {
            return { kind: 'error', text: '没有可用的会话上下文。' }
          }
          const raw = String(invocation?.rawInput ?? '')
          if (/\bteam\b/i.test(raw)) {
            const sessionId = session.id ?? session.sessionId
            if (!sessionId) return { kind: 'error', text: '无法取得会话 id，/tokens team 需要会话上下文。' }
            const res = collectTeamUsage({ sessionId })
            const m = raw.match(/findings[=:\s]*(\d+)/i)
            return { kind: 'success', text: renderTeamReport(res, m ? Number(m[1]) : undefined) }
          }
          return { kind: 'success', text: formatSummary(handle.stateOf(session)) }
        } catch (error) {
          return { kind: 'error', text: '读取 token 统计失败：' + (error instanceof Error ? error.message : String(error)) }
        }
      },
    }), 'coding-token: /tokens command')

    // /loop-check [on|off|toggle|status]: per-session switch for the loop-check factual reminder.
    ctx.effect(() => commands.register({
      definitionId: 'dsh-coding-token/loop-check',
      name: 'loop-check',
      description: '查看或切换本会话的循环提醒（loop-check）：/loop-check status|on|off|toggle；默认跟随 Coding 预设（v0.3.0 起开启）',
      handler: (invocation) => {
        try {
          const session = invocation?.agent?.session
          if (session === undefined) return { kind: 'error', text: '没有可用的会话上下文。' }
          const action = parseLoopCheckInput(invocation?.rawInput ?? '')
          if (action === null) return { kind: 'error', text: '用法：/loop-check [status|on|off|toggle]（不带参数为查看状态）' }
          const current = isLoopCheckEnabled(session, loopCheckDefaultFor(invocation.agent))
          if (action === 'status') {
            return { kind: 'success', text: current ? '循环提醒（loop-check）：已开启' : '循环提醒（loop-check）：已关闭' }
          }
          const next = nextLoopCheckEnabled(action, current)
          setLoopCheckEnabled(session, next)
          return { kind: 'success', text: next ? '循环提醒（loop-check）：已开启' : '循环提醒（loop-check）：已关闭' }
        } catch (error) {
          return { kind: 'error', text: '切换循环提醒失败：' + (error instanceof Error ? error.message : String(error)) }
        }
      },
    }), 'coding-token: /loop-check command')
  }

  // Publish the Coding preset dynamically from the installed official PTC declaration.
  // The child starts only once agentPresets is ready; the first publication runs in the
  // background so apply() never waits for another service or holds the Host boot.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['agentPresets'], (presetCtx) => {
      agentPresets = presetCtx.agentPresets ?? agentPresets
      try {
        const runtime = startCodingPresetPublisher(presetCtx)
        codingPresetRuntime = runtime
        if (typeof presetCtx.effect === 'function') {
          presetCtx.effect(() => () => { void runtime.dispose() }, 'coding-token: stop dynamic Coding preset publisher')
        }
      } catch (error) {
        try { presetCtx.logger?.error?.(`coding-token: dynamic Coding preset publisher failed to start: ${error?.message ?? error}`) } catch {}
      }
    })
  }
}

/** Exported for tests. */
export const internals = { viewOf, assertState, stateSchema, viewSchema, assertWorkState, workStateSchema, workViewSchema, stableWorkView }
