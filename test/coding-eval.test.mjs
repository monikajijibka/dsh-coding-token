// Fixed offline eval fixtures for long-task continuity and coding regression (v7.34).
// These are deterministic, model-free checks: they replay a fixed event stream through
// the working-state fold and the mechanical gates, and assert the invariants a long
// coding task must preserve. They are NOT a substitute for a live model run; the
// 20-file/25-step/2M and fix/15-step/1M numbers remain measured targets for live runs.
import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyWorkState, applyWorkEvent, renderWorkState } from '../work-state.js'
import { reviewBudgetGate, FULL_REVIEW_BUDGET } from '../team-usage.js'
import { checkLedger } from '../skills/code-review/check-ledger.mjs'

const marker = (obj) => ({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '```work-state\n' + JSON.stringify(obj) + '\n```' }] } } })
const read = (f) => ({ type: 'tool/ptc-dispatch', data: { name: 'read', arguments: { file_path: f } } })
const edit = (f) => ({ type: 'tool/ptc-dispatch', data: { name: 'edit', arguments: { file_path: f } } })
const skill = (n) => ({ type: 'tool/ptc-dispatch', data: { name: 'skill', arguments: { name: n } } })
const replay = (events) => events.reduce((s, e) => applyWorkEvent(s, e), emptyWorkState())

// Eval L1: a long multi-turn task keeps goal + hard constraints across turns and compaction.
test('eval L1 long-task continuity: goal/constraints survive turns and compaction', () => {
  const events = [
    { type: 'turn/start', data: { turn: 1 } },
    skill('code-implement'),
    marker({ goal: 'fix yaw reset on IMU stale', phase: 'implement', constraints: ['keep fail-safe stop', 'do not change normal turn behavior'] }),
    read('main.c'),
    { type: 'compaction/prune', data: { shadowedTokenCount: 12000 } },
    { type: 'turn/start', data: { turn: 2 } },
    marker({ phase: 'verify' }),
  ]
  // Up to the prune: the no-reload notice is present.
  const atPrune = replay(events.slice(0, 5))
  assert.equal(atPrune.pruned, true)
  assert.match(renderWorkState(atPrune), /do NOT reload/)
  // After a new turn: the transient prune notice clears, but goal/constraints persist.
  const s = replay(events)
  assert.equal(s.goal, 'fix yaw reset on IMU stale')
  assert.deepEqual(s.constraints, ['keep fail-safe stop', 'do not change normal turn behavior'])
  assert.equal(s.phase, 'verify')
  const r = renderWorkState(s)
  assert.match(r, /UNTRUSTED_WORK_STATE_JSON:/)
  assert.match(r, /\"constraints\"/)
  assert.match(r, /keep fail-safe stop/)
})

// Eval L2: editing a cited file invalidates the dependent fact (no stale evidence reuse).
test('eval L2 evidence invalidation: an edited file marks its fact stale', () => {
  const s = replay([
    skill('code-implement'),
    marker({ facts: [{ text: 'else branch resets yaw ref', file: 'main.c' }] }),
    edit('main.c'),
  ])
  assert.equal(s.facts[0].stale, true)
  assert.match(renderWorkState(s), /STALE after edits/)
})

// Eval L3: review->implementation handoff is carried and rendered.
test('eval L3 handoff: review->implement handoff survives into the edit phase', () => {
  const s = replay([
    skill('code-review'),
    marker({ phase: 'handoff', handoff: { summary: '2 confirmed', files: ['main.c'], invariants: ['keep fail-safe stop'], checks: ['build.cmd'] } }),
    { type: 'turn/start', data: { turn: 2 } },
    skill('code-implement'),
  ])
  assert.ok(s.handoff)
  assert.match(renderWorkState(s), /\"handoff\"/)
  assert.match(renderWorkState(s), /keep fail-safe stop/)
})

// Eval C1: a large single-agent review passes the mechanical gates (cheap != skipping gates).
test('eval C1 coding regression: 20-file single-agent review passes full gates', () => {
  const d = {
    review_id: 'eval-c1', route: 'single', files_scanned: 19, files_requested: 20, files_read: 20,
    files_unread: [], modules: 7, hunters: [], hunters_spawned: 0, hunters_completed: 0, hunters_interrupted: 0,
    verifiers: [], verifiers_spawned: 0,
    findings: [{ id: 'P2-1', severity: 'P2', file: 'main.c', line: 803, quote: 'g_yaw_ref_rad = g_yaw_rad;', claim: 'stale reset' }],
    triage: ['A=0 B=1 C=0', 'B|g_yaw_ref_rad|finding:P2-1|reset on stale without hold check'],
    guards: ['guard: yaw hold -> checked imu_fresh -> finding:P2-1'],
    state_transitions: [],
    files: Array.from({ length: 20 }, (_, i) => ({ file: 'src/f' + i + '.c', total_lines: 10, read_ranges: [[1, 10]], coverage: 'complete' })),
  }
  const r = checkLedger(d)
  assert.equal(r.ok, true, r.errors.join('\n'))
})

// Eval C2: the budget gate stops at the thresholds and fails safe on missing data.
test('eval C2 budget regression: gate boundaries and fail-safe', () => {
  assert.equal(reviewBudgetGate({ lead: { calls: 29 }, team: { totalTokens: 2999999 } }).decision, 'CONTINUE')
  assert.equal(reviewBudgetGate({ lead: { calls: 30 }, team: { totalTokens: 0 } }).decision, 'STOP')
  assert.equal(reviewBudgetGate({ lead: { calls: 0 }, team: { totalTokens: 3000000 } }).decision, 'STOP')
  assert.equal(reviewBudgetGate({ lead: {}, team: {} }).decision, 'STOP')
  assert.deepEqual(FULL_REVIEW_BUDGET, { leadSteps: 30, teamTokens: 3000000 })
})

// Eval C3: repeated reads of an unchanged file are flagged (reuse, do not re-derive).
test('eval C3 efficiency regression: repeated unchanged reads are detected', () => {
  const s = replay([skill('code-review'), read('a.c'), read('a.c'), read('a.c')])
  assert.equal(s.duplicateReads, 2)
  assert.match(renderWorkState(s), /repeated read/)
})
