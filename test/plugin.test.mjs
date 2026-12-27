import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { apply, inject, name, internals } from '../index.js'
import { emptyState, applyEvent } from '../stats.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

/** Minimal Cordis-like context capturing registrations. */
function fakeCtx() {
  const registered = { projections: [], handles: [], commands: [], effects: [], contexts: [] }
  const ctx = {
    sessionProjections: {
      async register(def) {
        registered.projections.push(def)
        const states = new WeakMap()
        const handle = {
          key: def.key,
          stateOf(session) {
            if (!states.has(session)) states.set(session, def.init({}, 0))
            return states.get(session)
          },
          setStateForTest(session, state) { states.set(session, state) },
        }
        registered.handles.push(handle)
        return handle
      },
    },
    commands: {
      register(def) { registered.commands.push(def); return () => {} },
    },
    systemPrompt: {
      context(spec) { registered.contexts.push(spec); return () => {} },
    },
    get(key) { if (key === 'commands') return ctx.commands; if (key === 'systemPrompt') return ctx.systemPrompt; return undefined },
    effect(fn) { const d = fn(); registered.effects.push(d); return d },
  }
  return { ctx, registered }
}

test('plugin exports name and injects sessionProjections', () => {
  assert.equal(name, 'coding-token')
  assert.ok(Array.isArray(inject))
  assert.ok(inject.includes('sessionProjections'))
})

test('apply registers the codingTokens projection with a valid schema and view', async () => {
  const { ctx, registered } = fakeCtx()
  await apply(ctx)
  assert.equal(registered.projections.length, 2)
  const def = registered.projections.find(d => d.key === 'codingTokens')
  assert.equal(def.key, 'codingTokens')
  assert.equal(def.stateVersion, 3)
  const s = def.init({}, 0)
  assert.deepEqual(def.stateSchema.parse(s), s)
  // stateSchema rejects malformed state
  assert.throws(() => def.stateSchema.parse({ ...s, calls: -1 }))
  assert.throws(() => def.stateSchema.parse({ ...s, tools: { a: { calls: 'x' } } }))
  assert.throws(() => def.stateSchema.parse(null))
  // wire view has derived metrics + hints and stable identity for the same state
  const next = def.apply(s, { type: 'assistant/message', data: { usage: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 30 } } })
  const v1 = def.wire.view(next)
  assert.equal(def.wire.view(next), v1)
  assert.equal(v1.usageCalls, 1)
  assert.equal(v1.totalTokens, 42)
  assert.ok(v1.cacheHitRate > 0.7)
  assert.deepEqual(def.wire.viewSchema.parse(v1), v1)
})

test('view hints flag low cache hit, tool errors and heavy tool fan-out', async () => {
  const { ctx, registered } = fakeCtx()
  await apply(ctx)
  const def = registered.projections[0]
  let s = def.init({}, 0)
  s = def.apply(s, { type: 'assistant/message', data: { usage: { inputTokens: 1000, outputTokens: 10, cacheReadTokens: 0 } } })
  s = def.apply(s, { type: 'tool/result', data: { message: { isError: true } } })
  s = def.apply(s, { type: 'tool/ptc-dispatch', data: { name: 'x', isError: true } })
  const v = internals.viewOf(s)
  assert.ok(v.hints.some(h => h.includes('缓存命中率')))
  assert.ok(v.hints.some(h => h.includes('工具调用失败')))
})

test('apply registers /tokens command and its handler summarizes a session', async () => {
  const { ctx, registered } = fakeCtx()
  await apply(ctx)
  assert.equal(registered.commands.length, 2)
  const cmd = registered.commands.find(c => c.name === 'tokens')
  assert.equal(cmd.name, 'tokens')
  const session = { id: 's1' }
  const res = cmd.handler({ agent: { session }, rawInput: '' })
  assert.equal(res.kind, 'success')
  assert.match(res.text, /Token usage/)
  const bad = cmd.handler({ agent: {}, rawInput: '' })
  assert.equal(bad.kind, 'error')
})

