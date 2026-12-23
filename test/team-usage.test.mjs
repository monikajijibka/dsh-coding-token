import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, utimesSync, truncateSync, symlinkSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { openSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { collectTeamUsage, findRecentSession, reviewBudgetGate, collectTeamUsageCached, clearTeamUsageCache, parseEvents, readLogText, MAX_LOG_COMPRESSED_BYTES, MAX_LOG_LINE_BYTES, MAX_LOG_EVENTS, MAX_PROJCACHE_BYTES, MAX_TEAM_SUBAGENTS } from '../team-usage.js'

const here = fileURLToPath(new URL('.', import.meta.url))
const cli = join(here, '..', 'team-usage.js')

function fixture() {
  const base = mkdtempSync(join(tmpdir(), 'teamusage-'))
  const sessionsRoot = join(base, 'sessions')          // contains workspace dirs
  const wsDir = join(sessionsRoot, 'ws')
  const projcacheRoot = join(base, 'projcache')
  mkdirSync(wsDir, { recursive: true })
  mkdirSync(projcacheRoot, { recursive: true })
  const writeLog = (dir, events) => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'session.v4.jsonl.zstd'), events.map(e => JSON.stringify(e)).join('\n') + '\n')
    return join(dir, 'session.v4.jsonl.zstd')
  }
  const parent = writeLog(join(wsDir, 'session-parent'), [
    { type: 'session', id: 'session-parent', cwd: '/wk' },
    { type: 'assistant/message', data: { message: { usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 20, cacheWriteTokens: 0, reasoningTokens: 0, workbuddyCredits: 1.5 } } } },
    { type: 'assistant/message', data: { message: { usage: { inputTokens: 2, outputTokens: 1, cacheReadTokens: 4, cacheWriteTokens: 0, workbuddyCredits: 0.5 } } } },
    { type: 'subagent/catalog', data: { childId: 'child-h1', name: 'hunter-a', label: 'a', childCreatedAt: 1000000 } },
    { type: 'subagent/catalog', data: { childId: 'child-v1', name: 'verifier-1', label: 'v', childCreatedAt: 1000000 } },
    { type: 'subagent/catalog', data: { childId: 'child-m1', name: 'hunter-m', label: 'm', childCreatedAt: 1000000 } },
    { type: 'tool/ptc-dispatch', data: { name: 'interrupt_agent', arguments: { agent: 'hunter-a' } } },
  ])
  writeFileSync(join(projcacheRoot, 'child-h1.json'), JSON.stringify({ version: 7, record: { rows: { codingTokens: { val: { calls: 3, inputTokens: 7, outputTokens: 3, cacheReadTokens: 9, cacheWriteTokens: 0, reasoningTokens: 0 } } } } }))
  writeLog(join(wsDir, 'child-v1'), [
    { type: 'session', id: 'child-v1', cwd: '/wk' },
    { type: 'assistant/message', time: 1003000, data: { message: { usage: { inputTokens: 4, outputTokens: 2, cacheReadTokens: 6, cacheWriteTokens: 0, workbuddyCredits: 0.25 } } } },
  ])
  return { base, sessionsRoot, wsDir, projcacheRoot, parent }
}

