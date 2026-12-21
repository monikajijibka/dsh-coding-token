import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { apply, DENY_TOOLS, ALLOW_TOOLS, HIDDEN_PER_AGENT_TOOLS, LEGACY_DENY_TOOLS, allowedToolsForPlatform, HIDE_SECTIONS, name, inject, DEFAULT_MAX_OUTPUT_TOKENS, DEFAULT_PROGRESS_QUIET_STEPS } from '../focus.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function fakeCtx() {
  const calls = { restrict: [], guard: [], sections: [], effects: [], contexts: [], warnings: [] }
  const ctx = {
    logger: { warn(...args) { calls.warnings.push(args.join(' ')) } },
    tools: {
      restrict(filter) { calls.restrict.push(filter); return () => {} },
      guard(check) { calls.guard.push(check); return () => {} },
    },
    systemPrompt: { section(section) { calls.sections.push(section); return () => {} }, context(spec) { calls.contexts.push(spec); return () => {} } },
    effect(fn) { calls.effects.push(fn()); return () => {} },
    on(event, listener) { calls.on = calls.on ?? []; calls.on.push({ event, listener }); return () => {} },
  }
  return { ctx, calls }
}

test('focus plugin exports name and requires tools + systemPrompt', () => {
  assert.equal(name, 'coding-focus')
  assert.deepEqual(inject, ['tools', 'systemPrompt'])
})

test('positive allow list keeps only coding tools; legacy deny list remains fallback only', () => {
  // The legacy list is retained for hosts that reject the positive allow list.
  assert.equal(DENY_TOOLS, LEGACY_DENY_TOOLS)
  assert.ok(LEGACY_DENY_TOOLS.length >= 60)
  for (const hostTool of ['stm32_ioc_plan', 'stm32_wave', 'stm32_wave_action', 'cg', 'lingshu_cg', 'ui_card', 'timeline_tasks', 'cua_run_code', 'see_now', 'serial_scan', 'context_compact', 'load_workspace_dependencies', 'plugin_audit', 'codebuddy_ask', 'plugin_market', 'session_send_message']) {
    assert.ok(LEGACY_DENY_TOOLS.includes(hostTool), 'legacy fallback should deny ' + hostTool)
  }
  for (const own of ['read', 'write', 'edit', 'apply_patch', 'glob', 'grep', 'pwsh', 'bash', 'job_list', 'list_agents', 'skill', 'subagent', 'subagent_fork', 'ask_user_question', 'web_search', 'web_fetch', 'present', 'read_image', 'send_message', 'wait_agent', 'enter_worktree', 'exit_worktree', 'list_subagent_models', 'interrupt_agent']) {
    assert.ok(ALLOW_TOOLS.includes(own), 'positive list must keep coding tool ' + own)
  }
  // Everything not on the positive list is hidden by default (including the leaks from v7.17).
  for (const hidden of ['cua_run_code', 'stm32_wave', 'stm32_wave_action', 'plugin_market', 'session_send_message', 'timeline_tasks', 'ui_card', 'todo_write', 'read_mcp_resource', 'team_task_list']) {
    assert.ok(!ALLOW_TOOLS.includes(hidden), 'must not allow ' + hidden)
  }
  // v7.40: host session-reading tools are allowed (read-only); writing to another session stays denied.
  for (const hostSessionTool of ['sessions_list', 'sessions_read', 'sessions_search']) {
    assert.ok(ALLOW_TOOLS.includes(hostSessionTool), 'host session tool must be allowed: ' + hostSessionTool)
    assert.ok(!LEGACY_DENY_TOOLS.includes(hostSessionTool), 'host session tool must leave the legacy deny list: ' + hostSessionTool)
  }
  assert.ok(LEGACY_DENY_TOOLS.includes('session_send_message'), 'session_send_message stays denied')
  assert.deepEqual([...HIDDEN_PER_AGENT_TOOLS], ['cua_run_code'])
  assert.equal(ALLOW_TOOLS.length, 29)
  assert.equal(new Set(ALLOW_TOOLS).size, ALLOW_TOOLS.length)
  const win = allowedToolsForPlatform('win32')
  assert.ok(win.includes('pwsh') && !win.includes('bash'))
  const linux = allowedToolsForPlatform('linux')
  assert.ok(linux.includes('bash') && !linux.includes('pwsh'))
})

test('apply restricts tools to the positive allow list, adds the execution guard, and shadows host sections', () => {
  const { ctx, calls } = fakeCtx()
  apply(ctx)
  assert.equal(calls.restrict.length, 1)
  assert.deepEqual(calls.restrict[0].allow, allowedToolsForPlatform())
  assert.equal(calls.restrict[0].deny, undefined)
  assert.equal(calls.guard.length, 2)
  assert.equal(calls.guard[0]({ name: 'run_code' }), undefined)
  assert.equal(calls.guard[0]({ name: 'read' }), undefined)
  assert.match(calls.guard[0]({ name: 'cua_run_code' }), /not available in this preset/)
  assert.match(calls.guard[0]({ name: 'stm32_wave' }), /not available in this preset/)
  assert.match(calls.guard[0]({ name: 'brand_new_host_tool' }), /not available in this preset/)
  assert.equal(calls.sections.length, HIDE_SECTIONS.length)
  const names = calls.sections.map(s => s.name)
  for (const expected of ['computer-use:dsh-cua', 'agent-team-playbook:instructions@100', 'timeline:planning', 'ui:deliverable-file-references', 'app:web-surface', 'context:file-reference', 'harness:source']) {
    assert.ok(names.includes(expected), 'missing shadow ' + expected)
  }
  for (const s of calls.sections) assert.equal(s.text, '')
  // orders mirror the upstream sections
  assert.equal(calls.sections.find(s => s.name === 'computer-use:dsh-cua').order, 3000)
})

