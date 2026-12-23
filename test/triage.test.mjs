import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFileSync as readBytes } from 'node:fs'
import { analyze, formatReport, buildLedgerSkeleton, writeLedgerSkeleton, enumerateScope, parseCSources } from '../skills/code-review/triage.mjs'

const header = [
  '#ifndef APP_H',
  '#define APP_H',
  '#include <stdint.h>',
  'uint8_t foo(void);',
  'uint8_t bar(uint8_t x);',
  'static inline uint8_t inl(void) { return 1; }',
  '#endif',
].join('\n')
const source = [
  '#include "app.h"',
  'static uint8_t g_gate;',
  'static uint8_t g_one;',
  'static uint8_t g_single;',
  'static void low_write(uint8_t v)',
  '{',
  '  if (v) { g_gate = 1; }',
  '  g_one = 1;',
  '}',
  'static void wrapper(void)',
  '{',
  '  if (g_gate == 0) { return; }',
  '  g_gate = 0;',
  '  low_write(1);',
  '  g_single = 2;',
  '}',
  'uint8_t foo(void)',
  '{',
  '  const char *s = "low_write(0) { g_gate = 1; }";',
  '  /* low_write(2); g_gate = 1; */',
  '  wrapper();',
  '  low_write(2);',
  '  return g_gate + g_one + g_single;',
  '}',
].join('\n')

function makeFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'triage-'))
  writeFileSync(join(dir, 'app.h'), header + '\n')
  writeFileSync(join(dir, 'app.c'), source + '\n')
  return dir
}
function withFixture(fn) {
  const dir = makeFixture()
  try { return fn(dir) } finally { rmSync(dir, { recursive: true, force: true }) }
}

test('triage: detects header declarations with no definition, ignores defined/inline ones', () => {
  withFixture((dir) => {
    const res = analyze([dir])
    assert.deepEqual(res.declaredNotDefined.map(d => d.name), ['bar'])
    assert.equal(res.declaredNotDefined[0].file, 'app.h')
    assert.equal(res.declaredNotDefined[0].line, 5)
  })
})

test('triage: lists only globals written from >=2 distinct functions', () => {
  withFixture((dir) => {
    const res = analyze([dir])
    assert.deepEqual(res.multiWriterGlobals.map(g => g.name), ['g_gate'])
    assert.deepEqual(res.multiWriterGlobals[0].writers.map(w => w.fn), ['low_write', 'wrapper'])
  })
})

test('triage: lists only project functions with >=2 distinct callers, with call-site lines', () => {
  withFixture((dir) => {
    const res = analyze([dir])
    assert.deepEqual(res.multiCallerFunctions.map(f => f.name), ['low_write'])
    assert.deepEqual(res.multiCallerFunctions[0].callers.map(c => c.fn), ['wrapper', 'foo'])
    for (const c of res.multiCallerFunctions[0].callers) assert.ok(c.line > 0)
  })
})