test('v7.27 collectTeamUsage sums lead + children from projcache/log-fold and lists missing', () => {
  const fx = fixture()
  const res = collectTeamUsage({ sessionId: 'session-parent', roots: { sessionsRoot: fx.sessionsRoot, projcacheRoot: fx.projcacheRoot } })
  assert.deepEqual(res.lead, { inputTokens: 12, outputTokens: 6, cacheReadTokens: 24, cacheWriteTokens: 0, reasoningTokens: 0, credits: 2, calls: 2 })
  assert.equal(res.subagents.length, 2)
  const ha = res.subagents.find(s => s.name === 'hunter-a')
  assert.equal(ha.role, 'hunter')
  assert.equal(ha.interrupted, true)
  assert.equal(ha.source, 'projcache')
  assert.equal(ha.inputTokens, 7); assert.equal(ha.outputTokens, 3); assert.equal(ha.cacheReadTokens, 9)
  assert.equal(ha.elapsedSec, null) // hunter-a has projcache but no child log in this fixture
  assert.equal(res.subagents.find(s => s.name === 'verifier-1').elapsedSec, 3)
  const v1 = res.subagents.find(s => s.name === 'verifier-1')
  assert.equal(v1.role, 'verifier')
  assert.equal(v1.source, 'log-fold')
  assert.equal(v1.inputTokens, 4); assert.equal(v1.credits, 0.25)
  assert.deepEqual(res.missing.map(m => m.name), ['hunter-m'])
  assert.equal(res.team.totals.inputTokens, 23)
  assert.equal(res.team.totals.outputTokens, 11)
  assert.equal(res.team.totals.cacheReadTokens, 39)
  assert.equal(res.team.totalTokens, 73)
  assert.equal(res.team.interruptedTokens, 19)
  assert.equal(res.team.byRole.hunter.sessions, 1)
  assert.equal(res.team.byRole.verifier.sessions, 1)
  assert.equal(res.credits.childrenObserved, 1)
  assert.equal(res.credits.complete, false)
  assert.deepEqual(res.sources, { projcache: 1, 'log-fold': 1 })
  assert.equal(res.timing.timed, 1)
  assert.equal(res.timing.slowest.name, 'verifier-1')
  assert.equal(res.timing.averageSec, 3)
})

test('v7.29 elapsedSec ignores plugin:* events after the child turn ended', () => {
  const fx = fixture()
  const childLog = join(fx.wsDir, 'child-v1', 'session.v4.jsonl.zstd')
  appendFileSync(childLog, [
    { type: 'turn/end', time: 1004000, data: { turn: 0 } },
    { type: 'plugin:dsh-deep-ptc-mode/project', time: 2000000, data: { cards: [] } },
  ].map(e => JSON.stringify(e)).join('\n') + '\n')
  const res = collectTeamUsage({ sessionId: 'session-parent', roots: { sessionsRoot: fx.sessionsRoot, projcacheRoot: fx.projcacheRoot } })
  const v1 = res.subagents.find(s => s.name === 'verifier-1')
  assert.equal(v1.elapsedSec, 4, 'accepted turn/end at 1004000 -> 4s; late plugin ignored')
  assert.equal(res.timing.totalSec, 4, 'a late plugin event must not change timing totals')
  assert.equal(res.timing.averageSec, 4)
  assert.equal(res.timing.slowest.elapsedSec, 4)
})

test('v7.50 findRecentSession picks the newest workspace session even without a subagent catalog', () => {
  const fx = fixture()
  const writeLog = (dir, events) => { mkdirSync(dir, { recursive: true }); const p = join(dir, 'session.v4.jsonl.zstd'); writeFileSync(p, events.map(e => JSON.stringify(e)).join('\n') + '\n'); return p }
  const newer = writeLog(join(fx.wsDir, 'session-newer'), [
    { type: 'session', id: 'session-newer', cwd: '/wk' },
    { type: 'subagent/catalog', data: { childId: 'c', name: 'hunter-x', childCreatedAt: 1 } },
  ])
  const nocat = writeLog(join(fx.wsDir, 'session-nocat'), [{ type: 'session', id: 'session-nocat', cwd: '/wk' }])
  const now = Date.now() / 1000
  utimesSync(fx.parent, new Date((now - 300) * 1000), new Date((now - 300) * 1000))
  utimesSync(newer, new Date((now - 60) * 1000), new Date((now - 60) * 1000))
  utimesSync(nocat, new Date(now * 1000), new Date(now * 1000))
  const hit = findRecentSession(fx.sessionsRoot, '/wk', 120)
  assert.equal(hit.sessionId, 'session-nocat', 'a single-route session (no subagent catalog) must be selectable')
  assert.equal(findRecentSession(fx.sessionsRoot, '/other', 120), null)
  utimesSync(newer, new Date(now * 1000), new Date(now * 1000))
  utimesSync(nocat, new Date((now - 60) * 1000), new Date((now - 60) * 1000))
  assert.equal(findRecentSession(fx.sessionsRoot, '/wk', 120).sessionId, 'session-newer', 'the newest session still wins')
})