test('allowlist rejection falls back to the legacy deny mask while the execution guard still blocks leaks', () => {
  const { ctx, calls } = fakeCtx()
  const restrict = ctx.tools.restrict
  ctx.tools.restrict = filter => {
    if (filter.allow !== undefined) throw new Error('tools.restrict() names unknown inherited tool "enter_worktree"; known inherited tools: read, write')
    return restrict(filter)
  }
  apply(ctx)
  assert.equal(calls.restrict.length, 1)
  assert.equal(calls.restrict[0].allow, undefined)
  assert.deepEqual(calls.restrict[0].deny, [...LEGACY_DENY_TOOLS])
  assert.ok(calls.warnings.some(w => w.includes('focus allowlist failed')))
  assert.equal(calls.guard.length, 2)
  assert.match(calls.guard[0]({ name: 'cua_run_code' }), /not available in this preset/)
})

test('assemble listener removes hidden sections from the returned assembly', async () => {
  const { ctx, calls } = fakeCtx()
  apply(ctx)
  const entry = (calls.on ?? []).find(e => e.event === 'system-prompt/assemble')
  assert.ok(entry, 'assemble listener registered')
  const assembly = { sections: [{ name: 'computer-use:dsh-cua', text: 'x' }, { name: 'tools:sdk', text: 'ok' }], contexts: [], variables: {}, tools: [] }
  const out = await entry.listener(assembly, {}, async () => assembly)
  assert.deepEqual(out.sections.map(s => s.name), ['tools:sdk'])
  assert.equal(assembly.sections.length, 2, 'input assembly must not be mutated')
})

test('fail-open: assemble filter falls back to the host assembly on its own failure, but host next() errors propagate', async () => {
  const { ctx, calls } = fakeCtx()
  apply(ctx)
  const entry = (calls.on ?? []).find(e => e.event === 'system-prompt/assemble')
  const malformed = { sections: null, contexts: [], variables: {}, tools: [] }
  const out = await entry.listener(malformed, {}, async () => malformed)
  assert.equal(out, malformed, 'own filter failure must return the host assembly unchanged')
  assert.equal(calls.warnings.length, 1)
  assert.match(calls.warnings[0], /system-prompt\/assemble filter failed; falling back to host behavior: assembled\.sections is not an array/)
  const hostError = new Error('host assemble failed')
  await assert.rejects(() => entry.listener(malformed, {}, async () => { throw hostError }), error => error === hostError)
  assert.equal(calls.warnings.length, 1, 'host next() errors are not logged as an own fallback')
  // warning is emitted once per label, and the healthy path still filters afterwards
  const healthy = { sections: [{ name: 'computer-use:dsh-cua', text: 'x' }, { name: 'tools:sdk', text: 'ok' }] }
  assert.deepEqual((await entry.listener(healthy, {}, async () => healthy)).sections.map(s => s.name), ['tools:sdk'])
  assert.equal(calls.warnings.length, 1)
})

test('fail-open: agent/request cap falls back to the host callConfig on its own failure, but host next() errors propagate', async () => {
  const { ctx, calls } = fakeCtx()
  apply(ctx)
  const entry = (calls.on ?? []).find(e => e.event === 'agent/request')
  const hostConfig = new Proxy({ provider: 'p', model: 'm' }, {
    get(target, prop, receiver) {
      if (prop === 'maxTokens') throw new Error('cap read failed')
      return Reflect.get(target, prop, receiver)
    },
  })
  const out = await entry.listener({}, async () => hostConfig)
  assert.equal(out, hostConfig, 'failed cap must return the untouched host callConfig')
  assert.equal(calls.warnings.length, 1)
  assert.match(calls.warnings[0], /agent\/request cap failed; falling back to host behavior: cap read failed/)
  const hostError = new Error('host request failed')
  await assert.rejects(() => entry.listener({}, async () => { throw hostError }), error => error === hostError)
  assert.equal(calls.warnings.length, 1)
  const ok = await entry.listener({}, async () => ({ provider: 'p', maxTokens: 999999 }))
  assert.equal(ok.maxTokens, DEFAULT_MAX_OUTPUT_TOKENS)
})

