import test from 'node:test'
import assert from 'node:assert/strict'
import { checkLedger, parseLedger, parseCliArgs } from '../skills/code-review/check-ledger.mjs'

// v7.23: build a per-file coverage manifest consistent with the scope counters.
const coverageFiles = (d) => {
  const read = d.files_read ?? 0
  const unread = Array.isArray(d.files_unread) ? d.files_unread : []
  const files = []
  for (let i = 0; i < read; i++) files.push({ file: `src/f${i}.c`, total_lines: 10, read_ranges: [[1, 10]], coverage: 'complete' })
  for (const u of unread) files.push({ file: (u && u.file) || 'src/unread.c', total_lines: 10, read_ranges: [], coverage: 'unread' })
  return files
}

const good = () => {
  const d = {
    review_id: 'review-test-good',
    route: 'fast',
    files_scanned: 2,
    files_requested: 2,
    files_read: 2,
    files_unread: [],
    modules: 1,
    hunters: [],
    hunters_spawned: 0,
    hunters_completed: 0,
    hunters_interrupted: 0,
    verifiers: [],
    verifiers_spawned: 0,
    findings: [{ id: 'P2-1', severity: 'P2', file: 'a.c', line: 10, quote: 'x = 1;', claim: 'writer bypass' }],
    triage: [
      'A=1 B=1 C=1',
      'A|foo|checked-no-issue|no definition and no call site in scanned Src/Inc',
      'B|g_x|finding:P2-1|written directly while the guard is inactive',
      'C|bar|checked-no-issue|all callers traced through the guard',
    ],
    guards: ['guard: g_x -> checked set_x -> finding:P2-1'],
  }
  d.files = coverageFiles(d)
  d.state_transitions = []
  return d
}

const large = () => {
  const d = {
    review_id: 'review-test-large',
    route: 'divide',
    files_scanned: 18,
    files_requested: 20,
    files_read: 20,
    files_unread: [],
    modules: 7,
    hunters: [
      { name: 'hunter-A', scope: 'main.c/UART/telemetry', status: 'completed' },
      { name: 'hunter-B', scope: 'motor/pid', status: 'completed' },
      { name: 'hunter-C', scope: 'mpu6050/contracts', status: 'completed' },
    ],
    hunters_spawned: 3,
    hunters_completed: 3,
    hunters_interrupted: 0,
    verifiers: [
      { candidate: 'P2-1', verdict: 'CONFIRMED', verifier: 'verifier-1', reason: 'traced raw writer path' },
      { candidate: 'C1', verdict: 'REFUTED', verifier: 'verifier-2', reason: 'guard is rechecked under the same lock' },
    ],
    verifiers_spawned: 2,
    findings: [{ id: 'P2-1', severity: 'P2', file: 'a.c', line: 10, quote: 'x = 1;', claim: 'writer bypass' }],
    triage: [
      'A=0 B=1 C=0',
      'B|g_x|finding:P2-1|written directly while the guard is inactive',
    ],
    guards: ['guard: g_x -> checked set_x -> finding:P2-1'],
    state_transitions: [{ initial: 'idle', operation: 'start', immediate: 'OK', next: 'running', final: 'running' }],
  }
  d.files = coverageFiles(d)
  return d
}

// Test helper: keep the derived spawn counts in sync with the arrays except in dedicated
// count-mismatch tests, which call checkLedger directly.
const syncCounts = (d) => {
  if (Array.isArray(d.hunters)) {
    d.hunters_spawned = d.hunters.length
    d.hunters_completed = d.hunters.filter(h => h && h.status === 'completed').length
    d.hunters_interrupted = d.hunters.filter(h => h && h.status === 'interrupted').length
  }
  if (Array.isArray(d.verifiers)) d.verifiers_spawned = new Set(d.verifiers.filter(v => v && typeof v.verifier === 'string' && v.verifier.trim()).map(v => v.verifier)).size
  if (typeof d.review_id !== 'string' || !d.review_id.trim()) d.review_id = 'review-test'
  if (Array.isArray(d.files_unread) && typeof d.files_read === 'number') d.files = coverageFiles(d)
  return d
}
const check = (d) => checkLedger(syncCounts(d))

test('check-ledger: complete small fast-path ledger passes with counts', () => {
  const r = check(good())
  assert.equal(r.ok, true)
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.counts, { findings: 1, triage: 3, guards: 1 })
})

test('check-ledger: fast path is rejected when files scanned/requested/read or modules exceed the fast envelope', () => {
  // The v7.16 regression: 18 C/H files scanned by triage, yet the model called it a "10 files" fast audit.
  let d = { ...good(), files_scanned: 18, files_requested: 20, files_read: 20 }
  let r = check(d)
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('route "fast" is NOT allowed') && e.includes('files: scanned 18')), '18 scanned files must force divide')
  d = { ...good(), files_scanned: 4, files_requested: 4, files_read: 4, modules: 6 }
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('modules 6') && e.includes('route "fast" is NOT allowed')), '>=6 modules must force divide')
  d = { ...good(), files_scanned: 10, files_requested: 10, files_read: 10, modules: 2 }
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('route "fast" is NOT allowed')), '9-11 files with >1 module must force divide')
  d = { ...good(), files_scanned: 10, files_requested: 10, files_read: 10, modules: 1 }
  r = check(d)
  assert.deepEqual(r.errors, [], '9-11 files in one module may stay fast')
})