test('v7.27 team-usage CLI --json reports the fixture team via env roots', () => {
  const fx = fixture()
  // Sandbox-safe: no pipes; stdout goes to a temp file descriptor.
  const outFile = join(fx.base, 'cli-out.json')
  const fd = openSync(outFile, 'w')
  const sp = spawnSync(process.execPath, [cli, '--session', 'session-parent', '--json'], {
    env: { ...process.env, CODING_TOKEN_SESSIONS_ROOT: fx.sessionsRoot, CODING_TOKEN_PROJCACHE_ROOT: fx.projcacheRoot },
    stdio: ['ignore', fd, 'ignore'],
  })
  assert.equal(sp.status, 0, 'CLI exit code')
  const out = readFileSync(outFile, 'utf8')
  const res = JSON.parse(out)
  assert.equal(res.sessionId, 'session-parent')
  assert.equal(res.team.totalTokens, 73)
  assert.equal(res.subagents.length, 2)
})
test('v7.30 reviewBudgetGate stops at 30 lead steps or 3M team tokens and fails safe on missing data', () => {
  const ok = reviewBudgetGate({ lead: { calls: 2 }, team: { totalTokens: 73 } })
  assert.equal(ok.decision, 'CONTINUE')
  assert.deepEqual(ok.limits, { leadSteps: 30, teamTokens: 3000000 })
  assert.equal(reviewBudgetGate({ lead: { calls: 29 }, team: { totalTokens: 2999999 } }).decision, 'CONTINUE')
  const stepStop = reviewBudgetGate({ lead: { calls: 30 }, team: { totalTokens: 2999999 } })
  assert.equal(stepStop.decision, 'STOP')
  assert.deepEqual(stepStop.reasons, ['lead steps 30 >= 30'])
  const tokenStop = reviewBudgetGate({ lead: { calls: 29 }, team: { totalTokens: 3000000 } })
  assert.equal(tokenStop.decision, 'STOP')
  assert.deepEqual(tokenStop.reasons, ['team tokens 3000000 >= 3000000'])
  const missing = reviewBudgetGate({ lead: {}, team: {} })
  assert.equal(missing.decision, 'STOP')
  assert.deepEqual(missing.reasons, ['lead.calls unavailable', 'team.totalTokens unavailable'])
  const negative = reviewBudgetGate({ lead: { calls: -1 }, team: { totalTokens: -100 } })
  assert.equal(negative.decision, 'STOP')
  assert.deepEqual(negative.reasons, ['lead.calls unavailable', 'team.totalTokens unavailable'])
  const fractional = reviewBudgetGate({ lead: { calls: 1.5 }, team: { totalTokens: 2.25 } })
  assert.equal(fractional.decision, 'STOP')
  assert.deepEqual(fractional.reasons, ['lead.calls unavailable', 'team.totalTokens unavailable'])
  const incomplete = reviewBudgetGate({ lead: { calls: 1 }, team: { totalTokens: 1 }, missing: [{ name: 'child', reason: 'unreadable' }] })
  assert.equal(incomplete.decision, 'STOP')
  assert.deepEqual(incomplete.reasons, ['team usage incomplete: 1 subagent(s) unavailable'])
  const malformedMissing = reviewBudgetGate({ lead: { calls: 1 }, team: { totalTokens: 1 }, missing: 'unknown' })
  assert.equal(malformedMissing.decision, 'STOP')
  assert.deepEqual(malformedMissing.reasons, ['team usage missing-list unavailable'])
})

