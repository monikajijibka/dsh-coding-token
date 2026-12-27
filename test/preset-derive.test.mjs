import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { deriveCodingPreset, EXCLUDED_IDS, EXCLUDED_MODULES } from '../preset-derive.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const readJson = rel => JSON.parse(readFileSync(join(root, rel), 'utf8'))
const official = readJson('test/fixtures/upstream/ptc-preset.json')
const staticPreset = readJson('presets/coding-static.json')
const clone = value => structuredClone(value)

function flat(rows, parent = '') {
  const out = []
  for (const row of rows ?? []) {
    const id = parent ? parent + '/' + row.id : row.id
    out.push({ id, row })
    if (row.group && Array.isArray(row.config)) out.push(...flat(row.config, id))
  }
  return out
}
const byId = (plugins, id) => flat(plugins).find(entry => entry.id === id)?.row
const byName = (plugins, moduleName) => flat(plugins).find(entry => entry.row?.name === moduleName)?.row

test('deriveCodingPreset inherits the official declaration: non-owned rows, renames, configs and new rows follow upstream', () => {
  const inputBefore = JSON.stringify(official)
  const upstream = clone(official)
  // A new official row, a renamed official module, and a changed official config must all be inherited.
  upstream.plugins.push({ id: 'brand-new-official', name: '@deepseek-ai/dsh-brand-new', config: { mode: 'new' } })
  const web = upstream.plugins.find(row => row.id === 'tool-web')
  web.name = '@deepseek-ai/dsh-tool-web-renamed'
  web.config.searchTimeoutMs = 12345
  const { preset, report } = deriveCodingPreset(upstream, staticPreset)
  assert.equal(JSON.stringify(official), inputBefore, 'official fixture must not be mutated')
  assert.equal(preset.id, 'coding')
  assert.equal(preset.name, 'Coding')
  assert.equal(preset.order, staticPreset.order)
  assert.equal(byId(preset.plugins, 'brand-new-official').config.mode, 'new', 'new official rows are inherited')
  const renamedWeb = preset.plugins.find(row => row.id === 'tool-web')
  assert.equal(renamedWeb.name, '@deepseek-ai/dsh-tool-web-renamed', 'renamed official module name is kept')
  assert.equal(renamedWeb.config.searchTimeoutMs, 12345, 'changed official config is inherited')
  assert.equal(byId(preset.plugins, 'agent-instructions').name, '@deepseek-ai/dsh-agent-instructions')
  assert.ok(byId(preset.plugins, 'time-context'), 'ordinary official row inherited')
  assert.ok(byId(preset.plugins, 'tool-subagent'), 'top-level subagent rows inherited')
  assert.equal(report.source, 'official')
  assert.ok(report.derivedRows > report.excluded.length)
})

test('deriveCodingPreset applies the Coding-owned rows and excludes schedule/goal/plan/workflow/document/plugin-market rows', () => {
  const { preset, report } = deriveCodingPreset(official, staticPreset)
  const all = flat(preset.plugins)
  for (const id of EXCLUDED_IDS) {
    assert.ok(!all.some(entry => entry.id === id), 'excluded id must be absent: ' + id)
  }
  for (const mod of EXCLUDED_MODULES) {
    assert.ok(!all.some(entry => entry.row?.name === mod), 'excluded module must be absent: ' + mod)
  }
  assert.ok(report.excluded.some(entry => entry.startsWith('planning')))
  assert.ok(report.excluded.some(entry => entry.startsWith('tool-schedule')))

  // persona: official module/name kept, prefix replaced with Coding's
  const persona = preset.plugins.find(row => row.id === 'persona')
  assert.equal(persona.name, '@deepseek-ai/dsh-persona')
  assert.equal(persona.config.prefix, staticPreset.plugins.find(row => row.id === 'persona').config.prefix)
  assert.match(persona.config.prefix, /Output budget/)

  // skill-filesystem: official dirs kept, Coding dir appended once
  const skill = byName(preset.plugins, '@deepseek-ai/dsh-skill-filesystem')
  const dirs = skill.config.customSkillDirs
  assert.ok(Array.isArray(dirs) && dirs.length === 2)
  assert.ok(dirs[0].__jsExpr.includes("resolve('@deepseek-ai/dsh-agent-preset/package.json')"), 'official skills dir retained')
  assert.ok(dirs[1].__jsExpr.includes("resolve('dsh-coding-token/package.json')"), 'Coding bundled skills dir appended')
  assert.ok(dirs[0].__jsExpr.startsWith('process.getBuiltinModule'), '!!js expression stays as a plain __jsExpr node for the host loader')

  // compaction pruner thresholds are the Coding values; the compaction group and its other rows are inherited
  const pruner = byId(preset.plugins, 'compaction/tool-result-pruner')
  assert.deepEqual(pruner.config, { thresholdChars: 4096, headChars: 2048, tailChars: 512 })
  assert.ok(byId(preset.plugins, 'compaction/compaction-basic'))
  assert.ok(byId(preset.plugins, 'compaction/command-compact'))

  // subagent-control: official interrupt:false is removed so interrupt_agent is available
  const control = byId(preset.plugins, 'tool-subagent-control')
  assert.ok(!control.config || control.config.interrupt !== false)
  // tool-registry-ptc becomes the filtered Coding root in place
  const registry = preset.plugins.find(row => row.id === 'tool-registry-ptc')
  assert.equal(registry.name, 'dsh-coding-token/tool-registry')
  // coding-focus is appended with its config
  const focus = byId(preset.plugins, 'coding-focus')
  assert.equal(focus.name, 'dsh-coding-token/focus')
  assert.deepEqual(focus.config, { maxOutputTokens: 32768, progressEverySteps: 5, loopCheck: true })
  assert.equal(preset.plugins[preset.plugins.length - 1].id, 'coding-focus')
})

