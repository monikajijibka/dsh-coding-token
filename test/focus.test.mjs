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
  assert.deepEqual(focusRow.config, { maxOutputTokens: 32768, progressEverySteps: 5, loopCheck: true })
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
  // raised 4000->4500 in v7.2 for the review protocol; 4500->4700 in v7.47 for the reasoning-report rule
  const content = persona
  assert.ok(content.length <= 4700, 'persona content should stay within 4700 chars, got ' + content.length) // v7.47: 4500->4700 for the reasoning-report rule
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
  assert.equal(h.listeners.length, 3)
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
  assert.equal(h.listeners.length, 2)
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
  assert.match(h.text(), /If you already wrote a compact checklist\/ledger, use it and do NOT reload the code-review skill or its references/)
  assert.match(h.text(), /If you have NOT written one yet, reload the code-review skill ONCE now/)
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
  assert.match(singleCtx.text({ agent: { session: h.session } }), /Single-review budget warning \(v7\.45\)/)
  h.assistant()
  assert.match(h.guard('read'), /single-review budget STOP.*lead steps 25 >= 25/)
  assert.match(h.guard('grep'), /single-review budget STOP/)
  assert.match(h.guard('glob'), /single-review budget STOP/)
  assert.equal(h.guard('write'), undefined, 'writing the report stays allowed')
  assert.equal(h.guard('pwsh'), undefined, 'final ledger/quote gates stay allowed')
  assert.equal(h.guard('interrupt_agent'), undefined, 'interrupt stays allowed')
  assert.match(singleCtx.text({ agent: { session: h.session } }), /Single-review budget reached.*lead steps limit 25 reached/)
})

test('v7.35 single-review budget: 2M lead tokens also triggers the wrap-up context and blocks exploration', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  h.emit('turn/start', { turn: 1 })
  h.loadReview()
  h.emit('assistant/message', { message: { content: [{ type: 'tool-call', name: 'run_code' }], usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 2000000, cacheWriteTokens: 0 } } })
  assert.match(h.guard('read'), /single-review budget STOP.*team tokens 2000000 >= 2000000/)
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:single-review-budget')
  assert.match(c.text({ agent: { session: h.session } }), /team tokens limit 2000000 reached/)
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
  assert.ok(!t().includes('check-ledger.mjs (must print'))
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

test('v7.44 single-review budget context text freezes at threshold labels instead of live counters', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  h.emit('turn/start', { turn: 1 })
  h.loadReview()
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:single-review-budget')
  const t = () => c.text({ agent: { session: h.session } })
  for (let i = 0; i < 25; i++) h.assistant()
  const at25 = t()
  assert.match(at25, /Single-review budget reached \(v7\.44\): lead steps limit 25 reached/)
  assert.ok(!/left\)/.test(at25), 'no wrap-up countdown')
  assert.match(h.guard('read'), /single-review budget STOP.*lead steps 25 >= 25/, 'guard keeps the live counter')
  h.assistant()
  assert.equal(t(), at25, 'step 26 keeps the frozen label')
  h.assistant()
  assert.equal(t(), at25, 'step 27 keeps the frozen label')
  h.emit('assistant/message', { message: { content: [{ type: 'tool-call', name: 'run_code' }], usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 2000000, cacheWriteTokens: 0 } } })
  const both = t()
  assert.notEqual(both, at25)
  assert.match(both, /team tokens limit 2000000 reached/, 'a new limit kind still produces a new frozen label')
  h.assistant()
  assert.match(t(), /Single-review budget STOP \(v7\.44\): lead steps limit 25 reached; team tokens limit 2000000 reached/)
  const stopped = t()
  h.assistant()
  assert.equal(t(), stopped, 'STOP text is frozen too')
})

test('v7.44 implement budget context text is frozen after the gate opens', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  h.emit('turn/start', { turn: 1 })
  h.emit('tool/ptc-dispatch', { name: 'skill', arguments: { name: 'code-implement' } })
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:implement-budget')
  for (let i = 0; i < 15; i++) h.assistant()
  const at15 = c.text({ agent: { session: h.session } })
  assert.match(at15, /Implement budget reached \(v7\.44\): lead steps limit 15 reached/)
  h.assistant()
  assert.equal(c.text({ agent: { session: h.session } }), at15, 'step 16 keeps the frozen label')
})

test('v7.45 single-review budget emits a fixed early warning from step 20', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  h.emit('turn/start', { turn: 1 })
  h.loadReview()
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:single-review-budget')
  const t = () => c.text({ agent: { session: h.session } })
  for (let i = 0; i < 19; i++) h.assistant()
  assert.equal(t(), '', 'no warning before step 20')
  h.assistant()
  const at20 = t()
  assert.match(at20, /Single-review budget warning \(v7\.45\): you are near the 25-step limit/)
  for (let i = 21; i <= 24; i++) { h.assistant(); assert.equal(t(), at20, 'warning text is fixed at step ' + i) }
  h.assistant()
  assert.match(t(), /Single-review budget reached \(v7\.44\): lead steps limit 25 reached/)
  assert.notEqual(t(), at20)
})