test('check-ledger: divide route requires 2-3 root per-spawn hunter objects and verifier records', () => {
  const hunter = (name, status = 'completed', extra = {}) => ({ name, scope: name + ' scope', status, ...extra })
  let d = large(); d.hunters = []
  let r = check(d)
  assert.ok(r.errors.some(e => e.includes('requires 2-3 root hunters (got 0)')), 'zero hunters rejected')
  d = large(); d.hunters = [hunter('only-one')]
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('requires 2-3 root hunters (got 1)')), 'one hunter rejected')
  d = large(); d.hunters = [hunter('a'), hunter('b'), hunter('c'), hunter('d')]
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('requires 2-3 root hunters (got 4)')), 'four root hunters rejected')
  d = large(); d.hunters = [hunter('a'), { name: '', scope: 'x', status: 'completed' }]
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('hunters[1].name is required')), 'blank hunter name rejected')
  d = large(); d.verifiers = []
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('requires at least one independent verifier record')), 'empty verifiers rejected')
  d = large(); d.hunters = [hunter('hunter-A'), hunter('hunter-B')]
  r = check(d)
  assert.equal(r.ok, true, r.errors.join('\n'))
  assert.deepEqual(r.errors, [])
})

test('check-ledger: v7.21 per-spawn hunter accounting rejects merged entries and bad replacement chains', () => {
  const hunter = (name, status = 'completed', extra = {}) => ({ name, scope: name + ' scope', status, ...extra })
  // Same shape as the real session: hunter-a interrupted and replaced by a1+a2; both replacements also interrupted (lead took over), b+c completed.
  let d = large()
  d.hunters = [
    hunter('hunter-a', 'interrupted', { replaced_by: ['hunter-a1', 'hunter-a2'] }),
    hunter('hunter-b'), hunter('hunter-c'),
    hunter('hunter-a1', 'interrupted', { taken_over_by: 'lead' }), hunter('hunter-a2', 'interrupted', { taken_over_by: 'lead' }),
  ]
  let r = check(d)
  assert.equal(r.ok, true, r.errors.join('\n'))
  assert.equal(d.hunters_spawned, 5)
  assert.equal(d.hunters_completed, 2)
  assert.equal(d.hunters_interrupted, 3)

  // v7.20-style merged entry (one string covering a/a1/a2) is no longer accepted.
  d = large(); d.hunters = ['hunter-a/a1/a2: main.c', 'hunter-b: motor.c', 'hunter-c: pid.c']
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('must be an object {name, scope, status, replaced_by?}') && e.includes('never merge')), 'merged string hunter entry rejected')

  // replaced_by must name a later existing hunter entry.
  d = large(); d.hunters = [hunter('hunter-a', 'interrupted', { replaced_by: ['ghost'] }), hunter('hunter-b'), hunter('hunter-c')]
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('replaced_by references unknown hunter "ghost"')), 'unknown replacement rejected')
  d = large(); d.hunters = [hunter('hunter-b'), hunter('hunter-a', 'interrupted', { replaced_by: ['hunter-b'] })]
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('must be a later hunter entry')), 'earlier replacement rejected')
  d = large(); d.hunters = [hunter('hunter-a', 'completed', { replaced_by: ['hunter-b'] }), hunter('hunter-b')]
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('has status "completed" but non-empty replaced_by')), 'completed hunter cannot be replaced')
})

test('check-ledger: v7.21 spawn counts must match the per-spawn arrays', () => {
  const base = () => {
    const d = large()
    d.hunters = [
      { name: 'hunter-a', scope: 'main.c', status: 'interrupted', replaced_by: ['hunter-a1'] },
      { name: 'hunter-b', scope: 'motor.c', status: 'completed' },
      { name: 'hunter-c', scope: 'pid.c', status: 'completed' },
      { name: 'hunter-a1', scope: 'main.c:1-900', status: 'completed' },
    ]
    d.hunters_spawned = 4; d.hunters_completed = 3; d.hunters_interrupted = 1
    d.verifiers_spawned = 2
    return d
  }
  let d = base()
  let r = checkLedger(d)
  assert.equal(r.ok, true, r.errors.join('\n'))

  d = base(); d.hunters_spawned = 3
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('hunters_spawned (3) must equal hunters.length (4)')), 'wrong spawn count rejected')
  d = base(); d.hunters_completed = 2
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('hunters_completed (2) must equal the number of completed hunter entries (3)')), 'wrong completed count rejected')
  d = base(); d.hunters_interrupted = 0
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('hunters_interrupted (0) must equal the number of interrupted hunter entries (1)')), 'wrong interrupted count rejected')
  d = base(); d.verifiers_spawned = 1
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('verifiers_spawned (1) must equal the number of distinct spawned verifier identities in verifiers (2)')), 'wrong verifier spawn count rejected')
  d = base(); delete d.hunters_interrupted; delete d.verifiers_spawned
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('hunters_interrupted must be a non-negative integer')), 'missing hunter count rejected')
  assert.ok(r.errors.some(e => e.includes('verifiers_spawned must be a non-negative integer')), 'missing verifier count rejected')
})