test('v7.27 /tokens team aggregates lead + child sessions from fixtures', async () => {
  const base = mkdtempSync(join(tmpdir(), 'tokens-team-'))
  const sessionsRoot = join(base, 'sessions')
  const wsDir = join(sessionsRoot, 'ws')
  const projcacheRoot = join(base, 'projcache')
  mkdirSync(wsDir, { recursive: true })
  mkdirSync(projcacheRoot, { recursive: true })
  mkdirSync(join(wsDir, 'session-parent'), { recursive: true })
  writeFileSync(join(wsDir, 'session-parent', 'session.v4.jsonl.zstd'), [
    { type: 'session', id: 'session-parent', cwd: '/wk' },
    { type: 'assistant/message', data: { message: { usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 20, cacheWriteTokens: 0 } } } },
    { type: 'subagent/catalog', data: { childId: 'child-h1', name: 'hunter-a', childCreatedAt: 1 } },
  ].map(e => JSON.stringify(e)).join('\n') + '\n')
  writeFileSync(join(projcacheRoot, 'child-h1.json'), JSON.stringify({ version: 7, record: { rows: { codingTokens: { val: { calls: 2, inputTokens: 7, outputTokens: 3, cacheReadTokens: 9, cacheWriteTokens: 0 } } } } }))
  const oldS = process.env.CODING_TOKEN_SESSIONS_ROOT
  const oldP = process.env.CODING_TOKEN_PROJCACHE_ROOT
  process.env.CODING_TOKEN_SESSIONS_ROOT = sessionsRoot
  process.env.CODING_TOKEN_PROJCACHE_ROOT = projcacheRoot
  try {
    const { ctx, registered } = fakeCtx()
    await apply(ctx)
    const cmd = registered.commands[0]
    const res = cmd.handler({ agent: { session: { id: 'session-parent' } }, rawInput: 'team' })
    assert.equal(res.kind, 'success')
    assert.match(res.text, /agent team/)
    assert.match(res.text, /hunter hunter-a: 19 tokens \(projcache\)/)
    assert.match(res.text, /sessions: 2/)
    const plain = cmd.handler({ agent: { session: { id: 'session-parent' } }, rawInput: '' })
    assert.match(plain.text, /Token usage/)
    const missing = cmd.handler({ agent: { session: { id: 'nope' } }, rawInput: 'team' })
    assert.equal(missing.kind, 'error')
  } finally {
    if (oldS === undefined) delete process.env.CODING_TOKEN_SESSIONS_ROOT; else process.env.CODING_TOKEN_SESSIONS_ROOT = oldS
    if (oldP === undefined) delete process.env.CODING_TOKEN_PROJCACHE_ROOT; else process.env.CODING_TOKEN_PROJCACHE_ROOT = oldP
  }
})

test('apply tolerates a context without commands (headless)', async () => {
  const { ctx, registered } = fakeCtx()
  delete ctx.commands
  await apply(ctx)
  assert.equal(registered.projections.length, 2)
  assert.equal(registered.commands.length, 0)
})

test('manifest declares bundle patch, client entry and valid exports', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'dsh-coding-token')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-session-panel'))
  for (const rel of [pkg.dsh.bundle.patch, pkg.exports['.'], pkg.exports['./client'], pkg.exports['./icon'], 'locale/en.json', 'locale/zh.json', 'stats.js']) {
    assert.ok(existsSync(join(root, rel)), 'missing ' + rel)
  }
  for (const f of ['index.js', 'client.js', 'stats.js', 'cordis.patch.yml', 'README.md']) {
    assert.ok(pkg.files.includes(f) || pkg.files.some(p => p.startsWith(f.split('.')[0])), 'files must list ' + f)
  }
})

test('apply wires the dynamic Coding preset publisher behind the optional agentPresets child context', async () => {
  const { ctx, registered } = fakeCtx()
  let injected
  ctx.inject = (deps, callback) => { injected = { deps, callback } }
  await apply(ctx)
  assert.deepEqual(injected?.deps, ['agentPresets'])
  assert.equal(typeof injected.callback, 'function')
  assert.ok(registered.projections.length === 2, 'projections still registered before preset wiring')
})

test('bundle patch mounts the root plugin; the static fallback carries the Coding preset rows (dynamic registration owns the id)', () => {
  const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /id: coding-token/)
  assert.match(patch, /name: 'dsh-coding-token'/)
  assert.doesNotMatch(patch, /id: preset-coding/, 'the static preset row must be gone; the root plugin publishes coding dynamically')
  const preset = JSON.parse(readFileSync(join(root, 'presets/coding-static.json'), 'utf8'))
  assert.equal(preset.id, 'coding')
  assert.equal(preset.name, 'Coding')
  const modules = preset.plugins.map(row => row.name)
  // focused tool set, custom filtered root, no goal/schedule/plan/workflow/document/plugin-manager rows
  assert.ok(modules.includes('@deepseek-ai/dsh-tool-fs-search'))
  assert.ok(!modules.includes('@deepseek-ai/dsh-tool-goal'))
  assert.ok(!modules.includes('@deepseek-ai/dsh-tool-schedule'))
  assert.ok(!modules.includes('@deepseek-ai/dsh-tool-document'))
  assert.ok(!modules.includes('@deepseek-ai/dsh-plan-mode'))
  assert.ok(!modules.includes('@deepseek-ai/dsh-tool-workflow'))
  assert.equal(preset.plugins.find(row => row.id === 'tool-registry-ptc').name, 'dsh-coding-token/tool-registry')
  const compaction = preset.plugins.find(row => row.id === 'compaction')
  const pruner = compaction.config.find(row => row.id === 'tool-result-pruner')
  assert.equal(pruner.config.thresholdChars, 4096)
  assert.equal(pruner.config.headChars, 2048)
  assert.equal(pruner.config.tailChars, 512)
  const control = preset.plugins.find(row => row.id === 'tool-subagent-control')
  assert.ok(control, 'top-level subagent control row present in static fallback')
  assert.ok(!control.config || control.config.interrupt !== false, 'Coding keeps interrupt_agent enabled')
})