test('v7.46 prune notice allows one reload only when no checklist exists', () => {
  const usage = { team: { totalTokens: 1000 } }
  const h = budgetHarness(() => usage)
  h.emit('turn/start', { turn: 1 })
  h.loadReview()
  h.emit('compaction/prune', { shadowedTokenCount: 12487 })
  const txt = h.text()
  assert.match(txt, /If you already wrote a compact checklist\/ledger, use it and do NOT reload/)
  assert.match(txt, /If you have NOT written one yet, reload the code-review skill ONCE now and immediately write a short checklist/)
})

test('v7.49 output-bloat notice fires on the step after a >=8192-token output', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:output-bloat-notice')
  assert.ok(c, 'v7.49 context coding:output-bloat-notice is registered')
  const t = () => c.text({ agent: { session: h.session } })
  h.emit('turn/start', { turn: 1 })
  h.loadReview()
  assert.equal(t(), '', 'no notice before any step')
  h.emit('assistant/message', { usage: { outputTokens: 5000 }, message: { content: [] } })
  assert.equal(t(), '', 'below threshold keeps the context empty')
  h.emit('assistant/message', { usage: { outputTokens: 12000 }, message: { content: [] } })
  assert.match(t(), /previous step emitted a very large output/)
  h.emit('assistant/message', { usage: { outputTokens: 800 }, message: { content: [] } })
  assert.equal(t(), '', 'a small following step clears the notice')
  h.emit('turn/start', { turn: 2 })
  h.emit('assistant/message', { usage: { outputTokens: 12000 }, message: { content: [] } })
  assert.equal(t(), '', 'a non-review turn does not get the notice')
})

test('v7.49 single-review token budget warning fires at 75% and stays frozen until the gate', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  h.emit('turn/start', { turn: 1 })
  h.loadReview()
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:single-review-budget')
  const t = () => c.text({ agent: { session: h.session } })
  h.emit('assistant/message', { usage: { inputTokens: 1400000 }, message: { content: [] } })
  assert.equal(t(), '', 'below 75% has no token warning')
  h.emit('assistant/message', { usage: { inputTokens: 100000 }, message: { content: [] } })
  const at = t()
  assert.match(at, /Single-review token budget warning \(v7\.49\): team tokens are at ≥75% of the 2000000 limit/)
  for (let i = 0; i < 3; i++) { h.emit('assistant/message', { usage: { inputTokens: 1000 }, message: { content: [] } }); assert.equal(t(), at, 'token warning text is frozen') }
  h.emit('assistant/message', { usage: { inputTokens: 500000 }, message: { content: [] } })
  assert.match(t(), /Single-review budget reached \(v7\.44\): team tokens limit 2000000 reached/)
})

test('v7.50 implement budget counts uncached tokens only (cacheRead ignored) and warns at 75%', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  h.emit('turn/start', { turn: 1 })
  h.emit('tool/ptc-dispatch', { name: 'skill', arguments: { name: 'code-implement' } })
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:implement-budget')
  assert.ok(c, 'implement-budget context registered')
  h.emit('assistant/message', { usage: { cacheReadTokens: 2000000 }, message: { content: [] } })
  assert.equal(h.guard('read'), undefined, 'cacheRead alone must not trigger the implement gate')
  assert.equal(c.text({ agent: { session: h.session } }), '')
  h.emit('assistant/message', { usage: { inputTokens: 1200000 }, message: { content: [] } })
  assert.match(c.text({ agent: { session: h.session } }), /Implement budget warning \(v7\.50\): uncached team tokens are at ≥75% of the 1500000 limit/)
  assert.equal(h.guard('read'), undefined, 'warning only; gate is still CONTINUE')
  h.emit('assistant/message', { usage: { inputTokens: 400000 }, message: { content: [] } })
  assert.match(h.guard('read'), /implement budget STOP.*team tokens 1600000 >= 1500000/)
  assert.match(c.text({ agent: { session: h.session } }), /Implement budget reached \(v7\.44\)/)
})