test('check-ledger: divide route requires a CONFIRMED fresh-context record per numbered finding and rejects REFUTED/UNVERIFIED numbered ids', () => {
  let d = large(); d.verifiers = [{ candidate: 'P2-1', verdict: 'REFUTED', verifier: 'v1', reason: 'not reachable' }]
  let r = check(d)
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('finding P2-1 has no CONFIRMED independent verifier record')), 'missing CONFIRMED rejected')
  assert.ok(r.errors.some(e => e.includes('finding P2-1 also has a REFUTED/UNVERIFIED verifier record')), 'REFUTED numbered id rejected')
  d = large(); d.verifiers = [{ candidate: 'P2-1', verdict: 'CONFIRMED', verifier: '', reason: 'ok' }]
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('verifiers[0].verifier is required')), 'blank verifier identity rejected')
  d = large(); d.verifiers = [{ candidate: 'P2-1', verdict: 'CONFIRMED', verifier: 'v1', reason: '' }]
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('verifiers[0].reason is required')), 'blank verifier reason rejected')
  d = large(); d.verifiers = [{ candidate: 'P2-1', verdict: 'MAYBE', verifier: 'v1', reason: 'ok' }]
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('verifiers[0].verdict must be CONFIRMED, REFUTED or UNVERIFIED')), 'bad verdict rejected')
  d = large(); d.findings = []; d.triage = ['A=0 B=1 C=0', 'B|g_x|checked-no-issue|traced under lock']; d.guards = []
  d.verifiers = [{ candidate: 'C1', verdict: 'REFUTED', verifier: 'v1', reason: 'guard rechecked under lock' }]
  r = check(d)
  assert.equal(r.ok, true, 'a large review with only refuted candidates is valid')
})

test('check-ledger: explicit subagent-unavailable fallback needs a reason and no fake hunters/verifiers', () => {
  let d = { ...large(), route: 'fallback', hunters: [], verifiers: [], fallback_reason: 'host exposes no subagent capability in this session' }
  let r = check(d)
  assert.equal(r.ok, true)
  d = { ...large(), route: 'fallback', hunters: [], verifiers: [] }
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('requires a non-empty fallback_reason')), 'fallback without reason rejected')
  d = { ...large(), route: 'fallback', hunters: ['a', 'b'], verifiers: [], fallback_reason: 'no subagents' }
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('route "fallback" must not list hunters/verifiers')), 'fake hunters under fallback rejected')
  d = { ...good(), route: 'fallback', fallback_reason: 'no subagents' }
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('route "fallback" is only for a scope that requires divide-and-verify')), 'fallback on a small audit rejected')
})

test('check-ledger: missing or malformed route/scope fields are rejected', () => {
  const d = good(); delete d.route; delete d.files_scanned; d.files_requested = 0; d.files_read = 5; d.modules = 0; d.hunters = 'none'; delete d.verifiers
  const r = check(d)
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('route must be "fast", "single", "divide" or "fallback"')))
  assert.ok(r.errors.some(e => e.includes('files_scanned must be a non-negative integer')))
  assert.ok(r.errors.some(e => e.includes('files_requested must be >= 1')))
  assert.ok(r.errors.some(e => e.includes('files_read (5) cannot exceed files_requested (0)')))
  assert.ok(r.errors.some(e => e.includes('modules must be >= 1')))
  assert.ok(r.errors.some(e => e.includes('hunters must be an array')))
  assert.ok(r.errors.some(e => e.includes('verifiers must be an array')))
  const f = { ...good(), route: 'fast', hunters: ['h'], verifiers: [{ candidate: 'X', verdict: 'CONFIRMED', verifier: 'v', reason: 'r' }] }
  const rf = check(f)
  assert.ok(rf.errors.some(e => e.includes('route "fast" must not list hunters/verifiers')))
})

test('check-ledger: catches empty triage dispositions and reasons (the v7.15 silent-fill bug)', () => {
  const d = good()
  d.triage = ['A=1 B=0 C=0', 'A|foo||']
  const r = check(d)
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('EMPTY disposition')), 'empty disposition must be reported')
  assert.ok(r.errors.some(e => e.includes('EMPTY reason')), 'empty reason must be reported')
})

test('check-ledger: catches count mismatch, dangling triage and guard references', () => {
  const d = good()
  d.triage[1] = 'A|foo|checked-no-issue|ok'
  d.triage.push('C|bar|finding:P9-9|phantom')
  d.guards = ['guard: g_x -> checked set_x -> finding:P8-8']
  const r = check(d)
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('counts mismatch for C')), 'count mismatch reported')
  assert.ok(r.errors.some(e => e.includes('references missing finding:P9-9')), 'dangling triage ref reported')
  assert.ok(r.errors.some(e => e.includes('references missing finding:P8-8')), 'dangling guard ref reported')
})

test('check-ledger: catches duplicate/malformed finding ids and missing fields', () => {
  const d = good()
  d.findings.push({ id: 'P2-1', severity: 'high', file: '', line: 0, quote: '', claim: '' })
  d.triage[2] = 'B|g_x|finding:P2-1|writer bypass'
  const r = check(d)
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('duplicate: P2-1')), 'duplicate id reported')
  assert.ok(r.errors.some(e => e.includes('severity must be P0/P1/P2...')), 'bad severity reported')
  assert.ok(r.errors.some(e => e.includes('file is required')), 'missing file reported')
  assert.ok(r.errors.some(e => e.includes('line must be a positive integer')), 'bad line reported')
  assert.ok(r.errors.some(e => e.includes('quote is required')), 'missing quote reported')
  assert.ok(r.errors.some(e => e.includes('claim is required')), 'missing claim reported')
})

