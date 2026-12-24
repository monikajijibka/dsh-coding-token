import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import vm from 'node:vm'
import { apply } from '../focus.js'
import { isLoopCheckEnabled, setLoopCheckEnabled, parseLoopCheckInput, nextLoopCheckEnabled } from '../loop-check-state.js'
import { apply as applyRoot } from '../index.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function fakeCtx() {
  const calls = { restrict: [], guard: [], sections: [], contexts: [], warnings: [], on: [] }
  const ctx = {
    logger: { warn(...args) { calls.warnings.push(args.join(' ')) } },
    tools: { restrict(f) { calls.restrict.push(f); return () => {} }, guard(g) { calls.guard.push(g); return () => {} } },
    systemPrompt: { section(s) { calls.sections.push(s); return () => {} }, context(s) { calls.contexts.push(s); return () => {} } },
    effect(fn) { try { fn() } catch {} return () => {} },
    on(event, listener) { calls.on.push({ event, listener }); return () => {} },
  }
  return { ctx, calls }
}
const emit = (m, sess, ev) => { for (const c of m.calls.on) if (c.event === 'session/event') c.listener(sess, ev) }
const dispatch = (name, args) => ({ type: 'tool/ptc-dispatch', data: { name, arguments: args, isError: false, content: [{ type: 'text', text: 'ok' }] } })
const loopSpec = (m) => m.calls.contexts.find(c => c.name === 'coding:loop-check-fact')

async function codingRootCommand() {
  const commands = []
  const registry = {
    defaultId: 'coding',
    presetForSession(session) { return Object.hasOwn(session, 'presetId') ? session.presetId : 'coding' },
    composedPreset(ctx) { return ctx?.composedPreset },
    async readDocument() { return { content: '[]', name: 'stub', description: 'stub' } },
    async register(definition) { return async () => {} },
    async resolve(id) { return { id: id ?? 'coding' } },
  }
  let markRegistered
  const registered = new Promise(resolve => { markRegistered = resolve })
  registry.register = async () => { markRegistered(); return async () => {} }
  const ctx = {
    sessionProjections: { async register(def) { return { key: def.key, stateOf() { return def.init({}, 0) } } } },
    commands: { register(def) { commands.push(def); return () => {} } },
    systemPrompt: { context() { return () => {} } },
    get(key) { return key === 'commands' ? ctx.commands : key === 'systemPrompt' ? ctx.systemPrompt : undefined },
    effect(fn) { return fn() },
    inject(names, cb) {
      if (!names.includes('agentPresets')) return
      cb({
        agentPresets: registry,
        logger: { info() {}, warn() {}, error() {} },
        effect(fn) { return fn() },
        on() { return () => {} },
      })
    },
  }
  await applyRoot(ctx)
  await registered
  await new Promise(resolve => setImmediate(resolve))
  const cmd = commands.find(c => c.name === 'loop-check')
  assert.ok(cmd, '/loop-check command registered')
  return { cmd, registry }
}

test('in-memory switch: default OFF, on/off/toggle, parse', () => {
  const s = { id: 'x' }
  assert.equal(isLoopCheckEnabled(s), false)
  assert.equal(setLoopCheckEnabled(s, true), true)
  assert.equal(isLoopCheckEnabled(s), true)
  assert.equal(setLoopCheckEnabled(s, false), true)
  assert.equal(isLoopCheckEnabled(s), false)
  assert.equal(setLoopCheckEnabled(null, true), false)
  assert.equal(parseLoopCheckInput(''), 'status')
  assert.equal(parseLoopCheckInput(' on '), 'on')
  assert.equal(parseLoopCheckInput('OFF'), 'off')
  assert.equal(parseLoopCheckInput('toggle'), 'toggle')
  assert.equal(parseLoopCheckInput('开启'), 'on')
  assert.equal(parseLoopCheckInput('nonsense'), null)
  assert.equal(nextLoopCheckEnabled('on', false), true)
  assert.equal(nextLoopCheckEnabled('off', true), false)
  assert.equal(nextLoopCheckEnabled('toggle', false), true)
  assert.equal(nextLoopCheckEnabled('toggle', true), false)
})

test('in-memory override distinguishes explicit OFF from no override when preset default is ON', () => {
  const s = { id: 'override-on-default' }
  assert.equal(isLoopCheckEnabled(s, true), true, 'no override follows preset default ON')
  assert.equal(setLoopCheckEnabled(s, false), true)
  assert.equal(isLoopCheckEnabled(s, true), false, 'explicit OFF beats preset default ON')
  assert.equal(isLoopCheckEnabled(s), false)
  assert.equal(setLoopCheckEnabled(s, true), true)
  assert.equal(isLoopCheckEnabled(s, true), true, 'explicit ON is stored')
  assert.equal(isLoopCheckEnabled(s, false), true, 'explicit ON also beats a default OFF')
})