test('v7.51 work-state missing reminder fires two steps after a coding skill load and clears on a marker', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:work-state-missing')
  assert.ok(c, 'work-state-missing context registered')
  const t = () => c.text({ agent: { session: h.session } })
  h.emit('turn/start', { turn: 1 })
  h.assistant(); h.assistant()
  assert.equal(t(), '', 'non-coding turn never reminds')
  h.loadReview()
  assert.equal(t(), '', 'skill load alone is not a reminder')
  h.assistant()
  assert.equal(t(), '', 'one step after skill load is not enough')
  h.assistant()
  assert.match(t(), /No fenced work-state JSON block has been emitted/)
  const at = t()
  h.assistant()
  assert.equal(t(), at, 'fixed text does not change with the step count')
  h.emit('assistant/message', { message: { content: [{ type: 'text', text: '```work-state\nnot json\n```' }] } })
  assert.equal(t(), at, 'an invalid marker does not clear the reminder')
  h.emit('assistant/message', { message: { content: [{ type: 'text', text: '```work-state\n{"goal":"g","phase":"review"}\n```' }] } })
  assert.equal(t(), '', 'a visible work-state marker clears the reminder')
  h.emit('turn/start', { turn: 2 })
  h.loadReview()
  h.assistant(); h.assistant()
  assert.match(t(), /No fenced work-state JSON block has been emitted/)
  h.emit('assistant/message', { message: { content: [{ type: 'reasoning', text: '```work-state\n{"goal":"g","phase":"review"}\n```' }] } })
  assert.equal(t(), '', 'a reasoning work-state marker clears the reminder')
  h.emit('turn/start', { turn: 3 })
  h.emit('tool/ptc-dispatch', { name: 'skill', arguments: { name: 'code-implement' } })
  h.assistant(); h.assistant()
  assert.match(t(), /No fenced work-state JSON block has been emitted/, 'implement turns get the reminder too')
})

test('v7.51 apply_patch mismatch reminder is one fixed request and clears on the next assistant message', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:patch-hunk-mismatch')
  assert.ok(c, 'patch-hunk-mismatch context registered')
  const t = () => c.text({ agent: { session: h.session } })
  h.emit('turn/start', { turn: 1 })
  assert.equal(t(), '')
  h.emit('tool/result', { message: { content: [{ type: 'text', text: 'Error: Patch rejected before any change (1 problems):\n... FS_PATCH_MISMATCH ... hunk at patch line 3 (oldLines) does not match' }] } })
  assert.match(t(), /whole file line/)
  assert.match(t(), /single-line file use edit with a unique substring/)
  const at = t()
  h.emit('assistant/message', { message: { content: [] } })
  assert.equal(t(), '', 'cleared after the next assistant message')
  h.emit('tool/result', { content: [{ type: 'text', text: 'FS_PATCH_MISMATCH' }] })
  assert.equal(t(), at, 'the data.content shape also arms the same fixed reminder')
  h.emit('turn/start', { turn: 2 })
  assert.equal(t(), '', 'turn start clears a leftover notice')
})

test('v7.52 cross-turn work-state reminder fires without skill reload and clears on a marker', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:work-state-missing')
  const t = () => c.text({ agent: { session: h.session } })
  // never loaded a coding skill: never reminds
  h.emit('turn/start', { turn: 1 })
  h.assistant(); h.assistant(); h.assistant()
  assert.equal(t(), '')
  // turn 1 with skill load keeps v7.51 behavior
  h.loadReview()
  h.assistant(); h.assistant()
  assert.match(t(), /No fenced work-state JSON block has been emitted/)
  h.emit('assistant/message', { message: { content: [{ type: 'text', text: '```work-state\n{"goal":"review Core","phase":"review"}\n```' }] } })
  assert.equal(t(), '', 'marker clears turn-1 reminder')
  // turn 3 (edit turn) with NO skill reload must still remind to update work-state
  h.emit('turn/start', { turn: 2 })
  h.assistant()
  assert.equal(t(), '', 'only 1 assistant step into the turn: not yet')
  h.assistant()
  assert.match(t(), /Work-state was not updated in this turn/)
  assert.match(t(), /stale read-only goal/)
  h.emit('assistant/message', { message: { content: [{ type: 'reasoning', text: '```work-state\n{"goal":"clean legacy files","phase":"implement"}\n```' }] } })
  assert.equal(t(), '', 'reasoning marker also clears cross-turn reminder')
})

test('v7.52 pre-edit snapshot guard blocks source edits and Remove-Item until a real snapshot runs', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  h.emit('turn/start', { turn: 1 })
  const call = (name, args) => h.rawGuard({ name, arguments: args, agent: { session: h.session } })
  assert.match(call('edit', { file_path: 'motor_control/README.md', old_string: 'a', new_string: 'b' }), /Pre-edit snapshot required \(v7\.52\)/)
  assert.match(call('pwsh', { command: "Remove-Item -LiteralPath 'C:\\ws\\motor_control\\Core\\Src\\main_v1.c' -Force" }), /Pre-edit snapshot required/)
  assert.equal(call('write', { file_path: '.review-scratch/notes.md', content: 'x' }), undefined, 'review scratch does not need snapshot')
  assert.equal(call('pwsh', { command: 'Remove-Item build\\*.o,build\\*.elf,build\\*.map -ErrorAction SilentlyContinue' }), undefined, 'cleaning build intermediates does not need snapshot')
  assert.equal(h.guard('write'), undefined, 'bare name probe without arguments stays unaffected')
  // real snapshot evidence unlocks edits
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: '& .\\motor_control\\backup.cmd snapshot pre-clean' }, isError: false })
  assert.equal(call('edit', { file_path: 'motor_control/README.md', old_string: 'a', new_string: 'b' }), undefined, 'edit allowed after snapshot')
  h.emit('tool/ptc-dispatch', { name: 'edit', arguments: { file_path: 'motor_control/README.md', old_string: 'a', new_string: 'b' }, isError: false })
  assert.equal(call('pwsh', { command: "Remove-Item -LiteralPath 'C:\\ws\\motor_control\\Core\\Src\\main_v1.c' -Force" }), undefined, 'delete allowed after snapshot')
  // editing happened in turn 1 -> new turn with edits needs a fresh snapshot
  h.emit('turn/start', { turn: 2 })
  assert.match(call('edit', { file_path: 'src/app.c', old_string: 'x', new_string: 'y' }), /Pre-edit snapshot required/)
  // manual Copy-Item into backups/ also counts as snapshot evidence
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'Copy-Item src\\app.c backups\\pre-fix-app.c' }, isError: false })
  assert.equal(call('edit', { file_path: 'src/app.c', old_string: 'x', new_string: 'y' }), undefined, 'manual Copy-Item snapshot unlocks')
})

