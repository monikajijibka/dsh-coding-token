import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { apply } from '../focus.js'
import { setLoopCheckEnabled } from '../loop-check-state.js'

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
const dispatch = (name, args, isError = false, text = 'ok') => ({ type: 'tool/ptc-dispatch', data: { name, arguments: args, isError, content: [{ type: 'text', text }] } })
const ctxObjFor = (sess) => ({ agent: { session: sess } })
const findText = (m) => m.calls.contexts.find(c => c.name === 'coding:loop-check-fact')?.text

test('loopCheck is default OFF when config is omitted or false (context registered but stays empty)', () => {
  for (const cfg of [{}, { maxOutputTokens: 32768 }, { loopCheck: false }]) {
    const m = fakeCtx(); apply(m.ctx, cfg)
    const spec = m.calls.contexts.find(c => c.name === 'coding:loop-check-fact')
    assert.ok(spec, 'loop-check context is registered for runtime toggling')
    const sess = { id: 'default-off' }; const ctxObj = ctxObjFor(sess)
    emit(m, sess, { type: 'turn/start' })
    for (let i = 0; i < 20; i++) emit(m, sess, dispatch('read', { file_path: 'a.c', offset: 10, limit: 50 }))
    assert.equal(spec.text(ctxObj), '', 'must stay empty while loopCheck is off')
    assert.equal(m.calls.warnings.length, 0)
  }
})

test('static preset and derived preset enable loopCheck by default (v0.3.0)', async () => {
  const staticP = JSON.parse(readFileSync(join(root, 'presets', 'coding-static.json'), 'utf8'))
  let seen = 0
  for (const row of staticP.plugins) {
    if (row.id === 'coding-focus' || row.name === 'dsh-coding-token/focus') {
      assert.equal(row.config?.loopCheck, true)
      seen++
    }
  }
  assert.ok(seen >= 1, 'static preset has a coding-focus row')
  const { deriveCodingPreset } = await import('../preset-derive.js')
  const derived = deriveCodingPreset(structuredClone(staticP), structuredClone(staticP))
  let derivedSeen = 0
  for (const row of derived.preset.plugins || []) {
    if (row.id === 'coding-focus' || row.name === 'dsh-coding-token/focus') {
      assert.equal(row.config?.loopCheck, true)
      derivedSeen++
    }
  }
  assert.ok(derivedSeen >= 1, 'derived preset keeps loopCheck enabled')
  const { loopCheckDefaultOfPreset } = await import('../preset-runtime.js')
  assert.equal(loopCheckDefaultOfPreset(staticP), true)
  assert.equal(loopCheckDefaultOfPreset(derived.preset), true)
  assert.equal(loopCheckDefaultOfPreset({ plugins: [{ id: 'coding-focus', config: { loopCheck: false } }] }), false)
})

test('preset default ON fires with no explicit action; a session can turn it OFF and back ON', () => {
  const m = fakeCtx(); apply(m.ctx, { loopCheck: true, loopCheckCooldown: 0 })
  const spec = m.calls.contexts.find(c => c.name === 'coding:loop-check-fact')
  const sess = { id: 'preset-default-on' }; const ctxObj = ctxObjFor(sess)
  emit(m, sess, { type: 'turn/start' })
  for (let i = 0; i < 6; i++) emit(m, sess, dispatch('grep', { pattern: 'g_fault', path: 'Core/motor.c' }))
  assert.ok(spec.text(ctxObj).includes('[loop-check]'), 'preset default ON injects without an explicit toggle')
  setLoopCheckEnabled(sess, false)
  assert.equal(spec.text(ctxObj), '', 'explicit OFF beats the preset default immediately')
  emit(m, sess, { type: 'turn/start' })
  for (let i = 0; i < 8; i++) emit(m, sess, dispatch('grep', { pattern: 'g_fault', path: 'Core/motor.c' }))
  assert.equal(spec.text(ctxObj), '', 'explicitly disabled session stays silent')
  setLoopCheckEnabled(sess, true)
  emit(m, sess, { type: 'turn/start' })
  for (let i = 0; i < 6; i++) emit(m, sess, dispatch('grep', { pattern: 'g_fault', path: 'Core/motor.c' }))
  assert.ok(spec.text(ctxObj).includes('[loop-check]'), 'explicit ON restores the reminder')
})

test('package.json files includes loop-check.js and loop-check-state.js for npm packaging', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.ok(pkg.files.includes('loop-check.js'))
  assert.ok(pkg.files.includes('loop-check-state.js'))
})

test('enabled loopCheck fires on repeated identical calls with frozen digit-free text and clears at turn end', () => {
  const m = fakeCtx(); apply(m.ctx, { loopCheck: true, loopCheckCooldown: 0 })
  const spec = m.calls.contexts.find(c => c.name === 'coding:loop-check-fact')
  assert.ok(spec)
  const sess = { id: 's-on' }; const ctxObj = ctxObjFor(sess)
  emit(m, sess, { type: 'turn/start' })
  assert.equal(spec.text(ctxObj), '')
  for (let i = 0; i < 6; i++) emit(m, sess, dispatch('grep', { pattern: 'g_fault', path: 'Core/motor.c' }))
  const t1 = spec.text(ctxObj)
  assert.ok(t1.length > 10)
  assert.ok(!/\d/.test(t1), 'frozen text should not contain digits')
  emit(m, sess, dispatch('grep', { pattern: 'other', path: 'Core/other.c' }))
  assert.equal(spec.text(ctxObj), t1)
  emit(m, sess, { type: 'turn/end' })
  assert.equal(spec.text(ctxObj), '')
})

test('enabled loopCheck does not flag non-overlapping deep reads or edits interleaved with retries', () => {
  const m = fakeCtx(); apply(m.ctx, { loopCheck: true, loopCheckCooldown: 0 })
  const sess = { id: 's-deep' }; const ctxObj = ctxObjFor(sess)
  const text = findText(m)
  emit(m, sess, { type: 'turn/start' })
  for (let i = 0; i < 12; i++) emit(m, sess, dispatch('read', { file_path: 'Core/main.c', offset: 100 + i * 300, limit: 120 }))
  assert.equal(text(ctxObj), '')
  emit(m, sess, { type: 'turn/start' })
  for (let i = 0; i < 3; i++) emit(m, sess, dispatch('read', { file_path: 'a.c', offset: 10, limit: 50 }))
  emit(m, sess, dispatch('edit', { file_path: 'a.c' }))
  for (let i = 0; i < 4; i++) emit(m, sess, dispatch('read', { file_path: 'a.c', offset: 10, limit: 50 }))
  assert.equal(text(ctxObj), '')
})

test('loop-check hooks fail open on malformed session events', () => {
  const m = fakeCtx(); apply(m.ctx, { loopCheck: true })
  for (const c of m.calls.on) if (c.event === 'session/event') {
    assert.doesNotThrow(() => c.listener(null, null))
    assert.doesNotThrow(() => c.listener(null, { type: 'tool/ptc-dispatch', data: null }))
  }
  const spec = m.calls.contexts.find(c => c.name === 'coding:loop-check-fact')
  assert.doesNotThrow(() => spec.text(null))
  assert.doesNotThrow(() => spec.text({}))
})