test('manifest exports ./focus and patch mounts the focus row inside the coding preset', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.exports['./focus'], './focus.js')
  assert.equal(pkg.exports['./tool-registry'], './tool-registry.js')
  for (const f of ['focus.js', 'tool-policy.js', 'tool-registry.js', 'host-runtime.js', 'preset-derive.js', 'preset-runtime.js', 'presets']) assert.ok(pkg.files.includes(f), 'files must list ' + f)
  const preset = JSON.parse(readFileSync(join(root, 'presets/coding-static.json'), 'utf8'))
  assert.equal(preset.id, 'coding')
  const focusRow = preset.plugins.find(row => row.id === 'coding-focus')
  assert.equal(focusRow.name, 'dsh-coding-token/focus')
  assert.deepEqual(focusRow.config, { maxOutputTokens: 32768, progressEverySteps: 5 })
  const registryRow = preset.plugins.find(row => row.id === 'tool-registry-ptc')
  assert.equal(registryRow.name, 'dsh-coding-token/tool-registry')
  const persona = preset.plugins.find(row => row.id === 'persona').config.prefix
  assert.match(persona, /Output budget/)
  assert.match(persona, /1-2k output tokens per step/)
  assert.match(persona, /hard-caps each step at 32,768 output tokens/)
  assert.match(persona, /No long chain-of-thought/)
  assert.match(persona, /apply_patch\/diff or path:line/)
  assert.match(persona, /Guard the context window/)
  assert.match(persona, /Prove it works/)
  assert.match(persona, /Laziness protocol/)
  assert.match(persona, /Fix root causes/)
  assert.match(persona, /Verifiable units/)
  assert.match(persona, /progress update/)
  assert.match(persona, /4-6 tool calls/)
  assert.match(persona, /runtime reminders after 5 silent tool steps/)
  assert.match(persona, /Autonomy/)
  assert.match(persona, /full rebuild\/link/)
  // v7.5 speed: delegate only when it pays, cap 2-3, JSON-only output, small work stays in main thread
  assert.match(persona, /Delegate only when it pays/)
  assert.match(persona, />=12 files or >=6 modules/)
  assert.match(persona, /at most 2-3 subagents \(subagent \/ subagent_fork\)/)
  assert.match(persona, /capped to JSON findings only \(no prose\)/)
  assert.match(persona, /smaller work: do it yourself, don't spawn/)
  assert.match(persona, /Don't re-read a subagent's scope/)
  assert.match(persona, /don't poll children repeatedly/)
  assert.match(persona, /subagent_fork/)
  assert.match(persona, /interrupt_agent/)
  assert.ok(!/Subagents are opt-in/.test(persona), 'subagents must not be opt-in only anymore')
  assert.match(persona, /conclusion first/)
  // v7.4 accuracy-focused review: evidence/quote required, no fabrication, real build output,
  // only confirmed numbered, final P0/P1 disproof pass; detailed workflow lives in the code-review skill.
  assert.match(persona, /load the code-review skill and follow its workflow/)
  assert.match(persona, /a verbatim source quote and evidence/)
  assert.match(persona, /cannot quote the source -> do not file it/)
  assert.match(persona, /'No issue' is a valid verdict; never invent defects to fill a table/)
  assert.match(persona, /Compile\/link claims need real compiler\/linker output/)
  assert.match(persona, /Number only confirmed issues/)
  assert.match(persona, /re-open each P0\/P1's cited lines and try to disprove it/)
  // v7.18: routing thresholds live only in the code-review skill; persona must not duplicate stale thresholds
  assert.match(persona, /skill owns routing\/divide-and-verify rules/)
  assert.ok(!/no subagents <=~12 files/.test(persona), 'stale routing threshold must stay out of persona')
  assert.ok(!/fast default: one agent/.test(persona), 'persona must not freeze the old fast-path default')
  assert.match(persona, /Verify only what you report; skip git history\/toolchain/)
  // v7.7: mandatory guard-bypass pass pointer
  assert.match(persona, /end with the guard-bypass pass/)
  assert.ok(!/add priority, strengths, and unverified/.test(persona), 'persona keeps the review line compact enough for the 4500 budget')
  assert.match(persona, /End with a file-to-verdict table covering every requested file/)
  assert.match(persona, /static-vs-needs-runtime-test/)
  assert.ok(!/never re-derive settled points/.test(persona), 'v7.4 removes the phrase that blocked final re-verification')
  // v7 anti-hidden-bug guardrails: negative list + declared exceptions + red->green + three-line handoff
  assert.match(persona, /No silent success/)
  assert.match(persona, /Never trade correctness for green/)
  assert.match(persona, /swallowed errors\/empty catch/)
  assert.match(persona, /deleted\/weakened assertions or skipped tests/)
  assert.match(persona, /stub\/no-op paths/)
  assert.match(persona, /silent fallbacks/)
  assert.match(persona, /sleep\/retry\/timeout masks/)
  assert.match(persona, /what it catches, why it cannot propagate, and the behavior after failure/)
  assert.match(persona, /Red before green/)
  assert.match(persona, /failing on old code, passing on new/)
  assert.match(persona, /must go red when you break the implementation/)
  assert.match(persona, /Hand off in three lines: changed \/ not changed \/ known risks and unverified items/)
  // budget applies to the de-indented persona content the model actually sees;
  // raised 4000->4500 in v7.2 for the review protocol (+~430 chars, ~110 tokens/request)
  const content = persona
  assert.ok(content.length <= 4500, 'persona content should stay within 4500 chars, got ' + content.length)
})


test('agent/request caps maxTokens at the hard ceiling without touching other controls', async () => {
  const { ctx, calls } = fakeCtx()
  apply(ctx)
  const entry = (calls.on ?? []).find(e => e.event === 'agent/request')
  assert.ok(entry, 'agent/request listener registered')
  const base = { provider: 'minimax', model: 'MiniMax-M3.1-Flash', reasoningEffort: 'max', maxTokens: 128000, temperature: 0.2 }
  const out = await entry.listener({ turn: 1, step: 1 }, async () => base)
  assert.equal(out.maxTokens, DEFAULT_MAX_OUTPUT_TOKENS)
  assert.equal(out.provider, 'minimax')
  assert.equal(out.model, 'MiniMax-M3.1-Flash')
  assert.equal(out.reasoningEffort, 'max')
  assert.equal(out.temperature, 0.2)
  assert.equal(base.maxTokens, 128000, 'seed config must not be mutated')
  assert.equal(DEFAULT_MAX_OUTPUT_TOKENS, 32768)

  const low = await entry.listener({}, async () => ({ ...base, maxTokens: 2048 }))
  assert.equal(low.maxTokens, 2048)
  const missing = await entry.listener({}, async () => ({ provider: 'p', model: 'm' }))
  assert.equal(missing.maxTokens, DEFAULT_MAX_OUTPUT_TOKENS)
})

test('maxOutputTokens config overrides the ceiling; invalid values fall back to default', async () => {
  for (const [value, expected] of [[4096, 4096], [undefined, DEFAULT_MAX_OUTPUT_TOKENS], [0, DEFAULT_MAX_OUTPUT_TOKENS], [-1, DEFAULT_MAX_OUTPUT_TOKENS], [1.5, DEFAULT_MAX_OUTPUT_TOKENS], ['100', DEFAULT_MAX_OUTPUT_TOKENS]]) {
    const { ctx, calls } = fakeCtx()
    apply(ctx, value === undefined ? {} : { maxOutputTokens: value })
    const entry = calls.on.find(e => e.event === 'agent/request')
    const out = await entry.listener({}, async () => ({ provider: 'p', model: 'm', maxTokens: 128000 }))
    assert.equal(out.maxTokens, expected, 'config ' + String(value))
  }
})


function progressHarness(config) {
  const { ctx, calls } = fakeCtx()
  apply(ctx, config)
  const context = calls.contexts.find(c => c.name === 'coding:progress-reminder')
  const listeners = (calls.on ?? []).filter(e => e.event === 'session/event').map(e => e.listener)
  const session = {}
  const emit = (type, data) => { for (const l of listeners) l(session, { type, data }) }
  const text = () => context ? context.text({ agent: { session } }) : undefined
  const toolStep = () => emit('assistant/message', { message: { content: [{ type: 'tool-call', name: 'run_code' }] } })
  const textStep = () => emit('assistant/message', { message: { content: [{ type: 'text', text: 'progress: done reading' }] } })
  return { ctx, calls, context, listeners, emit, text, session, toolStep, textStep }
}

test('progress reminder: context exists by default, stays empty before the quiet threshold, then fires', () => {
  const h = progressHarness()
  assert.ok(h.context, 'coding:progress-reminder context registered')
  assert.equal(h.listeners.length, 2)
  assert.equal(h.context.order, 123)
  assert.equal(h.text(), '')
  for (let i = 0; i < DEFAULT_PROGRESS_QUIET_STEPS - 1; i++) h.toolStep()
  assert.equal(h.text(), '')
  h.toolStep()
  const msg = h.text()
  assert.match(msg, /started this turn with 5 tool steps and no visible text/)
  assert.match(msg, /Honor an explicit request for silence/)
})

test('progress reminder uses the after-speech wording once visible text was sent, and resets after speaking', () => {
  const h = progressHarness()
  h.textStep()
  assert.equal(h.text(), '')
  for (let i = 0; i < DEFAULT_PROGRESS_QUIET_STEPS; i++) h.toolStep()
  assert.match(h.text(), /last 5 tool steps had no visible assistant text/)
  h.textStep()
  assert.equal(h.text(), '')
  for (let i = 0; i < DEFAULT_PROGRESS_QUIET_STEPS - 1; i++) h.toolStep()
  assert.equal(h.text(), '')
})

test('progress reminder resets on turn boundaries and ignores empty text / reasoning-only messages', () => {
  const h = progressHarness()
  for (let i = 0; i < 4; i++) h.toolStep()
  h.emit('turn/end', { turn: 1 })
  h.emit('turn/start', { turn: 2 })
  for (let i = 0; i < 4; i++) h.toolStep()
  assert.equal(h.text(), '')
  h.emit('assistant/message', { message: { content: [{ type: 'reasoning', text: 'thinking' }] } })
  assert.equal(h.text(), '')
})

test('progress reminder thresholds are configurable and can be disabled', () => {
  let h = progressHarness({ progressEverySteps: 2 })
  h.toolStep(); assert.equal(h.text(), '')
  h.toolStep(); assert.match(h.text(), /started this turn with 2 tool steps/)
  h = progressHarness({ progressReminder: false })
  assert.equal(h.context, undefined)
  assert.equal(h.listeners.length, 1)
  h = progressHarness({ progressEverySteps: 0 })
  for (let i = 0; i < DEFAULT_PROGRESS_QUIET_STEPS; i++) h.toolStep()
  assert.match(h.text(), /started this turn with 5 tool steps/)
})

test('fail-open: progress tracking and reminder text never throw; the next valid events still work', () => {
  const h = progressHarness()
  const badEvent = { type: 'assistant/message', get data() { throw new Error('event data failed') } }
  assert.doesNotThrow(() => h.listeners[0](h.session, badEvent))
  assert.ok(h.calls.warnings.some(w => w.includes('progress tracking failed; falling back to host behavior: event data failed')))
  const badContext = new Proxy({}, { get() { throw new Error('context read failed') } })
  assert.equal(h.context.text(badContext), '', 'per-request reminder text must return empty string on its own failure')
  assert.ok(h.calls.warnings.some(w => w.includes('progress reminder context failed; falling back to host behavior: context read failed')))
  // Host behavior stays healthy after the isolated failures.
  for (let i = 0; i < DEFAULT_PROGRESS_QUIET_STEPS; i++) h.toolStep()
  assert.match(h.text(), /started this turn with 5 tool steps and no visible text/)
})

test('persona numbers stay in sync with focus.js defaults AND static preset config (config-drift guard)', () => {
  const preset = JSON.parse(readFileSync(join(root, 'presets/coding-static.json'), 'utf8'))
  const persona = preset.plugins.find(row => row.id === 'persona').config.prefix
  const focusRow = preset.plugins.find(row => row.id === 'coding-focus')
  const cap = persona.match(/hard-caps each step at ([\d,]+) output tokens/)
  assert.ok(cap, 'persona must state the hard output cap')
  const personaCap = Number(cap[1].replace(/,/g, ''))
  const steps = persona.match(/runtime reminders after (\d+) silent tool steps/)
  assert.ok(steps, 'persona must state the reminder threshold')
  const personaSteps = Number(steps[1])
  // three-way: persona == focus.js default == static fallback config
  assert.equal(personaCap, DEFAULT_MAX_OUTPUT_TOKENS, 'persona cap must match DEFAULT_MAX_OUTPUT_TOKENS')
  assert.equal(focusRow.config.maxOutputTokens, DEFAULT_MAX_OUTPUT_TOKENS, 'static preset config cap must match DEFAULT_MAX_OUTPUT_TOKENS')
  assert.equal(personaSteps, DEFAULT_PROGRESS_QUIET_STEPS, 'persona steps must match DEFAULT_PROGRESS_QUIET_STEPS')
  assert.equal(focusRow.config.progressEverySteps, DEFAULT_PROGRESS_QUIET_STEPS, 'static preset config steps must match DEFAULT_PROGRESS_QUIET_STEPS')
})

function budgetHarness(collector) {
  const { ctx, calls } = fakeCtx()
  apply(ctx, { progressReminder: false }, { collectTeamUsage: collector })
  const session = { id: 'budget-session' }
  const listeners = (calls.on ?? []).filter(e => e.event === 'session/event').map(e => e.listener)
  const emit = (type, data = {}) => { for (const l of listeners) l(session, { type, data }) }
  const assistant = () => emit('assistant/message', { message: { content: [{ type: 'tool-call', name: 'run_code' }] } })
  const loadReview = () => emit('tool/ptc-dispatch', { name: 'skill', arguments: { name: 'code-review' } })
  const guard = (name) => calls.guard[1]({ name, agent: { session } })
  const rawGuard = (exec) => calls.guard[1](exec)
  const context = (calls.contexts ?? []).find(c => c.name === 'coding:review-prune-notice')
  const text = () => context ? context.text({ agent: { session } }) : ''
  return { calls, session, listeners, emit, assistant, loadReview, guard, rawGuard, context, text }
}

test('v7.36 budget guard: 25-step gate starts wrap-up; +3 extra steps then everything except interrupt is blocked', () => {
  const usage = { team: { totalTokens: 1000 } }
  const h = budgetHarness(() => usage)
  h.emit('turn/start', { turn: 1 })
  for (let i = 0; i < 30; i++) h.assistant()
  assert.equal(h.guard('subagent'), undefined, 'not a review turn: no step stop')
  h.emit('turn/start', { turn: 1 })
  h.loadReview()
  for (let i = 0; i < 25; i++) h.assistant()
  assert.match(h.guard('read'), /single-review budget STOP/, 'exploration blocked at 25')
  for (let i = 0; i < 3; i++) h.assistant()
  assert.equal(h.guard('write'), undefined, 'the 3 wrap-up steps stay usable')
  h.assistant()
  for (const name of ['subagent', 'subagent_fork', 'wait_agent', 'read', 'write', 'pwsh']) assert.match(h.guard(name), /wrap-up allowance exhausted/, name + ' blocked after allowance')
  assert.equal(h.guard('interrupt_agent'), undefined, 'interrupt_agent stays callable')
})

test('v7.31 budget guard: 3M team-token spend blocks while token accounting is unavailable still blocks by steps', () => {
  const usage = { team: { totalTokens: 1000 } }
  const h = budgetHarness(() => usage)
  h.emit('turn/start', { turn: 2 })
  h.loadReview()
  h.assistant()
  usage.team.totalTokens = 1000 + 2999999
  assert.equal(h.guard('subagent'), undefined, 'just under 3M review spend is allowed')
  usage.team.totalTokens = 1000 + 3000000
  assert.match(h.guard('subagent'), /review budget STOP.*team tokens 3000000 >= 3000000/)
  const noUsage = budgetHarness(() => ({}))
  noUsage.emit('turn/start', { turn: 1 })
  noUsage.loadReview()
  for (let i = 0; i < 30; i++) noUsage.assistant()
  assert.match(noUsage.guard('subagent'), /single-review budget STOP.*lead steps 30 >= 25/)
})

test('v7.31 prune notice: one context injection after prune, cleared by the next assistant message', () => {
  const usage = { team: { totalTokens: 1000 } }
  const h = budgetHarness(() => usage)
  h.emit('turn/start', { turn: 1 })
  h.emit('compaction/prune', { shadowedTokenCount: 12487 })
  assert.equal(h.text(), '', 'no notice before a review is loaded')
  h.loadReview()
  assert.equal(h.text(), '')
  h.emit('compaction/prune', { shadowedTokenCount: 12487 })
  assert.match(h.text(), /Do NOT reload the code-review skill or its references/)
  assert.match(h.text(), /compact checklist\/ledger you already wrote/)
  h.assistant()
  assert.equal(h.text(), '', 'the notice is consumed by the next request')
})

test('v7.35 single-review budget: 25 steps/2M blocks read/grep/glob, shows context, keeps write/pwsh/interrupt', () => {
  const usage = { team: { totalTokens: 1000 } }
  const h = budgetHarness(() => usage)
  h.emit('turn/start', { turn: 1 })
  h.loadReview()
  const singleCtx = (h.calls.contexts ?? []).find(c => c.name === 'coding:single-review-budget')
  assert.ok(singleCtx, 'single-review budget context registered')
  for (let i = 0; i < 24; i++) h.assistant()
  assert.equal(h.guard('read'), undefined, '24 steps is still allowed')
  assert.equal(singleCtx.text({ agent: { session: h.session } }), '')
  h.assistant()
  assert.match(h.guard('read'), /single-review budget STOP.*lead steps 25 >= 25/)
  assert.match(h.guard('grep'), /single-review budget STOP/)
  assert.match(h.guard('glob'), /single-review budget STOP/)
  assert.equal(h.guard('write'), undefined, 'writing the report stays allowed')
  assert.equal(h.guard('pwsh'), undefined, 'final ledger/quote gates stay allowed')
  assert.equal(h.guard('interrupt_agent'), undefined, 'interrupt stays allowed')
  assert.match(singleCtx.text({ agent: { session: h.session } }), /Single-review budget reached.*lead steps 25 >= 25/)
})

test('v7.35 single-review budget: 2M lead tokens also triggers the wrap-up context and blocks exploration', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  h.emit('turn/start', { turn: 1 })
  h.loadReview()
  h.emit('assistant/message', { message: { content: [{ type: 'tool-call', name: 'run_code' }], usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 2000000, cacheWriteTokens: 0 } } })
  assert.match(h.guard('read'), /single-review budget STOP.*team tokens 2000000 >= 2000000/)
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:single-review-budget')
  assert.match(c.text({ agent: { session: h.session } }), /2M|2000000/)
})