test('v7.52 turn-stopping gate steers until diff review AND post-edit team-usage exist, capped at 2', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const stopEntry = (h.calls.on ?? []).find(e => e.event === 'agent/turn-stopping')
  assert.ok(stopEntry, 'agent/turn-stopping listener registered')
  const steered = []
  const agent = { session: h.session, steer(m) { steered.push(m.content[0].text) } }
  h.emit('turn/start', { turn: 1 })
  stopEntry.listener({ agent, turn: 1 })
  assert.equal(steered.length, 0, 'read-only turn never steered')
  h.emit('tool/ptc-dispatch', { name: 'edit', arguments: { file_path: 'src/main.c' }, isError: false })
  stopEntry.listener({ agent, turn: 1 })
  assert.equal(steered.length, 1, 'missing fix-verify and post-edit team-usage steers')
  assert.match(steered[0], /diff review/)
  assert.match(steered[0], /team-usage/)
  // diff review alone is not enough: team-usage after last edit still missing
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'Compare-Object (Get-Content a) (Get-Content b)' }, isError: false })
  stopEntry.listener({ agent, turn: 1 })
  assert.equal(steered.length, 2, 'still steers once more for missing team-usage')
  // cap reached: does not steer a 3rd time even if still incomplete
  stopEntry.listener({ agent, turn: 1 })
  assert.equal(steered.length, 2, 'steer cap prevents infinite loops')

  // clean closeout after both obligations done
  const h2 = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const stop2 = (h2.calls.on ?? []).find(e => e.event === 'agent/turn-stopping').listener
  const s2 = []
  const agent2 = { session: h2.session, steer(m) { s2.push(m) } }
  h2.emit('turn/start', { turn: 1 })
  h2.emit('tool/ptc-dispatch', { name: 'edit', arguments: { file_path: 'src/a.c' }, isError: false })
  h2.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'git diff --no-index old new' }, isError: false })
  h2.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'node coding-token/team-usage.js --workspace . --recent 360' }, isError: false })
  stop2({ agent: agent2, turn: 1 })
  assert.equal(s2.length, 0, 'diff review + post-edit team-usage let the turn finish')
})

test('v7.52 repeat skill loads are blocked except one reload after prune; paging uses read offset', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  h.emit('turn/start', { turn: 1 })
  const gSkill = name => h.rawGuard({ name: 'skill', arguments: { name }, agent: { session: h.session } })
  const dispatchSkill = (name, isError = false) => h.emit('tool/ptc-dispatch', { name: 'skill', arguments: { name }, isError })
  assert.equal(gSkill('code-review'), undefined, 'first load allowed')
  dispatchSkill('code-review')
  assert.match(gSkill('code-review'), /already loaded/)
  assert.match(gSkill('code-review'), /offset\/limit/)
  // prune allows exactly one reload
  h.emit('compaction/prune', { shadowedTokenCount: 12000 })
  assert.equal(gSkill('code-review'), undefined, 'one reload after prune allowed')
  dispatchSkill('code-review')
  assert.match(gSkill('code-review'), /already loaded/, 'second reload blocked once prune allowance consumed')
  assert.equal(gSkill('code-implement'), undefined, 'other skill not loaded yet')
  assert.equal(gSkill('code-implement'), undefined, 'code-implement first load in turn allowed')
  dispatchSkill('code-implement')
  assert.match(gSkill('code-implement'), /already loaded.*in this turn/, 'same-turn repeat code-implement blocked')
  h.emit('turn/start', { turn: 2 })
  assert.equal(gSkill('code-implement'), undefined, 'code-implement allowed again in a later turn without duplicate guard lock')
})