test('root plugin registers /loop-check command (no extra projection); command flips registry state', async () => {
  const projections = []; const commands = []
  const ctx = {
    sessionProjections: { async register(def) { projections.push(def); return { key: def.key, stateOf() { return def.init({}, 0) } } } },
    commands: { register(def) { commands.push(def); return () => {} } },
    systemPrompt: { context() { return () => {} } },
    get(key) { return key === 'commands' ? ctx.commands : key === 'systemPrompt' ? ctx.systemPrompt : undefined },
    effect(fn) { return fn() },
  }
  await applyRoot(ctx)
  assert.equal(projections.length, 2)
  const cmd = commands.find(c => c.name === 'loop-check')
  assert.ok(cmd, '/loop-check command registered')
  const sess = { id: 's1' }
  let r = cmd.handler({ agent: { session: sess }, rawInput: '' })
  assert.equal(r.kind, 'success'); assert.match(r.text, /已关闭/)
  r = cmd.handler({ agent: { session: sess }, rawInput: 'on' })
  assert.equal(r.kind, 'success'); assert.match(r.text, /已开启/)
  assert.equal(isLoopCheckEnabled(sess), true)
  r = cmd.handler({ agent: { session: sess }, rawInput: 'off' })
  assert.match(r.text, /已关闭/)
  assert.equal(isLoopCheckEnabled(sess), false)
  r = cmd.handler({ agent: { session: sess }, rawInput: 'toggle' })
  assert.match(r.text, /已开启/)
  r = cmd.handler({ agent: { session: sess }, rawInput: 'bogus' })
  assert.equal(r.kind, 'error')
  r = cmd.handler({})
  assert.equal(r.kind, 'error')
})

test('root /loop-check follows Coding preset default ON; explicit off/on is per-session; other presets stay OFF', async () => {
  const { cmd } = await codingRootCommand()
  const sess = { id: 'coding-default-on' }
  const handle = (session, rawInput) => cmd.handler({ agent: { session }, rawInput })
  let r = handle(sess, '')
  assert.equal(r.kind, 'success'); assert.match(r.text, /已开启/, 'fresh Coding session reports preset default ON')
  r = handle(sess, 'off')
  assert.match(r.text, /已关闭/)
  assert.equal(isLoopCheckEnabled(sess, true), false, 'explicit OFF is stored, not confused with unset')
  assert.match(handle(sess, 'status').text, /已关闭/)
  assert.match(handle(sess, 'toggle').text, /已开启/)
  assert.match(handle(sess, 'status').text, /已开启/)
  assert.match(handle(sess, 'toggle').text, /已关闭/)
  assert.match(handle(sess, 'on').text, /已开启/)
  assert.match(handle({ id: 'coding-fresh' }, 'status').text, /已开启/, 'a new session still follows the preset default')
  const freshAgent = { session: { id: 'coding-unrecorded', presetId: null }, ctx: { composedPreset: 'coding' } }
  assert.match(cmd.handler({ agent: freshAgent, rawInput: 'status' }).text, /已开启/, 'a fresh Agent composed under coding follows the preset default before the session log records it')
  const other = { id: 'other-preset-session', presetId: 'ptc' }
  assert.match(handle(other, 'status').text, /已关闭/, 'non-Coding session does not inherit the Coding default')
  assert.match(handle(other, 'on').text, /已开启/)
})

test('focus.js: default OFF silent; /loop-check on flips in-memory state and injects; off clears', () => {
  const m = fakeCtx(); apply(m.ctx, {})
  const spec = loopSpec(m); assert.ok(spec)
  const sess = { id: 'sess-toggle' }; const ctxObj = { agent: { session: sess } }
  emit(m, sess, { type: 'turn/start' })
  for (let i = 0; i < 8; i++) emit(m, sess, dispatch('grep', { pattern: 'g_x', path: 'a.c' }))
  assert.equal(spec.text(ctxObj), '', 'off by default')
  setLoopCheckEnabled(sess, true)
  emit(m, sess, { type: 'turn/start' })
  for (let i = 0; i < 6; i++) emit(m, sess, dispatch('grep', { pattern: 'g_x', path: 'a.c' }))
  const text = spec.text(ctxObj)
  assert.ok(text.includes('[loop-check]'), 'enabled session injects the factual line')
  setLoopCheckEnabled(sess, false)
  assert.equal(spec.text(ctxObj), '')
  for (let i = 0; i < 8; i++) emit(m, sess, dispatch('grep', { pattern: 'g_x', path: 'a.c' }))
  assert.equal(spec.text(ctxObj), '', 'off again stays silent')
})