test('REGRESSION batching into run_code does not trigger the tool fan-out hint', () => {
  let s = emptyState()
  s = applyEvent(s, { type: 'assistant/message', data: { usage: { inputTokens: 100, outputTokens: 20 } } })
  s = applyEvent(s, { type: 'tool/call', data: { name: 'run_code', callId: 'p1' } })
  Array.from({ length: 20 }).forEach(() => { s = applyEvent(s, { type: 'tool/ptc-dispatch', data: { name: 'read', isError: false } }) })
  const v = internals.viewOf(s)
  assert.ok(!v.hints.some(h => h.includes('工具调用偏多')), 'batching must not be flagged as fan-out')
})

test('v7.32 apply registers the codingWorkState projection and a gated work-state context', async () => {
  const { ctx, registered } = fakeCtx()
  await apply(ctx)
  const ws = registered.projections.find(d => d.key === 'codingWorkState')
  assert.ok(ws, 'codingWorkState projection registered')
  assert.equal(ws.stateVersion, 1)
  const s0 = ws.init({}, 0)
  assert.deepEqual(ws.stateSchema.parse(s0), s0)
  assert.throws(() => ws.stateSchema.parse({ ...s0, reads: -1 }))
  assert.throws(() => ws.stateSchema.parse(null))
  const ctxSpec = registered.contexts.find(c => c.name === 'coding:work-state')
  assert.ok(ctxSpec, 'work-state context registered')
  const session = {}
  assert.equal(ctxSpec.text({ agent: { session } }), '', 'inactive session renders nothing')
  // Activate via a code-review skill load, then the context renders the work-state.
  let st = ws.init({}, 0)
  st = ws.apply(st, { type: 'tool/ptc-dispatch', data: { name: 'skill', arguments: { name: 'code-review' } } })
  assert.equal(st.active, true)
  const view = ws.wire.view(st)
  assert.equal(view.active, true)
  assert.deepEqual(ws.wire.viewSchema.parse(view), view)
})

test('v7.32 work-state context survives a simulated compaction replay (checkpoint + suffix)', async () => {
  const { ctx, registered } = fakeCtx()
  await apply(ctx)
  const ws = registered.projections.find(d => d.key === 'codingWorkState')
  const events = [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'tool/ptc-dispatch', data: { name: 'skill', arguments: { name: 'code-implement' } } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '```work-state\n{"goal":"fix yaw reset","constraints":["keep fail-safe stop"]}\n```' }] } } },
    { type: 'compaction/prune', data: { shadowedTokenCount: 100 } },
  ]
  let full = ws.init({}, 0)
  for (const e of events) full = ws.apply(full, e)
  // checkpoint after 2 events, then replay the suffix
  let ck = ws.init({}, 0)
  for (const e of events.slice(0, 2)) ck = ws.apply(ck, e)
  let replay = ck
  for (const e of events.slice(2)) replay = ws.apply(replay, e)
  assert.deepEqual(replay, full, 'checkpoint + suffix replay equals full replay')
  assert.equal(replay.goal, 'fix yaw reset')
  assert.equal(replay.pruned, true)
})

test('v7.35 inject includes systemPrompt (host work-state context can register)', () => {
  assert.ok(inject.includes('sessionProjections'))
  assert.ok(inject.includes('systemPrompt'), 'systemPrompt must be injected so the work-state context reaches the model')
})

test('v7.35 work-state context renders the persisted state once active (not just inactive empty string)', async () => {
  const { ctx, registered } = fakeCtx()
  await apply(ctx)
  const ws = registered.projections.find(d => d.key === 'codingWorkState')
  const handle = registered.handles.find(h => h.key === 'codingWorkState')
  const ctxSpec = registered.contexts.find(c => c.name === 'coding:work-state')
  const session = {}
  let st = ws.init({}, 0)
  st = ws.apply(st, { type: 'tool/ptc-dispatch', data: { name: 'skill', arguments: { name: 'code-review' } } })
  assert.equal(st.active, true, 'code-review skill activates the work-state')
  handle.setStateForTest(session, st)
  const text = ctxSpec.text({ agent: { session } })
  assert.ok(text.length > 0, 'active work-state must render into the model prompt')
  assert.match(text, /\[coding work-state\] phase=review/)
  assert.match(text, /Output target ~8k this phase/)
})