test('v7.52 build exit check flags Build OK with non-zero exit and team-usage stale tracks post-usage tools', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const cBuild = (h.calls.contexts ?? []).find(x => x.name === 'coding:build-exit-check').text({ agent: { session: h.session } })
  const buildText = () => (h.calls.contexts ?? []).find(x => x.name === 'coding:build-exit-check').text({ agent: { session: h.session } })
  const cStale = (h.calls.contexts ?? []).find(x => x.name === 'coding:team-usage-stale').text({ agent: { session: h.session } })
  const staleText = () => (h.calls.contexts ?? []).find(x => x.name === 'coding:team-usage-stale').text({ agent: { session: h.session } })
  assert.ok(cBuild !== undefined && cStale !== undefined)
  h.emit('turn/start', { turn: 1 })
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'cd motor_control; .\\build.cmd 2>&1 | Select-Object -Last 12' }, isError: false })
  h.emit('tool/result', { message: { content: [{ type: 'text', text: 'Build OK:\n...\n[exit 1]' }] } })
  assert.match(buildText(), /non-zero exit code/)
  // another build with exit 0 clears it
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: '.\\build.ps1 -Clean' }, isError: false })
  h.emit('tool/result', { message: { content: [{ type: 'text', text: 'Build OK:\n[exit 0]' }] } })
  assert.equal(buildText(), '', 'exit 0 clears the build warning')
  // unrelated failed command must not set build warning
  h.emit('job/settled', { label: 'Get-ChildItem nonexistent', detail: 'exit code: 1' })
  assert.equal(buildText(), '', 'non-build failed job does not trigger build exit context')
  // team-usage stale: pure text Q&A after usage is fine, running tools after it makes it stale
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'node coding-token/team-usage.js --workspace . --recent 360' }, isError: false })
  assert.equal(staleText(), '')
  h.emit('assistant/message', { message: { content: [{ type: 'text', text: 'overall the code is fine' }] } })
  assert.equal(staleText(), '', 'pure Q&A text without tools does not stale team-usage')
  h.emit('tool/ptc-dispatch', { name: 'read', arguments: { file_path: 'src/a.c' }, isError: false })
  assert.match(staleText(), /no longer covers the full session/)
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'node coding-token/team-usage.js --workspace . --recent 360' }, isError: false })
  assert.equal(staleText(), '', 're-running team-usage clears stale notice')
})


test('v7.53 narrow event sources: run_code JS strings and denied calls never count as edit/snapshot/diff; DEL labels are harmless', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const stopL = (h.calls.on ?? []).find(e => e.event === 'agent/turn-stopping').listener
  const steered = []
  const agent = { session: h.session, steer(m) { steered.push(m) } }
  const g = (name, args) => h.rawGuard({ name, arguments: args, agent: { session: h.session } })
  h.emit('turn/start', { turn: 1 })

  // Outer run_code text containing Remove-Item / snapshot / Compare-Object must NOT set edited/snapshotReady/fixVerify
  const js = 'await tools.pwsh({ command: "Remove-Item src/a.c; .\\backup.cmd snapshot x; Compare-Object a b" })'
  h.emit('assistant/message', { message: { content: [{ type: 'tool-call', name: 'run_code', arguments: JSON.stringify({ code: js }) }] } })
  h.emit('tool/call', { name: 'run_code', arguments: JSON.stringify({ code: js }) })
  stopL({ agent, turn: 1 })
  assert.equal(steered.length, 0, 'run_code source text never counts as an executed source edit')
  assert.match(g('edit', { file_path: 'src/b.c' }), /Pre-edit snapshot required/, 'run_code text mentioning backup.cmd did not unlock snapshot')

  // Denied edit dispatch (isError: true) never counts as an edit
  h.emit('tool/ptc-dispatch', { name: 'edit', arguments: { file_path: 'src/a.c' }, isError: true })
  stopL({ agent, turn: 1 })
  assert.equal(steered.length, 0, 'guard-denied edit is not an executed edit')

  // Shell label 'DEL ' + $var is not a mutation; snapshot guard must not block it
  assert.equal(g('pwsh', { command: "$changed=1; foreach($f in @(1)){ 'DEL '+$f; $changed++ }" }), undefined, 'DEL label in command is not a shell deletion')
  // check-ledger / verify-quotes are review gates, NOT diff review
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'Copy-Item src\\a.c backups\\pre-a.c' }, isError: false })
  h.emit('tool/ptc-dispatch', { name: 'edit', arguments: { file_path: 'src/a.c' }, isError: false })
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'node coding-token/skills/code-review/check-ledger.mjs .review-scratch/ledger.json' }, isError: false })
  stopL({ agent, turn: 1 })
  assert.equal(steered.length, 1, 'after real edit, check-ledger alone cannot satisfy fix-verify')
  assert.match(steered[0].content[0].text, /diff review/)
})