test('check-ledger: malformed lines, bad dispositions and an empty object are rejected', () => {
  let r = check({})
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('findings must be an array')))
  const d = good()
  d.triage = ['A=1 B=0 C=0', 'A|foo|maybe|reason', 'garbage']
  d.findings = []
  r = check(d)
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('malformed; expected group|name|disposition|reason')), 'malformed line reported')
  assert.ok(r.errors.some(e => e.includes("invalid disposition 'maybe'")), 'invalid disposition reported')
  assert.ok(r.errors.some(e => e.includes('triage line count is 3, expected 1 + A + B + C = 2')), 'line-count mismatch reported')
  assert.ok(parseLedger('\uFEFF' + JSON.stringify(good())).findings.length === 1, 'BOM tolerated')
})

const correctedOriginal = () => ({ candidate: 'A1-Error_Handler', verdict: 'REFUTED', verifier: 'verify-a1', reason: 'P1 duty residual refuted; boot hang remains', corrected_claim: 'Error_Handler hangs forever before IWDG starts', corrected_severity: 'P2' })

test('check-ledger: corrected P0-P2 candidate must be re-verified by a DIFFERENT independent verifier', () => {
  let d = large(); d.verifiers.push(correctedOriginal())
  let r = check(d)
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('corrected P0-P2 candidate MUST be re-verified') && e.includes('A1-Error_Handler')), 'missing follow-up rejected')
  // Same verifier cannot verify its own corrected claim.
  d = large(); d.verifiers.push(correctedOriginal()); d.verifiers.push({ candidate: 'P2-1', verdict: 'CONFIRMED', verifier: 'verify-a1', reason: 'self-confirmed', follows: 'A1-Error_Handler' })
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('must use a different independent verifier')), 'same verifier rejected')
  // Follows must point at a known candidate label.
  d = large(); d.verifiers.push(correctedOriginal()); d.verifiers.push({ candidate: 'P2-1', verdict: 'CONFIRMED', verifier: 'verify-a2', reason: 'ok', follows: 'GHOST-LABEL' })
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('does not match any verifier record candidate')), 'dangling follows rejected')
})

test('check-ledger: a corrected P2 becomes valid only when a fresh verifier CONFIRMS it as a numbered finding', () => {
  const d = large()
  d.verifiers.push(correctedOriginal())
  d.findings.push({ id: 'P2-2', severity: 'P2', file: 'main.c', line: 2127, quote: '__disable_irq();', claim: 'Error_Handler boot hang before IWDG' })
  d.verifiers.push({ candidate: 'P2-2', verdict: 'CONFIRMED', verifier: 'verify-a2', reason: 'confirmed boot hang with no watchdog', follows: 'A1-Error_Handler' })
  d.triage = ['A=0 B=2 C=0', 'B|g_x|finding:P2-1|writer bypass', 'B|err|finding:P2-2|boot hang']
  d.guards.push('guard: iwdg -> finding:P2-2')
  const r = check(d)
  assert.equal(r.ok, true, r.errors.join('\n'))
  assert.deepEqual(r.errors, [])

  // A CONFIRMED follow-up must use the numbered finding id, not an unnumbered label.
  const bad = large()
  bad.verifiers.push(correctedOriginal())
  bad.verifiers.push({ candidate: 'P2-9', verdict: 'CONFIRMED', verifier: 'verify-a2', reason: 'ok', follows: 'A1-Error_Handler' })
  const rb = check(bad)
  assert.equal(rb.ok, false)
  assert.ok(rb.errors.some(e => e.includes('follow-up CONFIRMED record for corrected candidate "A1-Error_Handler" must use a numbered finding id')), 'unnumbered CONFIRMED follow-up rejected')
})

test('check-ledger: a REFUTED follow-up resolves a corrected P2 only when no P0-P2 corrected defect remains', () => {
  // Fresh verifier refutes the corrected claim with no remaining P0-P2 defect -> suggestion is allowed.
  let d = large(); d.verifiers.push(correctedOriginal())
  d.verifiers.push({ candidate: 'A1-corrected', verdict: 'REFUTED', verifier: 'verify-a2', reason: 'hardware init failure is not a firmware defect', follows: 'A1-Error_Handler' })
  let r = check(d)
  assert.equal(r.ok, true, r.errors.join('\n'))

  // Follow-up REFUTED but itself reports another corrected P2 -> that corrected candidate needs its own fresh follow-up.
  d = large(); d.verifiers.push(correctedOriginal())
  d.verifiers.push({ candidate: 'A1-corrected', verdict: 'REFUTED', verifier: 'verify-a2', reason: 'still wrong', corrected_claim: 'another P2 defect', corrected_severity: 'P2', follows: 'A1-Error_Handler' })
  r = check(d)
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('A1-corrected') && (e.includes('corrected P0-P2 candidate MUST be re-verified') || e.includes('has no resolving fresh-verifier follow-up'))), 'chained corrected P2 without follow-up rejected: ' + r.errors.join('; '))
})