test('v7.36 closeout: missing team-usage after a review turn pends a context until team-usage runs', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:team-usage-required')
  assert.ok(c, 'team-usage-required context registered')
  h.emit('turn/start', { turn: 1 }); h.loadReview(); h.assistant()
  assert.equal(c.text({ agent: { session: h.session } }), '')
  h.emit('turn/end', { turn: 1 })
  assert.match(c.text({ agent: { session: h.session } }), /team-usage.*before any new exploration/)
  h.emit('turn/start', { turn: 2 })
  assert.match(c.text({ agent: { session: h.session } }), /team-usage/, 'pending survives the turn boundary')
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'node coding-token/team-usage.js --workspace . --recent 360' } })
  assert.equal(c.text({ agent: { session: h.session } }), '', 'the team-usage call clears the obligation')
})

test('v7.38 closeout: an edit turn pends a fix-verify context until a diff review actually runs', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:fix-verify-required')
  assert.ok(c, 'fix-verify-required context registered')
  h.emit('turn/start', { turn: 1 })
  assert.equal(c.text({ agent: { session: h.session } }), '')
  h.emit('tool/ptc-dispatch', { name: 'edit', arguments: { file_path: 'build/Core/Src/main.c' } })
  h.emit('turn/end', { turn: 1 })
  assert.match(c.text({ agent: { session: h.session } }), /fix-verify.*changed hunks/)
  h.emit('tool/ptc-dispatch', { name: 'skill', arguments: { name: 'code-review' } })
  assert.match(c.text({ agent: { session: h.session } }), /fix-verify/, 'loading code-review alone does not clear the obligation')
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'git diff --stat' } })
  assert.equal(c.text({ agent: { session: h.session } }), '', 'a real diff review clears it')
})

