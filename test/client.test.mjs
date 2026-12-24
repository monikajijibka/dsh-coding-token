import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import vm from 'node:vm'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, '..', 'client.js'), 'utf8')

/** Load client.js in a sandbox with a fake module loader and a fake React. */
function loadClient() {
  let loaded
  const React = {
    createElement(type, props, ...children) { return { type, props: props ?? {}, children } },
  }
  const logs = []
  const sandbox = {
    console: {
      log: (...a) => logs.push(['log', a]),
      warn: (...a) => logs.push(['warn', a]),
      error: (...a) => logs.push(['error', a]),
    },
    window: {
      __ModuleLoader__: {
        load(entry) { loaded = entry },
      },
    },
  }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  assert.ok(loaded, 'client.js must call __ModuleLoader__.load')
  assert.equal(loaded.id, 'dsh-coding-token')
  const exports = loaded.factory((id) => {
    if (id === 'react') return React
    throw new Error('unexpected require ' + id)
  })
  return { exports, React, logs }
}

test('client module registers a session-panel section and locale dictionaries', () => {
  const { exports } = loadClient()
  assert.deepEqual(Array.from(exports.inject), ['slots', 'locale'])
  const registered = { sections: [], locales: [] }
  const ctx = {
    effect(fn) { return fn() },
    locale: {
      register(ns, dicts) { registered.locales.push({ ns, dicts }); return () => {} },
      bind(ns) { return (key) => ns + ':' + key },
    },
    slots: {
      inject(name, fn) { return fn() },
      register(options, component) {
        registered.sections.push({ options, component })
        return () => {}
      },
    },
  }
  exports.apply(ctx)
  assert.equal(registered.locales.length, 1)
  assert.equal(registered.locales[0].ns, 'codingTokens')
  assert.equal(registered.locales[0].dicts.zh['section.title'], 'Token 用量')
  assert.equal(registered.locales[0].dicts.en['section.title'], 'Token usage')
  assert.equal(registered.sections.length, 1)
  const { options, component } = registered.sections[0]
  assert.equal(options.name, 'conversation.session.panel.section')
  assert.equal(options.id, 'coding-token')
  assert.equal(typeof options.label, 'function')
  assert.equal(options.label(), 'codingTokens:section.title')
  assert.equal(typeof component, 'function')
})

test('TokenSection renders rows for a populated projection and nothing when empty', () => {
  const { exports, React } = loadClient()
  let captured
  const ctx = {
    effect(fn) { return fn() },
    locale: {
      register() { return () => {} },
      bind(ns) { return (key) => key },
    },
    slots: {
      inject(name, fn) { return fn() },
      register(options, component) { captured = component; return () => {} },
    },
  }
  exports.apply(ctx)
  const view = {
    usageCalls: 2, turns: 1, inputTokens: 1000, outputTokens: 50, cacheReadTokens: 3000,
    cacheWriteTokens: 0, reasoningTokens: 0, promptTokens: 4000, totalTokens: 4050,
    cacheHitRate: 0.75, toolCalls: 3, toolErrors: 1, prunedResults: 1,
    tools: [{ name: 'read_file', calls: 2, errors: 0 }, { name: 'pwsh', calls: 1, errors: 1 }],
    hints: ['缓存命中率偏低：尽量保持前缀稳定。'],
  }
  const props = { t: (k) => k, useProjection: (key) => key === 'agentPreset' ? 'coding' : view }
  const tree = captured(props)
  assert.ok(tree, 'should render a tree')
  const json = JSON.stringify(tree)
  assert.match(json, /4\.1k|4k|4050|4\.0k/) // total shown
  assert.match(json, /75%/) // cache hit
  assert.match(json, /read_file/)
  assert.match(json, /usage\.tools/)
  // empty token projection -> section still renders the loop-check switch (with no usage rows)
  const emptyTree = captured({ t: (k) => k, useProjection: (key) => key === 'codingLoopCheck' ? { enabled: false, toggles: 0 } : key === 'agentPreset' ? 'coding' : undefined })
  assert.ok(emptyTree, 'section stays visible for the loop-check switch even without token usage')
  const flat = (emptyTree.children || []).flat(Infinity)
  const loopChild = flat.find(ch => ch && ch.props && ch.props.key === 'loop-check')
  assert.ok(loopChild && typeof loopChild.type === 'function', 'loop-check switch element is rendered')
})

test('client registration failure is a documented console-only degradation: caught, logged, panel not registered', () => {
  const { exports, logs } = loadClient()
  let attempts = 0
  const ctx = {
    effect(fn) { return fn() },
    locale: { register() { return () => {} }, bind() { return (k) => k } },
    slots: { inject(name, fn) { return fn() }, register() { attempts++; throw new Error('boom') } },
  }
  assert.doesNotThrow(() => exports.apply(ctx), 'must not break the module loader')
  assert.equal(attempts, 1, 'registration was attempted and failed')
  assert.ok(logs.some(([level]) => level === 'error'), 'failure logged at error level (DevTools console only)')
  // panel stays absent and the user UI shows nothing: documented console-only degradation
})