test('v7.53 build exit strictness: label containing build path word never arms; build result consumed once', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const buildText = () => (h.calls.contexts ?? []).find(x => x.name === 'coding:build-exit-check').text({ agent: { session: h.session } })
  h.emit('turn/start', { turn: 1 })
  // exact regression from seq63/64 of cb8bdc8c: directory search excluding build\ exited 1
  h.emit('job/settled', { label: "Get-ChildItem -Path . -Directory -Recurse -Filter Core | Where-Object { $_.FullName -notmatch 'backup|build\\|extracted|tmp' } | Select-Object -ExpandProperty FullName", detail: 'exit code: 1' })
  assert.equal(buildText(), '', 'search job label mentioning build\\ does not arm build-exit')
  // a later read result quoting exit code 1 does not arm it either
  h.emit('tool/result', { message: { content: [{ type: 'text', text: 'previous run exited with exit code: 1' }] } })
  assert.equal(buildText(), '', 'non-build tool result text cannot arm build-exit')
  // real build failing
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'cd motor_control; .\\build.cmd' }, isError: false })
  h.emit('tool/result', { message: { content: [{ type: 'text', text: 'Build OK:\n[exit 1]' }] } })
  assert.match(buildText(), /non-zero exit code/)
  // real build succeeding clears it, and a later unrelated [exit 1] result cannot re-arm from stale buildCmdSeq
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: '.\\build.ps1 -Clean' }, isError: false })
  h.emit('tool/result', { message: { content: [{ type: 'text', text: 'Build OK\n[exit 0]' }] } })
  assert.equal(buildText(), '')
  h.emit('tool/result', { message: { content: [{ type: 'text', text: 'some other command [exit 1]' }] } })
  assert.equal(buildText(), '', 'buildCmdSeq was consumed and cleared')
})

test('v7.53 turn-stopping budget coordination, non-user notice source, and .review-skill.md scratch exemption', () => {
  // 1) non-user source + summary on real edit closeout
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const stopL = (h.calls.on ?? []).find(e => e.event === 'agent/turn-stopping').listener
  const steered = []
  const agent = { session: h.session, steer(m) { steered.push(m) } }
  h.emit('turn/start', { turn: 1 })
  h.emit('tool/ptc-dispatch', { name: 'edit', arguments: { file_path: 'src/main.c' }, isError: false })
  stopL({ agent, turn: 1 })
  assert.equal(steered.length, 1)
  assert.equal(steered[0].source.kind, 'coding-focus', 'steer uses custom source.kind so title ignores it')
  assert.notEqual(steered[0].source.kind, 'user')
  assert.equal(steered[0].source.form, 'notice')
  assert.equal(typeof steered[0].source.summary, 'string')
  assert.ok(steered[0].content[0].text.length > 0)

  // 2) review wrap-up / STOP suppresses turn-stopping steer (budget owns closeout)
  const hr = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const stopR = (hr.calls.on ?? []).find(e => e.event === 'agent/turn-stopping').listener
  const sr = []
  hr.emit('turn/start', { turn: 1 })
  hr.loadReview()
  hr.emit('tool/ptc-dispatch', { name: 'edit', arguments: { file_path: 'src/main.c' }, isError: false })
  for (let i = 0; i < 25; i++) hr.assistant()
  stopR({ agent: { session: hr.session, steer(m) { sr.push(m) } }, turn: 1 })
  assert.equal(sr.length, 0, 'at review budget STOP/wrap-up turn-stopping must not fight the budget gate with steers')

  // 3) root .review-* temp files are scratch-exempt in guard and in edit tracking
  const ht = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const stopT = (ht.calls.on ?? []).find(e => e.event === 'agent/turn-stopping').listener
  const st = []
  const agentT = { session: ht.session, steer(m) { st.push(m) } }
  ht.emit('turn/start', { turn: 1 })
  assert.equal(ht.rawGuard({ name: 'pwsh', arguments: { command: 'Remove-Item -Force .review-skill.md -ErrorAction SilentlyContinue' }, agent: { session: ht.session } }), undefined, 'deleting .review-skill.md temp copy does not need snapshot')
  ht.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'Remove-Item -Force .review-skill.md -ErrorAction SilentlyContinue' }, isError: false })
  stopT({ agent: agentT, turn: 1 })
  assert.equal(st.length, 0, 'cleaning .review-skill.md is not a source edit for fix-verify')
})

test('v7.53 Copy-Item overwrite requires snapshot; variable-path Copy-Item into backups counts as snapshot', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const call = (name, args) => h.rawGuard({ name, arguments: args, agent: { session: h.session } })
  h.emit('turn/start', { turn: 1 })
  assert.match(call('pwsh', { command: 'Copy-Item src\\main.c D:\\ST32_MX\\000\\Core\\Src\\main.c -Force' }), /Pre-edit snapshot required/, 'Copy-Item overwriting IDE file is a mutation needing snapshot')
  // variable-path backup copy like seq714 ($bk='...backups\...'; Copy-Item ... (Join-Path $bk ...)) unlocks snapshot
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: "$bk='motor_control\\backups\\20261223-pre-ide'; New-Item -ItemType Directory -Force $bk | Out-Null; Copy-Item src\\main.c (Join-Path $bk 'main.c') -Force" }, isError: false })
  assert.equal(call('pwsh', { command: 'Copy-Item src\\main.c D:\\ST32_MX\\000\\Core\\Src\\main.c -Force' }), undefined, 'Copy-Item overwrite allowed after variable-path backup')
  assert.equal(call('edit', { file_path: 'src/main.c' }), undefined)
})