test('v7.38 mechanical gates need passing output, not just invocation', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:review-gates-required')
  const t = () => c.text({ agent: { session: h.session } })
  h.emit('turn/start', { turn: 1 }); h.loadReview(); h.assistant()
  assert.equal(t(), '')
  h.emit('turn/end', { turn: 1 })
  assert.match(t(), /triage\.mjs, check-ledger\.mjs \(must print ledger: OK\), verify-quotes\.mjs \(must print 0 fail\)/)
  h.emit('turn/start', { turn: 2 })
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'node coding-token/skills/code-review/triage.mjs build/Core' } })
  assert.ok(!/triage\.mjs/.test(t()), 'triage needs no result')
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'node coding-token/skills/code-review/check-ledger.mjs .review-scratch/ledger.json' } })
  assert.match(t(), /check-ledger\.mjs/, 'invocation alone does not satisfy the gate')
  h.emit('tool/result', { message: { content: [{ type: 'text', text: 'ledger: FAIL (2 errors)' }] } })
  assert.match(t(), /check-ledger\.mjs/, 'a failing result does not satisfy the gate')
  h.emit('tool/result', { message: { content: [{ type: 'text', text: 'ledger: OK (findings 1, triage 85, guards 8)' }] } })
  assert.ok(!/check-ledger\.mjs/.test(t()))
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'node coding-token/skills/code-review/verify-quotes.mjs .review-scratch/ledger.json' } })
  h.emit('tool/result', { message: { content: [{ type: 'text', text: 'summary: 2 pass, 1 fail, 3 total' }] } })
  assert.match(t(), /verify-quotes\.mjs/, 'a result with failures does not satisfy the gate')
  h.emit('tool/result', { message: { content: [{ type: 'text', text: 'summary: 2 pass, 0 fail, 2 total' }] } })
  assert.equal(t(), '')
})