test('v7.30 team-usage --gate exits 0 for CONTINUE and 3 for STOP', () => {
  const fx = fixture()
  // The CONTINUE case must have complete child accounting; an intentionally
  // missing child is now treated as an unknown team total and correctly STOPs.
  writeFileSync(join(fx.projcacheRoot, 'child-m1.json'), JSON.stringify({
    version: 7,
    record: { rows: { codingTokens: { val: { calls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 } } } },
  }))
  const env = { ...process.env, CODING_TOKEN_SESSIONS_ROOT: fx.sessionsRoot, CODING_TOKEN_PROJCACHE_ROOT: fx.projcacheRoot }
  const runGate = (session, name) => {
    const outFile = join(fx.base, name)
    const fd = openSync(outFile, 'w')
    const sp = spawnSync(process.execPath, [cli, '--session', session, '--gate'], { env, stdio: ['ignore', fd, 'ignore'] })
    return { status: sp.status, gate: JSON.parse(readFileSync(outFile, 'utf8')) }
  }
  const cont = runGate('session-parent', 'gate-continue.json')
  assert.equal(cont.status, 0)
  assert.equal(cont.gate.decision, 'CONTINUE')
  assert.equal(cont.gate.leadSteps, 2)
  assert.equal(cont.gate.teamTokens, 73)
  const bigDir = join(fx.wsDir, 'session-over')
  mkdirSync(bigDir, { recursive: true })
  const events = [{ type: 'session', id: 'session-over', cwd: '/wk' }, ...Array.from({ length: 30 }, () => ({ type: 'assistant/message', data: { message: { usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 } } } }))]
  writeFileSync(join(bigDir, 'session.v4.jsonl.zstd'), events.map(e => JSON.stringify(e)).join('\n') + '\n')
  const stop = runGate('session-over', 'gate-stop.json')
  assert.equal(stop.status, 3)
  assert.equal(stop.gate.decision, 'STOP')
  assert.deepEqual(stop.gate.reasons, ['lead steps 30 >= 30'])
})

test('v7.34 collectTeamUsageCached reuses a fresh result within TTL and bypasses with ttl 0', () => {
  const fx = fixture()
  const roots = { sessionsRoot: fx.sessionsRoot, projcacheRoot: fx.projcacheRoot }
  clearTeamUsageCache()
  const a = collectTeamUsageCached({ sessionId: 'session-parent', roots }, 5000)
  const b = collectTeamUsageCached({ sessionId: 'session-parent', roots }, 5000)
  assert.equal(a, b, 'within TTL the same cached object is returned (no re-read)')
  const c = collectTeamUsageCached({ sessionId: 'session-parent', roots }, 0)
  assert.notEqual(c, a, 'ttl 0 forces a fresh collect')
  assert.equal(c.team.totalTokens, a.team.totalTokens)
  clearTeamUsageCache()
})

test('team log parser rejects oversized lines, excessive records, and compressed files', () => {
  assert.throws(() => parseEvents('x'.repeat(MAX_LOG_LINE_BYTES + 1)), /line exceeding the size limit/)
  const excessive = Array(MAX_LOG_EVENTS + 1).fill('{}').join('\n')
  assert.throws(() => parseEvents(excessive), /exceeds event count limit/)
  assert.throws(() => parseEvents('{not-json}\n'), /malformed JSON record; refusing to undercount usage/, 'a malformed complete line is still rejected')
  assert.deepEqual(parseEvents('{"type":"ok"}\n{"type":"still-writ'), [{ type: 'ok' }], 'only an unterminated trailing fragment is tolerated')
  const file = join(tmpdir(), 'teamusage-oversized-' + process.pid + '.log')
  writeFileSync(file, '')
  truncateSync(file, MAX_LOG_COMPRESSED_BYTES + 1)
  assert.throws(() => readLogText(file), /exceeds size limit/)
})


