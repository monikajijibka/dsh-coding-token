import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { checkUpstreamContract, collectOfficialModules, sha256 } from '../upstream-contract.js'
import { ALLOW_TOOLS, HIDDEN_PER_AGENT_TOOLS } from '../tool-policy.js'
import { HIDE_SECTIONS } from '../focus.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = rel => readFileSync(join(root, rel), 'utf8')
const staticPreset = JSON.parse(read('presets/coding-static.json'))
const compat = JSON.parse(read('compatibility.json'))
const ptcText = read(compat.snapshots.ptc.path)
const baseText = read(compat.snapshots.base.path)
const surfaceText = read(compat.snapshots.surface.path)
const surface = JSON.parse(surfaceText)

function run(overrides = {}) {
  return checkUpstreamContract({ staticPreset, ptcText, baseText, surface, surfaceText, compat, ...overrides })
}

function surfaceVariant(mutator) {
  const next = JSON.parse(surfaceText)
  mutator(next)
  const text = JSON.stringify(next, null, 2) + '\n'
  const nextCompat = JSON.parse(JSON.stringify(compat))
  nextCompat.snapshots.surface.sha256 = sha256(text)
  return { surface: next, surfaceText: text, compat: nextCompat }
}

test('upstream contract: v7.19 repository matches 0.4.0-rc.1 upstream + positive tool policy without residual warnings', () => {
  const r = run()
  assert.equal(r.ok, true, r.errors.join('\n'))
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.warnings, [], 'the three historical leaks must all be handled by the new policy')
  assert.equal(r.stats.knownOfficialTools, 72)
  assert.equal(r.stats.allowTools, 29, 'v7.40 added the three host session-reading tools')
  assert.equal(r.stats.hiddenPerAgentTools, 1)
  assert.equal(r.stats.observedVisibleTools, 28)
  assert.equal(r.stats.expectedVisibleToolsWindows, 25)
  assert.equal(r.stats.officialSections, 19)
  assert.equal(r.stats.hiddenSections, 7)
  assert.equal(compat.mode, 'derived')
  assert.equal(compat.snapshots.ptc.sha256, sha256(ptcText))
  assert.equal(compat.snapshots.base.sha256, sha256(baseText))
  assert.equal(compat.snapshots.surface.sha256, sha256(surfaceText))
  assert.equal(compat.snapshots.staticCoding.sha256, sha256(read('presets/coding-static.json')))
  // The three v7.17 leaks: cua_run_code is hidden per-agent; stm32_wave* are filtered by the positive allow list.
  assert.ok(HIDDEN_PER_AGENT_TOOLS.includes('cua_run_code'))
  assert.ok(!ALLOW_TOOLS.includes('cua_run_code'))
  assert.ok(!ALLOW_TOOLS.includes('stm32_wave'))
  assert.ok(!ALLOW_TOOLS.includes('stm32_wave_action'))
  assert.deepEqual([...surface.knownLegacyLeaks].sort(), ['cua_run_code', 'stm32_wave', 'stm32_wave_action'])
})

test('upstream contract: the static fallback referencing a nonexistent official module fails', () => {
  const broken = JSON.parse(JSON.stringify(staticPreset))
  const web = broken.plugins.find(row => row.name === '@deepseek-ai/dsh-tool-web')
  assert.ok(web)
  web.name = '@deepseek-ai/dsh-tool-imaginary'
  const r = run({ staticPreset: broken })
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('presets/coding-static.json references official module "@deepseek-ai/dsh-tool-imaginary" not found')), 'missing module must be an error')
})

test('upstream contract: snapshot hash drift and verifiedUpstream mismatch fail', () => {
  const drifted = JSON.parse(JSON.stringify(compat))
  drifted.snapshots.base.sha256 = '0'.repeat(64)
  drifted.verifiedUpstream = '0.3.0-rc.3'
  const r = run({ compat: drifted })
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('snapshot hash mismatch for base')))
  assert.ok(r.errors.some(e => e.includes('verifiedUpstream mismatch')))
})

test('upstream contract: a new unclassified official tool fails; changing allow/hidden policy drifts classification', () => {
  let v = surfaceVariant(s => { s.knownOfficialTools.push('new_shiny_official_tool') })
  let r = run(v)
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('does not classify official tool "new_shiny_official_tool"')))

  // Unmasking plugin_market (or any filtered official tool) changes its expected handling from filtered to allowed.
  r = run({ allowTools: [...ALLOW_TOOLS, 'plugin_market'] })
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('drift for official tool "plugin_market"') && e.includes('allowed')))

  // cua_run_code cannot be both allowed and hidden per-agent.
  r = run({ allowTools: [...ALLOW_TOOLS, 'cua_run_code'] })
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('tool "cua_run_code" cannot be both allowed and hidden-per-agent')))
  // Dropping it from hiddenPerAgentTools makes it merely filtered, drifting from the recorded hidden-per-agent class.
  r = run({ hiddenPerAgentTools: [] })
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('drift for official tool "cua_run_code"') && e.includes('filtered')))
})

test('upstream contract: allowing a historical third-party leak again or changing the expected Windows surface fails', () => {
  let r = run({ allowTools: [...ALLOW_TOOLS, 'stm32_wave'] })
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('historical Coding leak "stm32_wave" is allowed again')))
  assert.ok(r.errors.some(e => e.includes('expectedVisibleToolsWindows drift')))

  const v = surfaceVariant(s => { s.expectedVisibleToolsWindows = s.expectedVisibleToolsWindows.filter(t => t !== 'web_search') })
  r = run(v)
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('expectedVisibleToolsWindows drift')))
})

test('upstream contract: unknown hidden section fails; unhiding timeline:planning drifts; unclassified official section fails', () => {
  let r = run({ hideSections: [...HIDE_SECTIONS, { name: 'unknown-vendor:new-section', order: 1 }] })
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('HIDE_SECTIONS names "unknown-vendor:new-section"')))
  r = run({ hideSections: HIDE_SECTIONS.filter(s => s.name !== 'timeline:planning') })
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('drift for official section "timeline:planning"') && e.includes('visible')))
  const v = surfaceVariant(s => { s.knownOfficialSections.push('new:official-section') })
  r = run(v)
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('does not classify official section "new:official-section"')))
})

test('upstream contract: recorded residual visible tools produce warnings; collectOfficialModules reads preset objects and YAML', () => {
  const v = surfaceVariant(s => { s.knownResidualVisibleTools.push('legacy_leak_tool') })
  const r = run(v)
  assert.equal(r.ok, true, r.errors.join('\n'))
  assert.ok(r.warnings.some(w => w.includes('legacy_leak_tool')))
  const mods = [...collectOfficialModules(staticPreset)].sort()
  assert.ok(mods.includes('@deepseek-ai/dsh-tool-web') && !mods.some(name => name.startsWith('dsh-coding-token')))
  assert.deepEqual([...collectOfficialModules("- insert:\n  - id: a\n    name: '@deepseek-ai/dsh-tool-web'\n    config:\n      name: Coding\n  - id: b\n    name: 'dsh-coding-token/focus'\n")], ['@deepseek-ai/dsh-tool-web'])
})