test('v7.38 fix-verify reminder appears right after an edit; scratch writes and skill loads do not clear it', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:fix-verify-required')
  h.emit('turn/start', { turn: 1 }); h.loadReview()
  h.emit('tool/ptc-dispatch', { name: 'write', arguments: { file_path: '.review-scratch/ledger.json' } })
  assert.equal(c.text({ agent: { session: h.session } }), '', 'scratch ledger write is not a source edit')
  h.emit('tool/ptc-dispatch', { name: 'edit', arguments: { file_path: 'motor_control/Core/Src/main.c' } })
  assert.match(c.text({ agent: { session: h.session } }), /fix-verify/, 'prompt appears immediately after edit, before turn/end')
  h.emit('tool/ptc-dispatch', { name: 'skill', arguments: { name: 'code-review' } })
  assert.match(c.text({ agent: { session: h.session } }), /fix-verify/, 'loading the skill is not evidence')
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'git diff --no-index a b' } })
  assert.equal(c.text({ agent: { session: h.session } }), '')
  h.emit('tool/ptc-dispatch', { name: 'edit', arguments: { file_path: 'motor_control/Core/Src/main.c' } })
  assert.match(c.text({ agent: { session: h.session } }), /fix-verify/, 'a new edit re-arms the obligation')
})