test('check-ledger: P3 latent findings do not require follow-up; corrected fields must be recorded as a pair', () => {
  let d = large()
  d.verifiers.push({ candidate: 'TX-1', verdict: 'REFUTED', verifier: 'verify-tx', reason: 'pin disconnect does not wedge USART TXE/TC', corrected_claim: 'latent guard inconsistency only', corrected_severity: 'P3' })
  let r = check(d)
  assert.equal(r.ok, true, r.errors.join('\n'))

  d = large(); d.verifiers.push({ candidate: 'A1', verdict: 'REFUTED', verifier: 'v1', reason: 'r', corrected_severity: 'P2' })
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('has corrected_severity without corrected_claim')), 'severity without claim rejected')
  d = large(); d.verifiers.push({ candidate: 'A1', verdict: 'REFUTED', verifier: 'v1', reason: 'r', corrected_claim: 'some corrected claim' })
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('has corrected_claim but no corrected_severity')), 'claim without severity rejected')
  d = large(); d.verifiers.push({ candidate: 'A1', verdict: 'REFUTED', verifier: 'v1', reason: 'r', corrected_claim: 'x', corrected_severity: 'critical' })
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('corrected_severity must look like P0, P1, P2 or P3')), 'bad corrected severity rejected')
})

test('check-ledger: files_read counts only actually opened requested files; files_unread completes requested', () => {
  // 21 requested files, 20 actually read, 1 explicitly unread with a reason -> valid.
  let d = large(); d.files_requested = 21; d.files_read = 20
  d.files_unread = [{ file: 'Core/Src/main_v1.c', reason: 'unbuilt legacy file outside screenshot scope; not opened' }]
  let r = check(d)
  assert.equal(r.ok, true, r.errors.join('\n'))

  // Claiming 20 read of 21 requested without listing the unread file is rejected.
  d = large(); d.files_requested = 21; d.files_read = 20; d.files_unread = []
  r = check(d)
  assert.equal(r.ok, false)
  assert.ok(r.errors.some(e => e.includes('files_read (20) + files_unread (0) must equal files_requested (21)')), 'missing unread entry rejected')

  // Over-counting read files is caught by the same sum rule and the existing ceiling check.
  d = large(); d.files_requested = 21; d.files_read = 21; d.files_unread = [{ file: 'x.c', reason: 'r' }]
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('files_read (21) + files_unread (1) must equal files_requested (21)')), 'over-count rejected')

  // Unread entries need a file and a reason.
  d = large(); d.files_read = 19; d.files_unread = [{ file: '', reason: '' }]
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('files_unread[0].file is required')), 'empty unread file rejected')
  assert.ok(r.errors.some(e => e.includes('files_unread[0].reason is required')), 'empty unread reason rejected')

  // Legacy ledgers without files_unread are rejected by the schema.
  d = large(); delete d.files_unread
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('files_unread must be an array')), 'missing files_unread rejected')
})

test('check-ledger: v7.25 verifier budget caps sessions at 12 and records per verifier at 2', () => {
  let d = large(); d.verifiers_spawned = 13
  let r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('exceeds the v7.25 budget of 12 verifier sessions')), 'verifier spawn budget enforced')
  // One verifier handling two related candidates is allowed; a third record is not.
  d = large(); d.verifiers.push({ candidate: 'C2', verdict: 'REFUTED', verifier: 'verifier-1', reason: 'related candidate' })
  r = checkLedger(d)
  assert.equal(r.errors.some(e => e.includes('verifier-1 has')), false, 'two records per verifier allowed')
  d.verifiers.push({ candidate: 'C3', verdict: 'REFUTED', verifier: 'verifier-1', reason: 'third related candidate' })
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('verifier-1 has 3 records; one verifier may handle at most 2 related candidates')), 'three records per verifier rejected')
})

const teamBuckets = (i, o, c) => ({ inputTokens: i, outputTokens: o, cacheReadTokens: c, cacheWriteTokens: 0 })
const teamOK = () => ({
  lead: teamBuckets(10, 5, 20),
  subagents: [
    { name: 'hunter-A', role: 'hunter', interrupted: false, source: 'projcache', ...teamBuckets(1, 1, 1) },
    { name: 'hunter-B', role: 'hunter', interrupted: false, source: 'projcache', ...teamBuckets(1, 1, 1) },
    { name: 'hunter-C', role: 'hunter', interrupted: false, source: 'projcache', ...teamBuckets(1, 1, 1) },
    { name: 'verifier-1', role: 'verifier', interrupted: false, source: 'projcache', ...teamBuckets(2, 2, 2) },
    { name: 'verifier-2', role: 'verifier', interrupted: false, source: 'projcache', ...teamBuckets(2, 2, 2) },
  ],
  totals: teamBuckets(17, 12, 27),
  totalTokens: 56,
  interruptedTokens: 0,
  missing: [],
  source: 'team-usage.js',
})

test('check-ledger: v7.27 team_usage arithmetic is mechanically enforced', () => {
  let d = large(); d.team_usage = teamOK()
  let r = check(d)
  assert.equal(r.ok, true, r.errors.join('\\n'))
  d = large(); d.team_usage = teamOK(); d.team_usage.totals.inputTokens = 99
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('team_usage.totals.inputTokens (99) must equal lead (10) + sum of subagents (7)')), 'totals must equal lead + children')
  d = large(); d.team_usage = teamOK(); d.team_usage.totalTokens = 1
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('team_usage.totalTokens (1) must equal the sum of totals buckets (56)')), 'totalTokens arithmetic enforced')
  d = large(); d.team_usage = teamOK(); d.team_usage.subagents[0].interrupted = true
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('team_usage.interruptedTokens (0) must equal the sum of interrupted subagent tokens (3)')), 'interrupted waste arithmetic enforced')
})

