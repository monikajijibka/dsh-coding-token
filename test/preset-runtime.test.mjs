import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { checkBeforeResolve, startCodingPresetPublisher } from '../preset-runtime.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const staticPreset = JSON.parse(readFileSync(join(root, 'presets/coding-static.json'), 'utf8'))
const official = JSON.parse(readFileSync(join(root, 'test/fixtures/upstream/ptc-preset.json'), 'utf8'))
const parseJson = text => JSON.parse(text)
const flat = (rows, parent = '') => {
  const out = []
  for (const row of rows ?? []) {
    const id = parent ? parent + '/' + row.id : row.id
    out.push({ id, row })
    if (row.group && Array.isArray(row.config)) out.push(...flat(row.config, id))
  }
  return out
}

function fakeRegistry() {
  const state = { content: JSON.stringify(official), failNextRegister: false, registrations: [], active: null, resolveCalls: [] }
  const registry = {
    defaultId: 'ptc',
    async readDocument(id) {
      if (id !== 'ptc') throw new Error('unexpected document ' + id)
      if (state.content === undefined) throw new Error('official ptc not registered yet')
      return { content: state.content, name: 'PTC', description: 'official' }
    },
    async register(definition) {
      if (state.failNextRegister) { state.failNextRegister = false; throw new Error('simulated mount failure') }
      const record = { definition, active: true }
      state.registrations.push(record)
      state.active = record
      return async () => { record.active = false; if (state.active === record) state.active = null }
    },
    async resolve(id) {
      state.resolveCalls.push(id)
      return { id: id ?? registry.defaultId, active: state.active?.definition ?? null }
    },
  }
  return { registry, state }
}

function fakeCtx(registry) {
  const events = {}
  const cleanups = []
  const logs = []
  const ctx = {
    agentPresets: registry,
    logger: {
      info: (...args) => logs.push(['info', args.join(' ')]),
      warn: (...args) => logs.push(['warn', args.join(' ')]),
      error: (...args) => logs.push(['error', args.join(' ')]),
    },
    on(event, listener) { (events[event] ??= []).push(listener); return () => { events[event] = events[event].filter(l => l !== listener) } },
    effect(fn) { const cleanup = fn(); cleanups.push(cleanup); return cleanup },
    events,
    cleanups,
    logs,
  }
  return ctx
}

test('publisher derives Coding from the live official declaration and refreshes on change before resolve', async () => {
  const { registry, state } = fakeRegistry()
  const ctx = fakeCtx(registry)
  const originalResolve = registry.resolve
  const handle = startCodingPresetPublisher(ctx, { staticPreset, parsePresetPatch: parseJson })
  await handle.published
  assert.equal(handle.source, 'live-official-ptc')
  assert.ok(ctx.logs.some(([kind, text]) => kind === 'info' && text.includes('Coding preset published (source=live-official-ptc') && text.includes('upstreamRows=31') && text.includes('derivedRows=24') && text.includes('excluded=7') && text.includes('tool-registry-ptc')), 'success info log must carry source and derivation summary')
  const first = state.active.definition
  assert.equal(first.id, 'coding')
  assert.equal(first.name, 'Coding')
  const rows = flat(first.plugins)
  const persona = rows.find(entry => entry.id === 'persona').row
  assert.equal(persona.config.prefix, staticPreset.plugins.find(row => row.id === 'persona').config.prefix)
  assert.equal(rows.find(entry => entry.id === 'tool-registry-ptc').row.name, 'dsh-coding-token/tool-registry')
  assert.ok(rows.some(entry => entry.id === 'coding-focus'))
  assert.ok(!rows.some(entry => entry.row?.name === '@deepseek-ai/dsh-tool-schedule'), 'excluded rows are not in the derived preset')
  assert.ok(Object.hasOwn(registry, 'resolve'), 'resolve is wrapped')
  assert.notEqual(registry.resolve, originalResolve)

  // New official row appears in the live document: resolving a Coding conversation refreshes first.
  const changed = structuredClone(official)
  changed.plugins.push({ id: 'live-update-two', name: '@deepseek-ai/dsh-live-update-two', config: { v: 2 } })
  state.content = JSON.stringify(changed)
  const resolved = await registry.resolve('coding')
  assert.equal(handle.source, 'live-official-ptc')
  assert.equal(ctx.logs.filter(([kind, text]) => kind === 'info' && text.includes('source=live-official-ptc')).length, 2, 'refresh publishes a fresh success log')
  assert.equal(state.registrations.length, 2)
  assert.equal(state.registrations[0].active, false, 'old registration released after successful swap')
  assert.equal(state.registrations[1].active, true)
  assert.ok(flat(resolved.active.plugins).some(entry => entry.id === 'live-update-two'), 'new conversation sees the refreshed upstream row')
  await handle.dispose()
  assert.equal(state.active, null, 'dispose unregisters the active preset')
})