test('v7.37 team-tokens line: a team-usage call pends a report reminder cleared when the report text includes team tokens', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:team-tokens-line-required')
  assert.ok(c, 'team-tokens-line-required context registered')
  h.emit('turn/start', { turn: 1 }); h.loadReview()
  assert.equal(c.text({ agent: { session: h.session } }), '')
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'node coding-token/team-usage.js --workspace . --recent 360' } })
  assert.match(c.text({ agent: { session: h.session } }), /team tokens line/)
  h.emit('assistant/message', { message: { content: [{ type: 'text', text: 'team tokens: total 10 = lead 10 + subagents 0' }] } })
  assert.equal(c.text({ agent: { session: h.session } }), '')
})

test('v7.38 run_code script text is scanned for gates and team-usage', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const tu = (h.calls.contexts ?? []).find(x => x.name === 'coding:team-usage-required')
  const gates = (h.calls.contexts ?? []).find(x => x.name === 'coding:review-gates-required')
  h.emit('turn/start', { turn: 1 }); h.loadReview(); h.assistant()
  h.emit('turn/end', { turn: 1 })
  assert.match(tu.text({ agent: { session: h.session } }), /team-usage/)
  assert.match(gates.text({ agent: { session: h.session } }), /triage\.mjs/)
  h.emit('tool/call', { name: 'run_code', arguments: JSON.stringify({ code: "await tools.pwsh({ command: 'node coding-token/skills/code-review/triage.mjs build/Core' })", description: 'triage' }) })
  assert.ok(!/triage\.mjs/.test(gates.text({ agent: { session: h.session } })), 'triage inside run_code is recognised')
  h.emit('tool/call', { name: 'run_code', arguments: JSON.stringify({ code: "await tools.pwsh({ command: 'node coding-token/team-usage.js --workspace .' })", description: 'usage' }) })
  assert.equal(tu.text({ agent: { session: h.session } }), '', 'team-usage inside run_code clears the obligation')
})

test('v7.38 implement turns have their own budget gate (15 steps / 1.5M) with a 3-step wrap-up', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  h.emit('turn/start', { turn: 1 })
  h.emit('tool/ptc-dispatch', { name: 'skill', arguments: { name: 'code-implement' } })
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:implement-budget')
  assert.ok(c, 'implement-budget context registered')
  for (let i = 0; i < 14; i++) h.assistant()
  assert.equal(h.guard('read'), undefined, '14 steps is still allowed')
  assert.equal(c.text({ agent: { session: h.session } }), '')
  h.assistant()
  assert.match(h.guard('read'), /implement budget STOP.*lead steps 15 >= 15/)
  assert.equal(h.guard('write'), undefined, 'wrap-up steps still allow writing the report')
  for (let i = 0; i < 3; i++) h.assistant()
  h.assistant()
  assert.match(h.guard('pwsh'), /wrap-up allowance exhausted/)
  assert.equal(h.guard('interrupt_agent'), undefined)
  assert.match(c.text({ agent: { session: h.session } }), /Implement budget STOP/)
})