test('check-ledger: v7.27 divide ledgers must account every spawned subagent in team_usage or missing', () => {
  const trimmed = () => { const t = teamOK(); t.subagents = t.subagents.slice(0, 4); t.totals = teamBuckets(15, 10, 25); t.totalTokens = 50; return t }
  let d = large(); d.team_usage = trimmed()
  let r = check(d)
  assert.ok(r.errors.some(e => e.includes('spawned subagent "verifier-2" is absent from team_usage.subagents and team_usage.missing')), 'unaccounted spawned verifier rejected')
  d = large(); d.team_usage = trimmed(); d.team_usage.missing = [{ name: 'verifier-2', reason: 'no projection cache and no readable session log' }]
  r = check(d)
  assert.equal(r.ok, true, r.errors.join('\\n'))
})

test('check-ledger: v7.26 model must be provider/model and reasoning must be an actual tier (not default placeholder)', () => {
  let d = large(); d.model = 'deepseek-account/deepseek-flash'; d.reasoning = 'max'
  let r = check(d)
  assert.equal(r.ok, true, r.errors.join('\n'))
  d = large(); d.model = 'deepseek-flash'
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('model must be written as provider/model')), 'bare model name rejected')
  d = large(); d.reasoning = 'default'
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('reasoning must be the ACTUAL effort tier') && e.includes('never write "default"')), 'default placeholder reasoning rejected')
  d = large(); d.reasoning = 'unspecified'
  r = check(d)
  assert.equal(r.ok, true, r.errors.join('\n'))
})

test('check-ledger: v7.26 any P0/P1 (NORMAL_INPUT included) requires escalation_evidence', () => {
  const base = () => { const d = large(); d.verifiers = [{ candidate: 'P2-1', verdict: 'CONFIRMED', verifier: 'verifier-1', reason: 'reset continues driving 20ms', mechanism: 'CONFIRMED', reachability: 'NORMAL_INPUT', severity: 'P1' }]; return d }
  let d = base(); let r = check(d)
  assert.ok(r.errors.some(e => e.includes('has severity P1 (NORMAL_INPUT) without escalation_evidence') && e.includes('reset short-window defaults to P2')), 'NORMAL_INPUT P1 without evidence rejected')
  d = base(); d.verifiers[0].escalation_evidence = '20 ms drive window overlaps an operator in contact with the wheel and reset leaves pins floating'
  r = check(d)
  assert.equal(r.ok, true, r.errors.join('\n'))
})

test('check-ledger: v7.26 follow-up CONFIRMED upgrading a corrected P3 to P2 needs escalation_evidence', () => {
  const base = () => {
    const d = large()
    d.verifiers = [
      { candidate: 'cand-residual', verdict: 'REFUTED', verifier: 'v-orig', reason: 'residual only, P3', mechanism: 'CONFIRMED', reachability: 'FAULT_ONLY', severity: 'P3', corrected_claim: 'handlers spin without coasting; watchdog bounded', corrected_severity: 'P3' },
      { candidate: 'P2-1', verdict: 'CONFIRMED', verifier: 'v-new', reason: 'handlers should stop actuators; watchdog bounded', mechanism: 'CONFIRMED', reachability: 'FAULT_ONLY', severity: 'P2', follows: 'cand-residual' },
    ]
    return d
  }
  let d = base(); let r = check(d)
  assert.ok(r.errors.some(e => e.includes('follows a corrected P3 candidate "cand-residual" but has no escalation_evidence')), 'P3->P2 upgrade without evidence rejected')
  d = base(); d.verifiers[1].escalation_evidence = 'handlers leave PWM/GPIO at last drive state until IWDG reset; actuator safe-state omission is a real P2'
  r = check(d)
  assert.equal(r.ok, true, r.errors.join('\n'))
})

test('check-ledger: v7.25 optional model/reasoning fields must be non-empty strings when present', () => {
  let d = large(); d.model = 'deepseek-account/deepseek-flash'; d.reasoning = 'low'
  let r = checkLedger(d)
  assert.equal(r.ok, true, r.errors.join('\n'))
  d = large(); d.model = '   '
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('model must be a non-empty provider/model string')), 'blank model rejected')
  d = large(); d.reasoning = ''
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('reasoning must be a non-empty reasoning tier string')), 'blank reasoning rejected')
})