test('v7.54 ledger gates bind to this review\'s ledger path and reject --help, old ledgers and mismatched quote paths', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const c = (h.calls.contexts ?? []).find(x => x.name === 'coding:review-gates-required')
  const t = () => c.text({ agent: { session: h.session } })
  const runPwsh = (cmd, out) => {
    h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: cmd }, isError: false })
    h.emit('tool/result', { message: { content: [{ type: 'text', text: out }] } })
  }
  h.emit('turn/start', { turn: 1 }); h.loadReview(); h.assistant()
  h.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'node coding-token/skills/code-review/triage.mjs motor_control/Core/Src motor_control/Core/Inc --ledger .review-scratch/my-ledger.json' }, isError: false })
  h.emit('turn/end', { turn: 1 })
  assert.match(t(), /check-ledger.mjs/)
  assert.match(t(), /never an older pre-existing/)
  // --help must not arm check-ledger or verify-quotes
  runPwsh('node coding-token/skills/code-review/check-ledger.mjs --help', 'usage: node check-ledger.mjs <ledger.json>')
  runPwsh('node coding-token/skills/code-review/verify-quotes.mjs --help', 'summary: 0 pass, 0 fail, 0 total')
  assert.match(t(), /check-ledger.mjs/, '--help must not satisfy ledger gate')
  assert.match(t(), /verify-quotes.mjs/, '--help must not satisfy quote gate')
  // a pre-existing old ledger file never written in this session must not pass even with ledger: OK
  runPwsh('node coding-token/skills/code-review/check-ledger.mjs .review-scratch/core-20261223-1545/ledger.json', 'ledger: OK (findings 0, triage 84, guards 11)')
  assert.match(t(), /check-ledger.mjs/, 'old session ledger from another directory is rejected')
  // real this-session ledger path works
  runPwsh('node coding-token/skills/code-review/check-ledger.mjs .review-scratch/my-ledger.json', 'ledger: OK (findings 1, triage 90, guards 5)')
  assert.ok(!t().includes('check-ledger.mjs (must print'))
  // verify-quotes on a DIFFERENT path must not pass
  runPwsh('node coding-token/skills/code-review/verify-quotes.mjs .review-scratch/other.json', 'summary: 1 pass, 0 fail, 1 total')
  assert.match(t(), /verify-quotes.mjs/, 'quotes run on a different file do not count')
  runPwsh('node coding-token/skills/code-review/verify-quotes.mjs .review-scratch/my-ledger.json', 'summary: 1 pass, 0 fail, 1 total')
  assert.equal(t(), '', 'same-path ledger OK + quotes 0 fail clears the mechanical gates')

  // write tool to a custom ledger json also registers ownership
  const h2 = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const c2 = (h2.calls.contexts ?? []).find(x => x.name === 'coding:review-gates-required')
  h2.emit('turn/start', { turn: 1 }); h2.loadReview(); h2.assistant()
  h2.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'node coding-token/skills/code-review/triage.mjs src --ledger .review-scratch/sub/custom-ledger.json' }, isError: false })
  h2.emit('tool/ptc-dispatch', { name: 'write', arguments: { file_path: '.review-scratch/sub/custom-ledger.json', content: '{}' }, isError: false })
  h2.emit('turn/end', { turn: 1 })
  h2.emit('tool/ptc-dispatch', { name: 'pwsh', arguments: { command: 'node coding-token/skills/code-review/check-ledger.mjs .review-scratch/sub/custom-ledger.json' }, isError: false })
  h2.emit('tool/result', { message: { content: [{ type: 'text', text: 'ledger: OK (findings 0, triage 10, guards 2)' }] } })
  assert.ok(!c2.text({ agent: { session: h2.session } }).includes('check-ledger.mjs (must print'))
})

test('v7.54 wrap-up reference .md reads are allowed (capped at 4) inside window but not past hard wrap-up exhaustion', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const gRead = (p) => h.rawGuard({ name: 'read', arguments: { file_path: p }, agent: { session: h.session } })
  h.emit('turn/start', { turn: 1 }); h.loadReview()
  for (let i = 0; i < 25; i++) h.assistant()
  assert.match(gRead('motor_control/Core/Src/main.c'), /budget STOP/, 'source read still blocked at wrap-up')
  for (let i = 0; i < 4; i++) assert.equal(gRead('coding-token/skills/code-review/references/' + (i % 2 ? 'report.md' : 'ledger.md')), undefined, 'reference read ' + (i+1) + ' allowed in wrap-up window')
  assert.match(gRead('coding-token/skills/code-review/references/evidence.md'), /budget STOP/, '5th reference read after cap is blocked')

  const h2 = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const g2 = (p) => h2.rawGuard({ name: 'read', arguments: { file_path: p }, agent: { session: h2.session } })
  h2.emit('turn/start', { turn: 1 }); h2.loadReview()
  for (let i = 0; i < 29; i++) h2.assistant()
  assert.match(g2('coding-token/skills/code-review/references/ledger.md'), /wrap-up allowance exhausted/, 'hard wrap-up exhaustion still blocks everything')
})

