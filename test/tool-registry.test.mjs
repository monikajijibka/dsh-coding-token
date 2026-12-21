import test from 'node:test'
import assert from 'node:assert/strict'
import { createFilteredRegistryClass, installFilteredRegistry, name, inject } from '../tool-registry.js'
import { allowedToolsForPlatform } from '../tool-policy.js'

class FakeBase {
  constructor(ctx, options) { this.ctx = ctx; this.options = options; this.mounted = false }
  bindings(scope, toolStep) {
    // A deliberately unfiltered host view: inherited coding tools + per-agent cua_run_code + third-party leaks.
    return [{ name: 'read' }, { name: 'web_search' }, { name: 'cua_run_code' }, { name: 'stm32_wave' }, { name: 'stm32_wave_action' }, { name: 'plugin_market' }]
  }
  sdkNames(scope, toolStep) { return this.bindings(scope, toolStep).map(d => d.name) }
  mountRoot() { this.mounted = true; return () => { this.mounted = false } }
}

test('tool-registry exports the filtered root plugin metadata', () => {
  assert.equal(name, 'coding-ptc-root')
  assert.deepEqual(inject, ['tools', 'systemPrompt', 'ptcRuntime'])
})

test('filtered PTC root exposes only the positive allow list and drops cua_run_code from program bindings/SDK', () => {
  const Registry = createFilteredRegistryClass(FakeBase, allowedToolsForPlatform('win32'))
  const root = new Registry({}, { name: 'run_code', config: {}, host: 'bound' })
  const names = root.bindings('agent')
  assert.deepEqual(names.map(d => d.name), ['read', 'web_search'])
  assert.deepEqual(root.sdkNames('agent'), ['read', 'web_search'])
  assert.ok(!names.some(d => d.name === 'cua_run_code'), 'per-agent cua_run_code must be filtered')
  assert.ok(!names.some(d => d.name === 'stm32_wave' || d.name === 'stm32_wave_action'), 'third-party STM32 tools must be filtered')
  assert.ok(!names.some(d => d.name === 'plugin_market'), 'filtered official tools must be filtered')
  // Base method still works; the filter is non-mutating and applies to every scope/step.
  assert.equal(FakeBase.prototype.bindings.call(root, 'agent').length, 6)
  assert.deepEqual(root.bindings('agent', {}).map(d => d.name), ['read', 'web_search'])
  assert.throws(() => createFilteredRegistryClass(null), /must be a class/)
})

test('filtered PTC root can use a custom allow list (platform bash vs pwsh handled by caller)', () => {
  const Registry = createFilteredRegistryClass(FakeBase, ['read'])
  const root = new Registry({}, {})
  assert.deepEqual(root.bindings('agent').map(d => d.name), ['read'])
})

test('installFilteredRegistry mounts the filtered subclass with the official constructor options', () => {
  const mounted = []
  class RecordingBase extends FakeBase {
    mountRoot() { mounted.push({ options: this.options, names: this.bindings('agent').map(d => d.name) }); return () => {} }
  }
  const ctx = { logger: { warn() {} } }
  const result = installFilteredRegistry(ctx, {}, { PtcToolRegistry: RecordingBase }, ['read', 'web_search'])
  assert.equal(result.mode, 'filtered')
  assert.equal(mounted.length, 1)
  assert.equal(mounted[0].options.name, 'run_code')
  assert.equal(mounted[0].options.host, 'bound')
  assert.deepEqual(mounted[0].names, ['read', 'web_search'])
  assert.ok(result.root instanceof RecordingBase)
})

test('installFilteredRegistry fails closed when the module has no compatible registry class', () => {
  let called = 0
  const ctx = { logger: { warn() {} } }
  const officialOnly = { apply(ctxArg) { called += 1 } }
  assert.throws(
    () => installFilteredRegistry(ctx, { keep: true }, officialOnly),
    /no compatible PtcToolRegistry; refusing to install an unfiltered PTC root/,
  )
  assert.equal(called, 0, 'the unfiltered official apply must never run')
  assert.throws(
    () => installFilteredRegistry(ctx, {}, {}),
    /no compatible PtcToolRegistry; refusing to install an unfiltered PTC root/,
  )
})

test('filtered PTC root fails closed when the host bindings API returns a non-array', () => {
  class BrokenBase extends FakeBase {
    bindings() { return { name: 'cua_run_code' } }
  }
  const Registry = createFilteredRegistryClass(BrokenBase, ['read'])
  const root = new Registry({}, {})
  assert.throws(
    () => root.bindings('agent'),
    /bindings\(\) must return an array; refusing to expose an unfiltered PTC surface/,
  )
})