test('check-ledger: v7.24 severity anchor pins FAULT_ONLY P0/P1 behind escalation_evidence', () => {
  const base = () => { const d = large(); d.verifiers = [{ candidate: 'P2-1', verdict: 'CONFIRMED', verifier: 'verifier-1', reason: 'fault handler spins; IWDG resets', mechanism: 'CONFIRMED', reachability: 'FAULT_ONLY', severity: 'P2' }]; d.verifiers_spawned = 1; return d }
  let d = base()
  let r = checkLedger(d)
  assert.equal(r.ok, true, r.errors.join('\n')) // FAULT_ONLY P2 is the default: accepted without extra evidence
  // Drifting to P1 with no normal-input path must be rejected.
  d = base(); d.verifiers[0].severity = 'P1'
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('reachability FAULT_ONLY but severity P1 without escalation_evidence') && e.includes('default to P2')), 'FAULT_ONLY P1 without escalation evidence rejected')
  d = base(); d.verifiers[0].severity = 'P0'
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('reachability FAULT_ONLY but severity P0 without escalation_evidence')), 'FAULT_ONLY P0 without escalation evidence rejected')
  // With explicit escalation evidence the raise is recorded and allowed.
  d = base(); d.verifiers[0].severity = 'P1'; d.verifiers[0].escalation_evidence = 'normal input path: pulse command reaches the handler before the watchdog is armed'
  r = checkLedger(d)
  assert.equal(r.ok, true, r.errors.join('\n'))
  // An unreachable defect cannot be numbered P0/P1 either.
  d = base(); d.verifiers[0].reachability = 'UNREACHABLE'; d.verifiers[0].severity = 'P1'
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('is UNREACHABLE but severity P1')), 'unreachable P1 rejected')
})

test('check-ledger: v7.24 state_transitions table is required non-empty for divide and rows must be complete', () => {
  let d = large(); delete d.state_transitions
  let r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('state_transitions must be an array')), 'missing state_transitions rejected')
  d = large(); d.state_transitions = []
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('route "divide" requires a non-empty state_transitions table')), 'empty divide state table rejected')
  d = large(); d.state_transitions = [{ initial: 'idle', operation: 'start', immediate: 'OK', next: '', final: 'running' }]
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('state_transitions[0].next must be a non-empty string')), 'blank state cell rejected')
  d = large(); d.state_transitions = [{ initial: 'normal', operation: 'sp 1 10', immediate: 'OK', next: 'all-stop gate cancels target', final: 'no motion' }]
  r = checkLedger(d)
  assert.equal(r.ok, true, r.errors.join('\n'))
  // fast route with an empty table is fine (good() has state_transitions: []).
  d = good(); r = checkLedger(d); assert.equal(r.ok, true, r.errors.join('\n'))
})

test('check-ledger: v7.24 interrupted hunter without replacement must record taken_over_by', () => {
  const hunter = (name, status = 'completed', extra = {}) => ({ name, scope: name + ' scope', status, ...extra })
  let d = large(); d.hunters = [hunter('hunter-a', 'interrupted', { taken_over_by: 'lead' }), hunter('hunter-b'), hunter('hunter-c')]
  let r = check(d)
  assert.equal(r.ok, true, r.errors.join('\n'))
  d = large(); d.hunters = [hunter('hunter-a', 'interrupted'), hunter('hunter-b'), hunter('hunter-c')]
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('is interrupted with no replaced_by; record taken_over_by')), 'interrupted without replacement/takeover rejected')
  d = large(); d.hunters = [hunter('hunter-a', 'completed', { taken_over_by: 'lead' }), hunter('hunter-b'), hunter('hunter-c')]
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('has status "completed" but taken_over_by')), 'completed hunter cannot be taken over')
})

test('check-ledger: v7.23 review_id is required to isolate each round', () => {
  let d = large(); delete d.review_id
  let r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('review_id is required')), 'missing review_id rejected')
  d = large(); d.review_id = '   '
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('review_id is required')), 'blank review_id rejected')
  d = large(); d.generated_at = ''
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('generated_at must be a non-empty timestamp')), 'blank generated_at rejected')
  d = large(); d.generated_at = '2026-12-18T21:00:00Z'
  r = checkLedger(d)
  assert.equal(r.ok, true, r.errors.join('\n'))
})

test('check-ledger: v7.23 per-file coverage manifest must match the scope counters', () => {
  // complete+partial must equal files_read; unread must equal files_unread.length; total == files_requested.
  let d = large() // 20 complete, files_read 20, requested 20
  let r = checkLedger(d)
  assert.equal(r.ok, true, r.errors.join('\n'))
  d = large(); d.files = d.files.slice(0, 19) // drop one file but keep counters
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('files.length (19) must equal files_requested (20)')), 'file count mismatch rejected')
  d = large(); d.files[0].coverage = 'unread'; d.files[0].read_ranges = []
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('files complete+partial (19) must equal files_read (20)')), 'coverage/read mismatch rejected')
  assert.ok(r.errors.some(e => e.includes('files unread (1) must equal files_unread.length (0)')), 'coverage/unread mismatch rejected')
  d = large(); d.files[0].coverage = 'maybe'
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('files[0].coverage must be complete|partial|unread')), 'bad coverage enum rejected')
  d = large(); d.files[0].coverage = 'complete'; d.files[0].read_ranges = [[1, 5]] // total_lines 10
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('files[0] is complete but read_ranges do not cover lines 1..10')), 'incomplete complete rejected')
  d = large(); d.files[0].coverage = 'partial'; d.files[0].read_ranges = []
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('files[0] is partial but lists no read_ranges')), 'partial without ranges rejected')
  d = large(); d.files[0].coverage = 'unread'; d.files[0].read_ranges = [[1, 2]]
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('files[0] is unread but lists read_ranges')), 'unread with ranges rejected')
  d = large(); d.files.push({ ...d.files[0] })
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('files[1].file duplicate') || e.includes('file duplicate')), 'duplicate file rejected')
  d = large(); d.files[0].total_lines = 0
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('files[0].total_lines must be a positive integer')), 'bad total_lines rejected')
  d = large(); delete d.files
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('files must be an array of per-file coverage')), 'missing files rejected')
  // A valid partial-coverage ledger: 19 complete + 1 partial = 20 read.
  d = large(); d.files[19] = { file: 'src/partial.c', total_lines: 100, read_ranges: [[1, 40]], coverage: 'partial' }
  r = checkLedger(d)
  assert.equal(r.ok, true, r.errors.join('\n'))
})