test('deriveCodingPreset excludes renamed rows by module name and keeps official adds/renames elsewhere', () => {
  const upstream = clone(official)
  const schedule = upstream.plugins.find(row => row.id === 'tool-schedule')
  schedule.id = 'tool-schedule-v2'
  schedule.name = '@deepseek-ai/dsh-tool-schedule'
  const { preset, report } = deriveCodingPreset(upstream, staticPreset)
  assert.ok(!flat(preset.plugins).some(entry => entry.row?.name === '@deepseek-ai/dsh-tool-schedule'), 'module-name exclusion must still drop renamed row')
  assert.ok(report.excluded.some(entry => entry.startsWith('tool-schedule-v2')))

  // Legacy upstream layout: workflow rows nested under a delegation group must still be excluded.
  const legacy = clone(official)
  legacy.plugins.push({
    id: 'delegation', name: 'cordis:group', group: true,
    config: [
      { id: 'tool-subagent-control', name: '@deepseek-ai/dsh-tool-subagent-control' },
      { id: 'workflow-ptc', name: '@deepseek-ai/dsh-workflow-ptc' },
      { id: 'tool-workflow', name: '@deepseek-ai/dsh-tool-workflow' },
    ],
  })
  const legacyOut = deriveCodingPreset(legacy, staticPreset)
  assert.ok(!flat(legacyOut.preset.plugins).some(entry => entry.row?.name === '@deepseek-ai/dsh-workflow-ptc'))
  assert.ok(!flat(legacyOut.preset.plugins).some(entry => entry.row?.name === '@deepseek-ai/dsh-tool-workflow'))
  assert.ok(legacyOut.report.excluded.some(entry => entry.startsWith('delegation/workflow-ptc')))
})

test('deriveCodingPreset inserts critical owned rows when the official declaration omits them', () => {
  const upstream = clone(official)
  upstream.plugins = upstream.plugins.filter(row => !['persona', 'skill-filesystem', 'tool-registry-ptc'].includes(row.id))
  // also remove the pruner from inside compaction to prove it is restored
  const compaction = upstream.plugins.find(row => row.id === 'compaction')
  compaction.config = compaction.config.filter(row => row.name !== '@deepseek-ai/dsh-compaction-tool-result-pruner')
  const { preset, report } = deriveCodingPreset(upstream, staticPreset)
  const persona = preset.plugins.find(row => row.id === 'persona')
  assert.ok(persona && persona.config.prefix === staticPreset.plugins.find(row => row.id === 'persona').config.prefix)
  assert.ok(byName(preset.plugins, '@deepseek-ai/dsh-skill-filesystem'))
  assert.equal(preset.plugins.find(row => row.id === 'tool-registry-ptc').name, 'dsh-coding-token/tool-registry')
  const pruner = preset.plugins.find(row => row.id === 'tool-result-pruner')
  assert.ok(pruner && pruner.config.thresholdChars === 4096)
  assert.ok(report.added.includes('persona'))
  assert.ok(report.added.includes('coding-focus'))
  assert.ok(report.added.includes('tool-registry-ptc'))
})

test('deriveCodingPreset rejects malformed declarations', () => {
  assert.throws(() => deriveCodingPreset(null, staticPreset), /official preset must have/)
  assert.throws(() => deriveCodingPreset({ plugins: [] }, staticPreset), /official preset must have/)
  assert.throws(() => deriveCodingPreset(official, null), /static Coding preset snapshot must have/)
  assert.throws(() => deriveCodingPreset(official, { plugins: [] }), /static Coding preset snapshot must have/)
})