test('team usage ignores an oversized projection cache instead of reading it', () => {
  const fx = fixture()
  const cache = join(fx.projcacheRoot, 'child-h1.json')
  truncateSync(cache, MAX_PROJCACHE_BYTES + 1)
  const res = collectTeamUsage({ sessionId: 'session-parent', roots: { sessionsRoot: fx.sessionsRoot, projcacheRoot: fx.projcacheRoot } })
  assert.equal(res.subagents.some(s => s.name === 'hunter-a'), false)
  assert.equal(res.missing.some(s => s.name === 'hunter-a'), true)
})


test('team usage deduplicates repeated subagent catalog entries by child id', () => {
  const fx = fixture()
  appendFileSync(fx.parent, JSON.stringify({
    type: 'subagent/catalog',
    data: { childId: 'child-h1', name: 'hunter-a-renamed', childCreatedAt: 1000000 },
  }) + '\n')
  const res = collectTeamUsage({ sessionId: 'session-parent', roots: { sessionsRoot: fx.sessionsRoot, projcacheRoot: fx.projcacheRoot } })
  assert.equal(res.subagents.length, 2)
  assert.equal(res.team.totalTokens, 73)
  assert.equal(res.subagents.some(s => s.childId === 'child-h1'), true)
  assert.equal(res.subagents.filter(s => s.childId === 'child-h1').length, 1)
})

test('team usage caps unique subagent catalog processing and reports omitted entries', () => {
  const fx = fixture()
  const extras = Array.from({ length: MAX_TEAM_SUBAGENTS + 10 }, (_, i) => ({
    type: 'subagent/catalog',
    data: { childId: 'overflow-' + i, name: 'hunter-overflow-' + i, childCreatedAt: 1000000 },
  }))
  appendFileSync(fx.parent, extras.map(e => JSON.stringify(e)).join('\n') + '\n')
  const res = collectTeamUsage({ sessionId: 'session-parent', roots: { sessionsRoot: fx.sessionsRoot, projcacheRoot: fx.projcacheRoot } })
  assert.ok(res.missing.some(m => /omitted by safety limit/.test(m.name)))
  assert.ok(res.missing.some(m => /unique subagent limit/.test(m.reason)))
})


test('team usage rejects path traversal in parent and child session ids', () => {
  const fx = fixture()
  appendFileSync(fx.parent, JSON.stringify({
    type: 'subagent/catalog',
    data: { childId: '../../child-h1', name: 'hunter-escape', childCreatedAt: 1000000 },
  }) + '\n')
  const roots = { sessionsRoot: fx.sessionsRoot, projcacheRoot: fx.projcacheRoot }
  assert.throws(() => collectTeamUsage({ sessionId: '../session-parent', roots }), /session log not found/)
  const res = collectTeamUsage({ sessionId: 'session-parent', roots })
  assert.ok(res.missing.some(m => m.name === 'hunter-escape' && /path traversal/.test(m.reason)))
  assert.equal(res.team.totalTokens, 73, 'unsafe child id must not resolve another child cache')
})


test('usage storage reader rejects symlinks and special files', (t) => {
  const target = join(tmpdir(), 'teamusage-target-' + process.pid + '.log')
  const link = join(tmpdir(), 'teamusage-link-' + process.pid + '.log')
  writeFileSync(target, JSON.stringify({ type: 'session' }) + '\n')
  try {
    try { symlinkSync(target, link) } catch (error) {
      if (error && ['EPERM', 'EACCES', 'ENOTSUP', 'ENOSYS'].includes(error.code)) { t.skip('symlink creation is not permitted in this environment'); return }
      throw error
    }
    assert.throws(() => readLogText(link), /not a regular file/)
  } finally {
    try { unlinkSync(link) } catch {}
    try { unlinkSync(target) } catch {}
  }
})