test('check-ledger: v7.23 verifier mechanism/severity split keeps a confirmed mechanism from being dismissed', () => {
  // mechanism CONFIRMED + verdict REFUTED without a corrected claim is a contradiction.
  let d = large()
  d.verifiers.push({ candidate: 'F1', verdict: 'REFUTED', verifier: 'v9', reason: 'severity disputed', mechanism: 'CONFIRMED', reachability: 'FAULT_ONLY', severity: 'P2' })
  let r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('mechanism CONFIRMED but verdict REFUTED without corrected_claim')), 'confirmed mechanism cannot be wholesale refuted')
  // With a corrected claim the same shape is allowed (mechanism real, framing corrected).
  d = large()
  d.verifiers.push({ candidate: 'F1', verdict: 'REFUTED', verifier: 'v9', reason: 'P1 premise wrong, P2 remains', mechanism: 'CONFIRMED', reachability: 'FAULT_ONLY', severity: 'P2', corrected_claim: 'fault handlers hold last duty until IWDG', corrected_severity: 'P2' })
  d.verifiers.push({ candidate: 'F1-c', verdict: 'CONFIRMED', verifier: 'v10', reason: 'confirmed', follows: 'F1', mechanism: 'CONFIRMED', severity: 'P2' })
  d.findings.push({ id: 'P2-9', severity: 'P2', file: 'it.c', line: 5, quote: 'while (1) {}', claim: 'fault handlers do not coast' })
  d.verifiers[d.verifiers.length - 1].candidate = 'P2-9'
  d.verifiers_spawned = 4
  r = checkLedger(d)
  assert.equal(r.ok, true, r.errors.join('\n'))
  // mechanism CONFIRMED must state a severity.
  d = large(); d.verifiers.push({ candidate: 'F2', verdict: 'CONFIRMED', verifier: 'v9', reason: 'ok', mechanism: 'CONFIRMED' })
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('mechanism CONFIRMED but no severity')), 'confirmed mechanism needs severity')
  // bad enum / format rejected.
  d = large(); d.verifiers.push({ candidate: 'F3', verdict: 'CONFIRMED', verifier: 'v9', reason: 'ok', mechanism: 'MAYBE' })
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('files') === false && e.includes('mechanism must be CONFIRMED, REFUTED or UNVERIFIED')), 'bad mechanism enum rejected')
  d = large(); d.verifiers.push({ candidate: 'F4', verdict: 'CONFIRMED', verifier: 'v9', reason: 'ok', severity: 'high' })
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('verifiers') && e.includes('severity must look like P0, P1, P2 or P3')), 'bad severity format rejected')
})

test('v7.32 single route: large single-agent review with full gates passes; subagents rejected', () => {
  const single = () => { const d = large(); d.route = 'single'; d.hunters = []; d.verifiers = []; d.state_transitions = []; return d }
  let r = check(single())
  assert.equal(r.ok, true, r.errors.join('\n'))
  let d = single(); d.hunters = [{ name: 'hunter-a', scope: 'x', status: 'completed' }]
  r = check(d)
  assert.ok(r.errors.some(e => e.includes('route "single" must not list hunters/verifiers')), 'single with hunters rejected')
  d = single(); d.hunters_spawned = 1
  r = checkLedger(d)
  assert.ok(r.errors.some(e => e.includes('route "single" must have hunters_spawned=0')), 'single with spawn count rejected')
  // single still requires the mechanical gates: missing triage dispositions fails
  d = single(); d.triage = ['A=0 B=1 C=0']
  r = check(d)
  assert.equal(r.ok, false, 'single without triage dispositions fails the general gate')
})


test('v7.54 check-ledger expectTriage option and CLI parsing bind triage count', () => {
  const d = syncCounts(good())
  const n = checkLedger(d).counts.triage
  assert.equal(n, d.triage.length - 1)
  const ok = checkLedger(d, { expectTriage: n })
  assert.equal(ok.ok, true, ok.errors.join('; '))
  const bad = checkLedger(d, { expectTriage: n + 7 })
  assert.equal(bad.ok, false, 'stale/mismatched triage count must fail')
  assert.ok(bad.errors.some(e => /expect-triage/.test(e)))
  // CLI parser supports flag before or after file, and = form, rejects non-int
  assert.deepEqual(parseCliArgs(['.review-scratch/ledger.json', '--expect-triage', String(n)]), { file: '.review-scratch/ledger.json', expectTriage: n })
  assert.deepEqual(parseCliArgs(['--expect-triage=' + n, 'a.json']), { file: 'a.json', expectTriage: n })
  assert.ok(Number.isNaN(parseCliArgs(['a.json', '--expect-triage', 'abc']).expectTriage))
  // without expectTriage the check behaves as before
  assert.equal(checkLedger(d).ok, true)
})