test('publisher falls back to the bundled static snapshot when the official declaration is unavailable, then derives once it appears', async () => {
  const { registry, state } = fakeRegistry()
  state.content = undefined
  const ctx = fakeCtx(registry)
  const handle = startCodingPresetPublisher(ctx, { staticPreset, parsePresetPatch: parseJson })
  await handle.published
  assert.equal(handle.source, 'static-fallback')
  assert.deepEqual(state.active.definition, staticPreset)
  assert.ok(ctx.logs.some(([kind, text]) => kind === 'warn' && text.includes('live official PTC declaration unavailable')))
  assert.ok(ctx.logs.some(([kind, text]) => kind === 'warn' && text.includes('using bundled static Coding snapshot')))
  assert.ok(ctx.logs.some(([kind, text]) => kind === 'info' && text.includes('Coding preset published (source=static-fallback') && text.includes('reason=')), 'fallback publication logs its source and reason')

  // The declaration becomes readable: the next Coding resolve checks and re-derives.
  const afterFallback = structuredClone(official)
  afterFallback.plugins.push({ id: 'after-fallback-row', name: '@deepseek-ai/dsh-after-fallback', config: {} })
  state.content = JSON.stringify(afterFallback)
  const resolved = await registry.resolve('coding')
  assert.equal(handle.source, 'live-official-ptc')
  assert.equal(state.registrations.length, 2)
  assert.equal(state.registrations[0].active, false)
  assert.equal(flat(resolved.active.plugins).find(entry => entry.id === 'persona').row.config.prefix, staticPreset.plugins.find(row => row.id === 'persona').config.prefix)
  assert.notDeepEqual(resolved.active, staticPreset)
  assert.ok(flat(resolved.active.plugins).some(entry => entry.id === 'after-fallback-row'), 'live-derived preset is active, not the static fallback')
  assert.ok(ctx.logs.some(([kind, text]) => kind === 'info' && text.includes('source=live-official-ptc')), 'live publication after fallback is logged')
  await handle.dispose()
})

test('first-run derived registration failure falls back to the static snapshot; a later update failure keeps the last good derived preset', async () => {
  {
    const { registry, state } = fakeRegistry()
    state.failNextRegister = true
    const ctx = fakeCtx(registry)
    const handle = startCodingPresetPublisher(ctx, { staticPreset, parsePresetPatch: parseJson })
    await handle.published
    assert.equal(handle.source, 'static-fallback')
    assert.deepEqual(state.active.definition, staticPreset)
    assert.ok(ctx.logs.some(([kind, text]) => kind === 'warn' && text.includes('derived Coding preset registration failed') && text.includes('using bundled static Coding snapshot')))
    assert.ok(ctx.logs.some(([kind, text]) => kind === 'info' && text.includes('source=static-fallback') && text.includes('reason=simulated mount failure')), 'registration-failure fallback logs source and reason')
    await handle.dispose()
  }
  {
    const { registry, state } = fakeRegistry()
    const ctx = fakeCtx(registry)
    const handle = startCodingPresetPublisher(ctx, { staticPreset, parsePresetPatch: parseJson })
    await handle.published
    const good = state.active.definition
    assert.equal(handle.source, 'live-official-ptc')
    const changed = structuredClone(official)
    changed.plugins.push({ id: 'broken-update', name: '@deepseek-ai/dsh-broken-update', config: {} })
    state.content = JSON.stringify(changed)
    state.failNextRegister = true
    const resolved = await registry.resolve('coding')
    assert.equal(handle.source, 'last-good')
    assert.deepEqual(resolved.active, good, 'the previous good derived definition is restored and still served')
    assert.equal(state.registrations.length, 2, 'one initial registration + one restored registration; failed swap not recorded')
    assert.equal(state.registrations[0].active, false)
    assert.equal(state.registrations[1].active, true)
    assert.ok(ctx.logs.some(([kind, text]) => kind === 'warn' && text.includes('kept the last good Coding preset')))
    assert.ok(ctx.logs.some(([kind, text]) => kind === 'info' && text.includes('Coding preset published (source=last-good') && text.includes('kept previous last-good definition')), 'last-good publication logs its source')
    assert.ok(!flat(resolved.active.plugins).some(entry => entry.id === 'broken-update'))
    await handle.dispose()
  }
})

test('dispose restores the original resolve and is idempotent; loader/volatile-update triggers a check', async () => {
  const { registry, state } = fakeRegistry()
  const ctx = fakeCtx(registry)
  const originalResolve = registry.resolve
  const handle = startCodingPresetPublisher(ctx, { staticPreset, parsePresetPatch: parseJson })
  await handle.published
  assert.notEqual(registry.resolve, originalResolve)
  assert.equal(typeof ctx.events['loader/volatile-update']?.[0], 'function')
  const changed = structuredClone(official)
  changed.plugins.push({ id: 'volatile-update-row', name: '@deepseek-ai/dsh-volatile-update', config: {} })
  state.content = JSON.stringify(changed)
  ctx.events['loader/volatile-update'][0]()
  await handle.detect()
  assert.ok(state.active.definition.plugins.some(row => row.id === 'volatile-update-row'))
  await handle.dispose()
  assert.equal(registry.resolve, originalResolve, 'resolve is restored on dispose')
  await handle.dispose()
  assert.equal(state.active, null)
})

test('checkBeforeResolve bounds the check time, ignores check failures, only runs for configured ids, and restores', async () => {
  const calls = []
  const registry = { defaultId: 'ptc', async resolve(id) { calls.push(id); return 'resolved:' + (id ?? 'ptc') } }
  const original = registry.resolve
  let checks = 0
  const restore = checkBeforeResolve(registry, async () => {
    checks += 1
    if (checks === 1) await new Promise(() => {}) // never resolves
    throw new Error('check failure must be ignored')
  }, { ids: ['coding'], timeoutMs: 25 })
  const started = Date.now()
  assert.equal(await registry.resolve('coding'), 'resolved:coding')
  assert.ok(Date.now() - started < 1000, 'never-resolving check must be bounded by timeoutMs')
  assert.equal(checks, 1)
  assert.equal(await registry.resolve('coding'), 'resolved:coding')
  assert.equal(checks, 2)
  assert.equal(await registry.resolve('other'), 'resolved:other')
  assert.equal(checks, 2, 'unrelated preset ids do not trigger the check')
  assert.equal(await registry.resolve(undefined), 'resolved:ptc')
  assert.equal(checks, 2, 'default ptc is not the Coding preset')
  restore()
  assert.equal(registry.resolve, original)
})