test('v7.54 prune reload allowance is granted at most once per session even across multiple prunes', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const gSkill = () => h.rawGuard({ name: 'skill', arguments: { name: 'code-review' }, agent: { session: h.session } })
  const dispatch = () => h.emit('tool/ptc-dispatch', { name: 'skill', arguments: { name: 'code-review' }, isError: false })
  h.emit('turn/start', { turn: 1 })
  assert.equal(gSkill(), undefined); dispatch()
  h.emit('compaction/prune', { shadowedTokenCount: 10000 })
  assert.equal(gSkill(), undefined, 'first post-prune reload allowed')
  dispatch()
  // second prune must NOT grant a second reload
  h.emit('compaction/prune', { shadowedTokenCount: 9000 })
  assert.match(gSkill(), /already loaded/, 'second prune reload is blocked session-wide')
  assert.equal(gSkill(), gSkill(), 'denial text is fixed')
})


test('v7.55 progress and work-state reminders demand the same message that also calls tools', () => {
  const src = readFileSync(join(root, 'focus.js'), 'utf8')
  assert.match(src, /SAME assistant message that also calls the tools/)
  assert.match(src, /never end the turn with progress text alone/)
  assert.match(src, /never end the turn with a work-state block or progress text/)
  const h = progressHarness()
  for (let i = 0; i < DEFAULT_PROGRESS_QUIET_STEPS; i++) h.toolStep()
  const msg = h.text()
  assert.match(msg, /started this turn with 5 tool steps and no visible text/)
  assert.match(msg, /SAME assistant message that also calls the tools/)
  assert.match(msg, /Honor an explicit request for silence/)
})

test('v7.55 turn-stopping pulls an unfinished review back instead of letting prose end the turn', () => {
  const h = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const stopL = (h.calls.on ?? []).find(e => e.event === 'agent/turn-stopping').listener
  const steered = []
  const agent = { session: h.session, steer(m) { steered.push(m) } }
  h.emit('turn/start', { turn: 1 })
  h.loadReview()
  // review so far: only a progress sentence plus a work-state block with open todos,
  // and the assistant message carried NO tool call (the 9e4a271a failure shape).
  h.emit('assistant/message', { message: { content: [
    { type: 'text', text: '已定位工程，接下来逐个读源文件。\n\n```work-state\n{"goal":"review","phase":"review","todos":[{"text":"读完源文件","done":false}]}\n```' },
  ] } })
  stopL({ agent, turn: 1 })
  assert.equal(steered.length, 1, 'unfinished review is pulled back')
  assert.match(steered[0].content[0].text, /review is not finished/)
  assert.match(steered[0].content[0].text, /Do not end the turn with progress text alone/)
  assert.equal(steered[0].source.kind, 'coding-focus')
  assert.equal(steered[0].source.form, 'notice')
  // steer budget is shared: 2 per turn, no third
  stopL({ agent, turn: 1 })
  stopL({ agent, turn: 1 })
  assert.equal(steered.length, 2, 'steer cap of 2 per turn')

  // a review that DID deliver a report is not pulled back
  const h2 = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const stop2 = (h2.calls.on ?? []).find(e => e.event === 'agent/turn-stopping').listener
  const s2 = []
  h2.emit('turn/start', { turn: 1 })
  h2.loadReview()
  h2.emit('assistant/message', { message: { content: [{ type: 'text', text: '**结果卡**\n| 项 | 值 |\n|---|---|\n| 判定 | 无编号缺陷 |' }] } })
  stop2({ agent: { session: h2.session, steer(m) { s2.push(m) } }, turn: 1 })
  assert.equal(s2.length, 0, 'a delivered report ends the turn normally')

  // hard budget wrap-up exhaustion must not steer
  const h3 = budgetHarness(() => ({ team: { totalTokens: 0 } }))
  const stop3 = (h3.calls.on ?? []).find(e => e.event === 'agent/turn-stopping').listener
  const s3 = []
  h3.emit('turn/start', { turn: 1 })
  h3.loadReview()
  for (let i = 0; i < 29; i++) h3.assistant()
  h3.emit('assistant/message', { message: { content: [{ type: 'text', text: '```work-state\n{"goal":"g","phase":"review","todos":[{"text":"t","done":false}]}\n```' }] } })
  stop3({ agent: { session: h3.session, steer(m) { s3.push(m) } }, turn: 1 })
  assert.equal(s3.length, 0, 'budget STOP owns the closeout; no extra steer')
})