test('triage: formatted report has the three sections and real candidates; comments/strings ignored', () => {
  withFixture((dir) => {
    const out = formatReport(analyze([dir]))
    assert.match(out, /## A\. Declared in a header, defined nowhere \(1\)/)
    assert.match(out, /- bar - declared app\.h:5/)
    assert.match(out, /## B\. g_\* globals written in >=2 functions \(1\)/)
    assert.match(out, /- g_gate - 2 writers: low_write\(app\.c:\d+\), wrapper\(app\.c:\d+\)/)
    assert.match(out, /## C\. Project functions called from >=2 functions \(1\)/)
    assert.match(out, /- low_write \[app\.c:\d+\] - 2 callers: wrapper\(app\.c:\d+\), foo\(app\.c:\d+\)/)
    assert.ok(!out.includes('- foo - declared'))
    assert.ok(!out.includes('- inl - declared'))
    assert.ok(!out.includes('- g_one -'))
    assert.ok(!out.includes('- g_single -'))
    assert.ok(!out.includes('- wrapper ['))
    assert.ok(!out.includes('strlen'))
  })
})

test('triage: annotates caller roles and flags guard-bypass clues for writer-like callees', () => {
  const dir = mkdtempSync(join(tmpdir(), 'triage-clue-'))
  try {
    writeFileSync(join(dir, 'drv.h'), ['void hw_tx(const char *s);', 'void wx_call(void);', 'void wy_call(void);', 'void task_poll(void);', ''].join('\n'))
    writeFileSync(join(dir, 'drv.c'), [
      '#include "drv.h"',
      'static unsigned g_stall;',
      'void hw_tx(const char *s)',
      '{',
      '  if (s) { g_stall = 0; }',
      '}',
      'static void guarded_tx_impl(const char *s)',
      '{',
      '  if (g_stall) { return; }',
      '  hw_tx(s);',
      '}',
      'void wx_call(void) { guarded_tx_impl("x"); }',
      'void wy_call(void) { guarded_tx_impl("y"); }',
      'void task_poll(void) { hw_tx("z"); }',
      '',
    ].join('\n'))
    const res = analyze([dir])
    const hw = res.multiCallerFunctions.find(f => f.name === 'hw_tx')
    assert.ok(hw, 'hw_tx must be listed as a multi-caller function')
    assert.equal(hw.writerLike, true)
    const roles = Object.fromEntries(hw.callers.map(c => [c.fn, c.role]))
    assert.equal(roles.guarded_tx_impl, 'wrapper-cand')
    assert.equal(roles.task_poll, 'direct')
    assert.equal(hw.callers.find(c => c.fn === 'guarded_tx_impl').callerCallers, 2)
    assert.equal(res.guardBypassClues.length, 1)
    assert.equal(res.guardBypassClues[0].callee, 'hw_tx')
    assert.deepEqual(res.guardBypassClues[0].wrapperCallers.map(c => c.fn), ['guarded_tx_impl'])
    assert.deepEqual(res.guardBypassClues[0].otherCallers.map(c => c.fn), ['task_poll'])
    const out = formatReport(res)
    assert.match(out, /## D\. Guard-bypass clues \(1\)/)
    assert.match(out, /- hw_tx \[drv\.c:\d+\] - wrapper-cand: guarded_tx_impl\(drv\.c:\d+\) \| other callers: task_poll\(drv\.c:\d+\)/)
    const cLine = out.split('\n').find(l => l.startsWith('- hw_tx ['))
    assert.ok(cLine, 'hw_tx C line must exist')
    assert.match(cLine, /roles: guarded_tx_impl=wrapper-cand\(2 callers\), task_poll=direct\(0 callers\)/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('triage: flags state-reset callees called by mode-switch-looking helpers (section E)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'triage-mode-'))
  try {
    writeFileSync(join(dir, 'mx.h'), ['void drive_coast(void);', 'void mode_solo_drive(void);', 'void other_path(void);', ''].join('\n'))
    writeFileSync(join(dir, 'mx.c'), [
      '#include "mx.h"',
      'static unsigned g_state;',
      'void drive_coast(void)',
      '{',
      '  g_state = 0;',
      '}',
      'void mode_solo_drive(void) { drive_coast(); }',
      'void other_path(void) { drive_coast(); }',
      '',
    ].join('\n'))
    const res = analyze([dir])
    assert.equal(res.modeSwitchClues.length, 1)
    assert.equal(res.modeSwitchClues[0].callee, 'drive_coast')
    assert.deepEqual(res.modeSwitchClues[0].callers.map(c => c.fn), ['mode_solo_drive'])
    const out = formatReport(res)
    assert.match(out, /## E\. Mode-switch cleanup clues \(1\)/)
    assert.match(out, /- drive_coast \[mx\.c:\d+\] <- mode_solo_drive\(mx\.c:\d+\) -> verify the helper clears ALL state the other modes consume/)
    assert.ok(out.includes('sibling command handlers may clear state differently'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('triage: --ledger skeleton has header + one empty line per A/B/C entry and writes UTF-8 without BOM', () => {
  withFixture((dir) => {
    const res = analyze([dir])
    const skel = buildLedgerSkeleton(res)
    assert.deepEqual(Object.keys(skel), ['review_id', 'generated_at', 'route', 'files_scanned', 'files_requested', 'files_read', 'files_unread', 'files', 'state_transitions', 'modules', 'hunters', 'hunters_spawned', 'hunters_completed', 'hunters_interrupted', 'verifiers', 'verifiers_spawned', 'findings', 'triage', 'guards'])
    assert.equal(skel.review_id, '')
    assert.equal(skel.generated_at, '')
    assert.deepEqual(skel.files, [])
    assert.deepEqual(skel.state_transitions, [])
    assert.equal(skel.route, '')
    assert.equal(skel.files_scanned, res.files)
    assert.equal(skel.files_scanned, 2)
    assert.equal(skel.files_requested, 0)
    assert.equal(skel.files_read, 0)
    assert.deepEqual(skel.files_unread, [])
    assert.equal(skel.modules, 0)
    assert.deepEqual(skel.hunters, [])
    assert.equal(skel.hunters_spawned, 0)
    assert.equal(skel.hunters_completed, 0)
    assert.equal(skel.hunters_interrupted, 0)
    assert.deepEqual(skel.verifiers, [])
    assert.equal(skel.verifiers_spawned, 0)
    assert.deepEqual(skel.findings, [])
    assert.deepEqual(skel.guards, [])
    assert.equal(skel.triage.length, 1 + res.declaredNotDefined.length + res.multiWriterGlobals.length + res.multiCallerFunctions.length)
    assert.equal(skel.triage[0], 'A=1 B=1 C=1')
    assert.ok(skel.triage.includes('A|bar||'))
    assert.ok(skel.triage.includes('B|g_gate||'))
    assert.ok(skel.triage.includes('C|low_write||'))
    for (const line of skel.triage.slice(1)) {
      const p = line.split('|')
      assert.equal(p.length, 4)
      assert.equal(p[2], '')
      assert.equal(p[3], '')
    }
    const out = join(dir, 'nested', 'ledger.json')
    const wrote = writeLedgerSkeleton(res, out)
    assert.deepEqual(wrote, skel)
    const bytes = readBytes(out)
    assert.notDeepEqual([bytes[0], bytes[1], bytes[2]], [0xEF, 0xBB, 0xBF], 'skeleton must not start with a UTF-8 BOM')
    const parsed = JSON.parse(bytes.toString('utf8'))
    assert.equal(parsed.triage.length, skel.triage.length)
    assert.equal(parsed.triage[0], 'A=1 B=1 C=1')
  })
})

test('triage: deterministic across runs and file-argument friendly', () => {
  withFixture((dir) => {
    const a = formatReport(analyze([dir]))
    const b = formatReport(analyze([dir]))
    assert.equal(a, b)
    const direct = analyze([join(dir, 'app.h'), join(dir, 'app.c')])
    assert.deepEqual(direct.declaredNotDefined.map(d => d.name), ['bar'])
  })
})

test('triage: v7.23 enumerateScope lists every requested file with physical line counts, excluding VCS dirs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'triage-scope-'))
  try {
    writeFileSync(join(dir, 'app.h'), header + '\n')
    writeFileSync(join(dir, 'app.c'), source + '\n')
    writeFileSync(join(dir, 'startup.s'), 'Reset_Handler:\n  b .\n')
    const sub = join(dir, 'Inc'); mkdirSync(sub)
    writeFileSync(join(sub, 'extra.h'), '#define X 1\n')
    const git = join(dir, '.git'); mkdirSync(git)
    writeFileSync(join(git, 'config'), 'x\n')
    const list = enumerateScope([dir])
    const names = list.map(e => e.file.replace(/\\/g, '/').split('/').pop()).sort()
    assert.deepEqual(names, ['app.c', 'app.h', 'extra.h', 'startup.s'], 'all source/header/startup files included, .git excluded')
    const byName = Object.fromEntries(list.map(e => [e.file.replace(/\\/g, '/').split('/').pop(), e]))
    assert.equal(byName['startup.s'].total_lines, 3, 'physical line count includes trailing newline line')
    assert.ok(byName['app.c'].total_lines > 10)
    // exclude option drops a named subdir
    const excl = enumerateScope([dir], { exclude: ['Inc'] })
    assert.ok(!excl.some(e => e.file.includes('extra.h')), 'exclude option honored')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('v7.45 parseCSources reads C_SOURCES with line continuations', () => {
  const text = ['C_SOURCES := \\', '  Core/Src/app.c \\', '  $(HAL_DIR)/Src/hal.c', 'OTHER := other.c', ''].join('\n')
  assert.deepEqual(parseCSources(text), ['Core/Src/app.c', '$(HAL_DIR)/Src/hal.c'])
  assert.deepEqual(parseCSources('C_SOURCES += extra.c\n'), ['extra.c'])
  assert.deepEqual(parseCSources(''), [])
})

test('v7.45 triage build coverage flags scanned .c files missing from Makefile C_SOURCES', () => {
  const dir = mkdtempSync(join(tmpdir(), 'triage-build-'))
  try {
    mkdirSync(join(dir, 'Core', 'Src'), { recursive: true })
    writeFileSync(join(dir, 'Core', 'Src', 'app.c'), 'int app(void) { return 0; }\n')
    writeFileSync(join(dir, 'Core', 'Src', 'extra.c'), 'int extra(void) { return 1; }\n')
    writeFileSync(join(dir, 'Makefile'), ['C_SOURCES := \\', '  Core/Src/app.c \\', '  $(HAL_DIR)/Src/hal.c', '', 'all: ;', ''].join('\n'))
    const res = analyze([join(dir, 'Core', 'Src')])
    assert.ok(res.buildCoverage.makefile.endsWith('Makefile'))
    assert.equal(res.buildCoverage.listed, 2)
    assert.deepEqual(res.buildCoverage.notBuilt, ['extra.c'])
    const out = formatReport(res)
    assert.match(out, /## F\. Build coverage: scanned \.c files not in Makefile C_SOURCES \(1\)/)
    assert.match(out, /- extra\.c - scanned but not in C_SOURCES/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('v7.45 triage build coverage is skipped cleanly when no Makefile is found', () => {
  const dir = mkdtempSync(join(tmpdir(), 'triage-nobuild-'))
  try {
    const src = join(dir, 'a', 'b', 'c', 'src')
    mkdirSync(src, { recursive: true })
    writeFileSync(join(src, 'only.c'), 'int only(void) { return 0; }\n')
    const res = analyze([src])
    assert.equal(res.buildCoverage.makefile, null)
    assert.deepEqual(res.buildCoverage.notBuilt, [])
    assert.match(formatReport(res), /\(skipped: no Makefile found above the roots\)/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('v7.49 triage --makefile option points build coverage at a Makefile elsewhere', () => {
  const dir = mkdtempSync(join(tmpdir(), 'triage-mkopt-'))
  try {
    const src = join(dir, 'build', 'Core', 'Src')
    mkdirSync(src, { recursive: true })
    writeFileSync(join(src, 'app.c'), 'int app(void) { return 0; }\n')
    writeFileSync(join(src, 'extra.c'), 'int extra(void) { return 1; }\n')
    const mdir = join(dir, 'motor_control')
    mkdirSync(mdir, { recursive: true })
    const mk = join(mdir, 'Makefile')
    writeFileSync(mk, ['C_SOURCES := \\', '  Core/Src/app.c \\', '', 'all: ;', ''].join('\n'))
    assert.equal(analyze([src]).buildCoverage.makefile, null, 'no Makefile above build/Core by default')
    const res = analyze([src], { makefile: mk })
    assert.equal(res.buildCoverage.listed, 1)
    assert.deepEqual(res.buildCoverage.notBuilt, ['extra.c'])
    assert.match(formatReport(res), /## F\. Build coverage: scanned \.c files not in Makefile C_SOURCES \(1\)/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