test('client: loop-check toggle button queries status, renders state, and calls on/off on click', async () => {
  const source = readFileSync(join(root, 'client.js'), 'utf8')
  let loaded
  // Persistent hook slots across renders (like real React hooks).
  const slots = []
  let cursor = 0
  const React = {
    createElement(type, props, ...children) { return { type, props: props ?? {}, children } },
    useState(init) { const idx = cursor++; if (!(idx in slots)) slots[idx] = typeof init === 'function' ? init() : init; return [slots[idx], (v) => { slots[idx] = typeof v === 'function' ? v(slots[idx]) : v }] },
    useEffect(fn) { try { fn() } catch {} },
  }
  const sandbox = { console: { log() {}, warn() {}, error() {} }, window: { __ModuleLoader__: { load(entry) { loaded = entry } } }, Promise }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  const exports = loaded.factory((id) => { if (id === 'react') return React; throw new Error('unexpected require ' + id) })
  let captured
  const ctx = {
    effect(fn) { return fn() },
    locale: { register() { return () => {} }, bind(ns) { return (k) => k } },
    slots: { inject(name, fn) { return fn() }, register(options, component) { captured = component; return () => {} } },
  }
  exports.apply(ctx)
  // slot inject must expose sessionId + runLoopCheck so the button can work
  {
    let opts = null
    const ctx2 = { effect(fn) { return fn() }, locale: ctx.locale, slots: { inject(name, fn) { return fn() }, register(o, comp) { opts = o; return () => {} } } }
    exports.apply(ctx2)
    const injected = typeof opts.inject === 'function' ? opts.inject('sess-xyz') : null
    assert.equal(injected && injected.sessionId, 'sess-xyz')
    assert.equal(typeof injected.runLoopCheck, 'function')
  }
  const { cmd } = await codingRootCommand()
  const uiSession = { id: 'sess-ui-sync' }
  const calls = []
  const runLoopCheck = (a) => { calls.push(a); return Promise.resolve(cmd.handler({ agent: { session: uiSession }, rawInput: a === 'status' ? '' : a })) }
  const props = { t: (k) => k, sessionId: 'sess-1', useProjection: (key) => key === 'agentPreset' ? 'coding' : undefined, runLoopCheck }
  const tree = captured(props)
  const flat = (tree.children || []).flat(Infinity)
  const switchEl = flat.find(ch => ch && ch.props && ch.props.key === 'loop-check')
  assert.ok(switchEl && typeof switchEl.type === 'function', 'switch element rendered')
  const walk = (node, out = []) => { if (!node || typeof node !== 'object') return out; if (node.type === 'button') out.push(node); for (const c of (node.children || [])) walk(c, out); return out }
  // Render #1: mounts, fires status query.
  cursor = 0
  let st = switchEl.type(switchEl.props)
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
  // Render #2: state now enabled.
  cursor = 0
  st = switchEl.type(switchEl.props)
  let buttons = walk(st)
  assert.equal(buttons.length, 1, 'exactly one toggle button')
  assert.equal(buttons[0].props.role, 'switch')
  assert.equal(buttons[0].props['aria-checked'], true)
  assert.match(JSON.stringify(buttons[0].children), /loop\.on/)
  // Contrast: the label must not fall back to light-theme colors (invisible on dark theme).
  const bs = buttons[0].props.style
  assert.equal(typeof bs.color, 'string')
  assert.equal(typeof bs.background, 'string')
  assert.notEqual(bs.color, bs.background, 'label color must differ from background')
  assert.ok(!/var\(--dsw-alias/.test(String(bs.background)), 'background must not depend on theme aliases')
  assert.ok(!/var\(--dsw-alias/.test(String(bs.color)), 'color must not depend on theme aliases')
  assert.ok(calls.includes('status'), 'status queried on mount')
  // Click -> requests off, state flips after promise.
  buttons[0].props.onClick()
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
  assert.ok(calls.includes('off'), 'enabled -> clicking requests off')
  cursor = 0
  st = switchEl.type(switchEl.props)
  buttons = walk(st)
  assert.equal(buttons[0].props['aria-checked'], false)
  assert.match(JSON.stringify(buttons[0].children), /loop\.off/)
  assert.match(cmd.handler({ agent: { session: uiSession }, rawInput: 'status' }).text, /已关闭/, 'command state agrees with the button after turning it off')
  // Click again -> requests on, default-ON is restored through the command, not just local state.
  buttons[0].props.onClick()
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
  assert.ok(calls.includes('on'), 'disabled -> clicking requests on')
  cursor = 0
  st = switchEl.type(switchEl.props)
  buttons = walk(st)
  assert.equal(buttons[0].props['aria-checked'], true)
  assert.match(JSON.stringify(buttons[0].children), /loop\.on/)
  assert.match(cmd.handler({ agent: { session: uiSession }, rawInput: 'status' }).text, /已开启/, 'command state agrees with the button after turning it back on')
})