test('v7.38 wrap-up with missing obligations blocks spawn/wait and names them when the allowance is exhausted', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  h.emit('turn/start', { turn: 1 }); h.loadReview()
  for (let i = 0; i < 25; i++) h.assistant()
  const spawnMsg = h.guard('subagent')
  assert.match(spawnMsg, /do not spawn\/wait while obligations are missing/)
  assert.match(spawnMsg, /team-usage/)
  assert.equal(h.guard('pwsh'), undefined, 'obligation tools stay usable')
  for (let i = 0; i < 4; i++) h.assistant()
  const exhausted = h.guard('read')
  assert.match(exhausted, /wrap-up allowance exhausted/)
  assert.match(exhausted, /obligations were NOT completed: team-usage/)
})

test('v7.39 apply_patch body mentioning git diff is not diff-review evidence', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:fix-verify-required')
  h.emit('turn/start', { turn: 1 }); h.loadReview()
  h.emit('tool/ptc-dispatch', { name: 'edit', arguments: { file_path: 'motor_control/Core/Src/main.c' } })
  assert.match(c.text({ agent: { session: h.session } }), /fix-verify/)
  // A patch to a scratch file whose BODY merely mentions the commands must not count.
  h.emit('tool/ptc-dispatch', { name: 'apply_patch', arguments: { input: '*** Begin Patch\n*** Update File: .review-scratch/notes.md\n@@\n- run git diff here\n+ run check-ledger.mjs and verify-quotes.mjs\n*** End Patch' } })
  assert.match(c.text({ agent: { session: h.session } }), /fix-verify/, 'a patch body that only mentions the commands is not evidence')
})

test('v7.39 reading the check-ledger source does not satisfy the ledger gate', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:review-gates-required')
  const t = () => c.text({ agent: { session: h.session } })
  h.emit('turn/start', { turn: 1 }); h.loadReview(); h.assistant()
  h.emit('turn/end', { turn: 1 })
  assert.match(t(), /check-ledger\.mjs/)
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'Get-Content coding-token/skills/code-review/check-ledger.mjs' } })
  h.emit('tool/result', { message: { content: [{ type: 'text', text: 'console.log(`ledger: OK (findings ${r.counts.findings}, triage ${r.counts.triage}, guards ${r.counts.guards})`)' }] } })
  assert.match(t(), /check-ledger\.mjs/, 'source text is not a passing gate result')
})

test('v7.39 mentioning a script name is not executing it', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const gates = (h.calls.contexts ?? []).find(x => x.name === 'coding:review-gates-required')
  const tu = (h.calls.contexts ?? []).find(x => x.name === 'coding:team-usage-required')
  h.emit('turn/start', { turn: 1 }); h.loadReview(); h.assistant()
  h.emit('turn/end', { turn: 1 })
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'Select-String -Path coding-token/skills/code-review/triage.mjs -Pattern route' } })
  assert.match(gates.text({ agent: { session: h.session } }), /triage\.mjs/, 'searching the script is not running it')
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'node coding-token/skills/code-review/triage.mjs build/Core' } })
  assert.ok(!/triage\.mjs/.test(gates.text({ agent: { session: h.session } })), 'a node invocation counts')
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'Get-Content coding-token/team-usage.js' } })
  assert.match(tu.text({ agent: { session: h.session } }), /team-usage/, 'reading team-usage.js is not collecting')
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'npx team-usage.js --workspace .' } })
  assert.equal(tu.text({ agent: { session: h.session } }), '', 'an npx invocation counts')
})

test('v7.31 review budget fails closed when team usage is unknown or collection throws', () => {
  const unknown = budgetHarness(() => ({ team: { totalTokens: null } }))
  unknown.emit('turn/start', { turn: 1 })
  unknown.loadReview()
  unknown.assistant()
  assert.match(unknown.guard('subagent'), /review budget STOP.*team.totalTokens unavailable/)
  const broken = budgetHarness(() => { throw new Error('log unreadable') })
  broken.emit('turn/start', { turn: 1 })
  broken.loadReview()
  broken.assistant()
  assert.match(broken.guard('subagent'), /review budget STOP.*team.totalTokens unavailable/)
  assert.equal(broken.guard('read'), undefined, 'only review stop tools are blocked by accounting failure')
})


test('v7.31 review guard error path retains active review state and fails closed', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  h.emit('turn/start', { turn: 1 })
  h.loadReview()
  h.assistant()
  let reads = 0
  const exec = {
    agent: { session: h.session },
    get name() {
      reads += 1
      if (reads === 1) throw new Error('simulated guard inspection failure')
      return 'subagent'
    },
  }
  assert.match(h.rawGuard(exec), /review budget STOP: token accounting failed/)
  assert.equal(reads, 1, 'the catch path must not re-read a failing tool-name accessor')
})


test('v7.31 review budget fails closed when team usage omits a child', () => {
  const h = budgetHarness(() => ({
    team: { totalTokens: 10 },
    missing: [{ name: 'hunter-missing', reason: 'no readable child log' }],
  }))
  h.emit('turn/start', { turn: 1 })
  h.loadReview()
  h.assistant()
  assert.match(h.guard('subagent'), /review budget STOP.*team.totalTokens unavailable/)
})
