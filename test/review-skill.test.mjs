import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { checkFindings, parseLedger } from '../skills/code-review/verify-quotes.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const skillPath = join(root, 'skills', 'code-review', 'SKILL.md')
const fixture = join(here, 'fixtures', 'quote-sample.c')

// Zero-dependency guard for the YAML frontmatter subset this skill uses: flat `key: value`
// lines with plain scalars (no unquoted `: ` or ` #`, which js-yaml rejects as mapping/comment).
// Regression: v7.16 wrote `divide-and-verify: 2-3 ...` in the unquoted description, making
// the whole skill unparsable while string-matching tests still passed.
function parseSkillFrontmatter(s) {
  assert.ok(s.startsWith('---\n'), 'frontmatter must open with --- on its own line')
  const end = s.indexOf('\n---', 4)
  assert.ok(end > 0, 'frontmatter must close with --- on its own line')
  const meta = {}
  for (const raw of s.slice(4, end).split('\n')) {
    if (!raw.trim()) continue
    const m = raw.match(/^([A-Za-z0-9_-]+): (.*)$/)
    assert.ok(m, 'frontmatter line must be "key: value": ' + raw.slice(0, 60))
    const key = m[1], value = m[2]
    assert.ok(!(key in meta), 'duplicate frontmatter key: ' + key)
    if (value.startsWith('"') || value.startsWith("'")) {
      const q = value[0]
      assert.ok(value.length >= 2 && value.endsWith(q), 'quoted scalar must close: ' + key)
      meta[key] = value.slice(1, -1)
    } else {
      assert.ok(!value.includes(': '), 'unquoted YAML scalar must not contain colon-space: ' + key)
      assert.ok(!value.includes(' #'), 'unquoted YAML scalar must not contain " #": ' + key)
      meta[key] = value
    }
  }
  return meta
}

test('code-review skill exists with valid frontmatter and the evidence workflow', () => {
  assert.ok(existsSync(skillPath), 'skills/code-review/SKILL.md must exist')
  // v7.23: the skill is split into a lean SKILL.md core + references/*.md loaded on demand;
  // assert over the combined content so moving a block to references/ does not drop its rule.
  const skillDir = join(root, 'skills', 'code-review')
  const refDir = join(skillDir, 'references')
  let s = readFileSync(skillPath, 'utf8')
  const coreText = s
  // v7.25/v7.26: SKILL.md is the lean core; long checklists/templates/divide rules live in references/.
  assert.ok(coreText.length <= 28000, `SKILL.md core must stay lean (got ${coreText.length} chars; v7.24 was ~45.6k, v7.25 ~32.3k; v7.45 raised 26k->27k; v7.47 raised to 28k for reasoning/output hygiene)`)
  if (existsSync(refDir)) for (const fn of readdirSync(refDir).sort()) if (fn.endsWith('.md')) s += '\n' + readFileSync(join(refDir, fn), 'utf8')
  assert.ok(s.startsWith('---'), 'frontmatter opens with ---')
  const fm = s.slice(0, s.indexOf('---', 3))
  assert.match(fm, /name:\s*code-review/)
  assert.match(fm, /description:\s*\S/)
  for (const kw of ['skeptic', 'verify-quotes.mjs', 'ledger', 'NEVER invent', 'cross-module', 'No issue', 'verbatim', 'DISPROVE']) {
    assert.ok(s.includes(kw), 'skill must cover: ' + kw)
  }
  // v7.5 speed guards: conditional delegation, capped fan-out, JSON-only output, no duplicate main reads
  assert.ok(s.includes('do NOT spawn subagents'), 'small/medium audit must stay in main thread')
  assert.ok(s.includes('AT MOST 2-3'), 'fan-out capped at 2-3')
  assert.ok(s.includes('HARD output cap'), 'subagent output must be capped')
  assert.ok(s.includes('no prose/essay'), 'subagents return JSON findings only')
  assert.ok(s.includes('does NOT deep-read HAL'), 'main thread must not duplicate deep reads while waiting')
  assert.ok(s.includes('do not poll children repeatedly'), 'no repeated polling')
  // v7.6: fast default path + targeted hit list; deep mode optional
  assert.ok(s.includes('Default fast workflow'), 'skill defaults to fast single-agent workflow')
  assert.ok(s.includes('high-yield hit list'), 'targeted recall checklist')
  for (const sec of ['Guards & bypasses', 'ISR vs main loop', 'Hardware register semantics', 'Failures & state machines', 'Numeric', 'Contracts']) {
    assert.ok(s.includes(sec), 'hit list must include: ' + sec)
  }
  assert.ok(s.includes('Optional deep mode'), 'deep mode must be optional, not the default')
  assert.ok(s.includes('one agent, ~20-30 steps, ~100k output tokens'), 'default budget must be stated')
  // v7.7: mandatory bypass pass (guards vs all writers; global gate vs single-instance commands)
  assert.ok(s.includes('### 3. Bypass pass'), 'bypass pass must be a numbered step')
  assert.ok(s.includes('EVERY caller/writer of R'), 'must grep all callers/writers of the guarded resource')
  assert.ok(s.includes('single-instance command'), 'must check global gate vs single-instance commands')
  assert.ok(s.includes('guard: <name> -> only guarded writer <path>'), 'must record guard checks in the report')
  assert.ok(s.includes('Do NOT skip it'))
  // v7.8 (pstack encode-lessons-in-structure / interrogate): mechanical triage + cross-model skeptic
  assert.ok(s.includes('triage.mjs'), 'skill must wire the mechanical triage script')
  assert.ok(s.includes('NOT findings'), 'triage output must be framed as hints, not findings')
  assert.ok(s.includes('declared in a header, defined nowhere'), 'contracts triage list')
  assert.ok(s.includes('shared-state / gate candidates'), 'multi-writer globals triage list')
  assert.ok(s.includes('low-level writers/gates'), 'multi-caller functions triage list')
  assert.ok(s.includes('(interrogate)') && s.includes('DIFFERENT model'), 'deep mode should use a different model for the skeptic when available')
  assert.ok(existsSync(join(root, 'skills', 'code-review', 'triage.mjs')), 'triage.mjs must exist next to the skill')
  // v7.9: triage dispositions, same-register evidence for RMW races, accepted design is not a defect
  assert.ok(s.includes('Triage disposition (mandatory, CHEAP)'), 'every triage entry needs a cheap disposition')
  assert.ok(s.includes('HARD BUDGET: <=~40 steps and <=~120k output tokens'), 'hard budget must be stated')
  assert.ok(s.includes('only writer-like C entries'), 'deep-check only writer-like C entries')
  assert.ok(s.includes("'main-loop only' != 'guarded'"), 'counter-example for guarded low-level writers')
  assert.ok(s.includes('explicitly states that specific behaviour is intended'), 'accepted design must be explicit about the specific behaviour')
  assert.ok(s.includes('does not excuse an observable defect'), 'config switch cannot excuse observable defects')
  assert.ok(s.includes('Never re-read the same file/range just to re-derive settled facts'), 'no repeated re-reads')
  assert.ok(s.includes('every A/B/C entry'), 'A/B/C all covered')
  assert.ok(s.includes('WRITES THE SAME REGISTER/field'), 'RMW race needs same-register writer evidence')
  assert.ok(s.includes('BSRR/BRR/ODR vs CRL/CRH'), 'different register is not a race')
  assert.ok(s.includes('Design-accepted behaviour is not a defect'), 'accepted design must not be numbered P1/P2')
  const triageSrc = readFileSync(join(root, 'skills', 'code-review', 'triage.mjs'), 'utf8')
  assert.ok(triageSrc.includes('Give EVERY A/B/C entry a disposition'), 'triage footer must remind dispositions')
  // v7.11: concrete triage path + fallback, preload timing rule, budget never skips mandatory items
  assert.ok(s.includes('node coding-token/skills/code-review/triage.mjs'), 'skill must give the workspace-relative triage command')
  assert.ok(s.includes('never silently skip triage'), 'triage failure must be reported and replaced by manual checks')
  assert.ok(s.includes('do the three checks below by grep manually'), 'manual fallback required')
  assert.ok(s.includes('Preload timing rule'), 'preload timing rule must be explicit')
  assert.ok(s.includes('the OLD compare stays active until the next update event'), 'old compare remains active until UEV')
  assert.ok(s.includes('must NOT be listed as checked-safe'), 'preload ordering must not be cleared as safe')
  assert.ok(s.includes('the budget NEVER skips mandatory items'), 'budget must not skip mandatory checks')
  // v7.12: written triage ledger + coverage summary, per-guard table, real quote-check run, mechanical source-class sweeps, report hygiene
  assert.ok(s.includes('Triage ledger = a written artifact'), 'triage ledger must be a written artifact, not mental notes')
  assert.ok(s.includes('.review-scratch/ledger.json'), 'ledger must have a concrete workspace path')
  assert.ok(s.includes('1 + A + B + C lines'), 'ledger must account for every A/B/C entry')
  assert.ok(s.includes('Triage coverage summary'), 'report must contain a triage coverage summary')
  assert.ok(s.includes("Every guard/gate goes into the report's Guard-bypass table"), 'every guard must be in the report guard table')
  assert.ok(s.includes('Guard-bypass table'), 'report must contain a guard-bypass table')
  assert.ok(s.includes('ACTUALLY RUN the quote check'), 'verify-quotes must actually execute')
  assert.ok(s.includes('node coding-token/skills/code-review/verify-quotes.mjs .review-scratch/ledger.json'), 'quote-check command must be concrete')
  assert.ok(s.includes('verify-quotes: N/N pass'), 'report must state the actual quote-check result')
  assert.ok(s.includes('fix or drop every FAIL'), 'FAIL handling must be specified')
  assert.ok(s.includes('Mandatory source-class sweeps'), 'mechanical source-class sweeps required')
  assert.ok(s.includes('Guarded low-level writer'), 'guarded low-level writer sweep required')
  assert.ok(s.includes('Fatal handlers stop actuators'), 'fatal-handler sweep required')
  assert.ok(s.includes('Mode-switch stale state'), 'mode-switch stale-state sweep required')
  assert.ok(s.includes('Global gate vs single-instance command'), 'global gate vs single-instance command sweep required')
  assert.ok(s.includes('not a project allowlist'), 'sweeps must be generic classes, not a project allowlist')
  assert.ok(s.includes('The report is INCOMPLETE without these parts'), 'final report schema must be mandatory')
  assert.ok(s.includes('Self-refuted checks are never numbered'), 'self-refuted checks must not keep finding numbers')
  assert.ok(s.includes('A self-refuted check never keeps a finding number'), 'draft cleanup must be explicit')
  assert.ok(triageSrc.includes('Guard-bypass clues'), 'triage must emit a guard-bypass clue section')
  assert.ok(triageSrc.includes('wrapper-cand'), 'triage must annotate wrapper-candidate callers')
  assert.ok(triageSrc.includes('through the same guard'), 'triage footer must point clues at the guard check')
  // v7.13: disprove every numbered finding (off-by-one witness), verify-quotes scope, triage A evidence rule, stable ids, guard table in report body, --ledger skeleton tool
  assert.ok(s.includes('--ledger <out.json>'), 'skill must document the --ledger skeleton option')
  assert.ok(s.includes('triage.mjs <src dirs...> --ledger .review-scratch/ledger.json'), 'skill must give the concrete --ledger command')
  assert.ok(s.includes('Windows PowerShell 5.1 writes UTF-16'), 'skill must warn against PowerShell > redirection for JSON')
  assert.ok(s.includes('Every finding gets a stable `id`'), 'findings must carry a stable ledger id')
  assert.ok(s.includes('assigned once in the ledger'), 'finding ids must be assigned once in the ledger')
  assert.ok(s.includes('never renumber findings between ledger and report'), 'ids must stay identical between ledger and report')
  assert.ok(s.includes('assigned once in the ledger'), 'stable id rule')
  assert.ok(s.includes('Off-by-one / truncation / boundary claims need a concrete witness'), 'boundary claims need a concrete witness')
  assert.ok(s.includes('does NOT drop the last stored character'), 'vsnprintf truncation counter-example required')
  assert.ok(s.includes('Re-open EVERY numbered finding once and try to DISPROVE it'), 'every numbered finding must be re-opened to disprove')
  assert.ok(s.includes('does NOT prove the claim is true'), 'verify-quotes only checks quote existence')
  assert.ok(s.includes('A PASS means the quote is real, not that the defect is real'), 'quote pass is not claim truth')
  assert.ok(s.includes('Triage A rule'), 'triage A evidence rule required')
  assert.ok(s.includes('NEVER invent a purpose for an undefined symbol'), 'no invented purpose for undefined declarations')
  assert.ok(s.includes('no definition and no call site in the scanned Src/Inc'), 'A rule must require a grep fact')
  assert.ok(s.includes('PRINT the actual lines in the report body under a `### Guard-bypass table` heading'), 'guard table must be printed in report body')
  assert.ok(s.includes('leaving the table only in the ledger, does NOT satisfy this'), 'ledger-only guard table does not count')
  assert.ok(triageSrc.includes('--ledger <out.json>'), 'triage usage must mention --ledger')
  assert.ok(triageSrc.includes('buildLedgerSkeleton'), 'triage must export ledger skeleton builder')
  // v7.16: divide-and-verify for large reviews (short independent reasoning units) + mechanical ledger gate; v7.14 rc.4 deny and triage E clues retained
  assert.ok(s.includes('divide-and-verify'), 'large reviews must use divide-and-verify')
  assert.ok(s.includes('single-agent default'), 'v7.32 routing defaults to single-agent')
  assert.ok(s.includes('route `single`'), 'v7.32 single route for large single-agent reviews')
  assert.ok(s.includes('Routing by size'), 'routing by size must be explicit')
  assert.ok(s.includes('<=~8 files'), 'fast-path size threshold stated')
  assert.ok(s.includes('Large-review workflow: divide-and-verify'), 'dedicated divide-and-verify section required')
  assert.ok(s.includes('Stage 0 - Coordinator prep'), 'stage 0 required')
  assert.ok(s.includes('Stage 1 - Parallel read-only hunters'), 'stage 1 hunters required')
  assert.ok(s.includes('Stage 2 - Independent verifier per candidate'), 'stage 2 verifiers required')
  assert.ok(s.includes('Stage 3 - Coordinator aggregation'), 'stage 3 aggregation required')
  assert.ok(s.includes('ONE JSON array only'), 'hunter output must be JSON only')
  assert.ok(s.includes("verdict: 'CONFIRMED'|'REFUTED'"), 'verifier must return CONFIRMED or REFUTED')
  assert.ok(s.includes('Only CONFIRMED candidates become numbered findings'), 'only CONFIRMED candidates are numbered')
  assert.ok(s.includes('a REFUTED candidate must never be numbered'), 'refuted candidates never numbered')
  assert.ok(s.includes('fresh context; never the hunter that proposed it'), 'verifier must use a fresh context')
  assert.ok(s.includes('never skip verification for a numbered finding'), 'no numbered finding without verification')
  assert.ok(s.includes('keep the highest-severity/highest-confidence ones as numbered candidates'), 'candidate cap required')
  assert.ok(s.includes('A cross-module candidate the coordinator notices must go through the same verifier step'), 'cross-module candidates also verified')
  assert.ok(s.includes('check-ledger.mjs'), 'check-ledger script must be wired')
  assert.ok(s.includes('node coding-token/skills/code-review/check-ledger.mjs .review-scratch/ledger.json'), 'concrete check-ledger command required')
  assert.ok(s.includes('ledger: OK (findings N, triage M, guards K)'), 'expected check-ledger output stated')
  assert.ok(s.includes('mechanical ledger gate first'), 'check-ledger must run before quote check')
  assert.ok(s.includes('triage is a header `A=<n> B=<n> C=<n>` plus exactly A+B+C lines'), 'ledger structural rules stated')
  assert.ok(s.includes('a report claiming'), 'ledger gate must reject claimed-but-empty coverage')
  assert.ok(s.includes('hunter/verifier counts'), 'report states divide-and-verify counts')
  assert.ok(triageSrc.includes('Mode-switch cleanup clues'), 'triage E clues retained from v7.14')
  assert.ok(triageSrc.includes('modeSwitchClues'), 'triage must compute modeSwitchClues')
  assert.ok(triageSrc.includes('Guard-bypass clues'), 'triage D clues retained')
  // v7.17: full-scope routing counted in ledger, mechanical route/hunter/verifier gate, gate-policy OK-without-action counterexample, stable HardFault severity anchor, complete file table
  assert.ok(s.includes('Count the FULL requested scope, never only .c files'), 'v7.17 routing must count every requested file, not only .c')
  assert.ok(s.includes('that number is authoritative for `files_scanned`'), 'triage files scanned is authoritative for files_scanned')
  assert.ok(s.includes('`files_scanned` auto-filled from triage'), 'triage skeleton must auto-fill files_scanned')
  assert.ok(s.includes('Immediately fill the route/scope record before deep reading'), 'route/scope record must be filled before deep reading')
  assert.ok(s.includes('route `fast`, `single` or `fallback`, `hunters` and `verifiers` stay `[]`'), 'fast/single/fallback keep hunters/verifiers empty')
  assert.ok(s.includes('`check-ledger.mjs` rejects route `fast` when files_scanned/files_requested/files_read reach >=~12 files or modules >=6'), 'route fast must be mechanically rejected for large scopes')
  assert.ok(s.includes('Record EVERY candidate verifier result as `{candidate, verdict, verifier, reason}`'), 'every candidate verifier result must be recorded')
  assert.ok(s.includes('every numbered finding has a matching `CONFIRMED` verifier record'), 'numbered findings need CONFIRMED verifier records')
  assert.ok(s.includes('each numbered finding needs a matching CONFIRMED entry in `verifiers`'), 'ledger shape must require a CONFIRMED verifier entry per finding')
  assert.ok(s.includes('Gate-policy comments do NOT excuse OK-without-action'), 'v7.17 gate-policy comment must not excuse OK-without-action')
  assert.ok(s.includes('it is NOT acceptance of a single-instance command that still echoes OK and is silently cancelled on the next tick'), 'hold-stop comment cannot accept OK-but-no-op')
  assert.ok(s.includes('OK is returned even though the motion may be skipped while another wheel is faulted'), 'accepted design requires explicitly accepted reply semantics')
  assert.ok(s.includes('Fault-handler severity anchor (keep stable across rounds)'), 'fault-handler severity anchor required')
  assert.ok(s.includes('HardFault/MemManage/BusFault/UsageFault handlers reachable only on a CPU fault and covered by an independent watchdog (e.g. IWDG) default to **P2**'), 'fault handlers covered by watchdog default to P2')
  assert.ok(s.includes('including headers and non-C files inside requested folders'), 'file table must include headers and non-C files')
  assert.ok(s.includes('do not list only .c files and do not silently omit files'), 'file table must not be .c-only')
  assert.ok(s.includes('route `divide` lacks 2-3 hunters or verifier records'), 'check-ledger rejection list must mention divide hunter/verifier records')
  assert.ok(triageSrc.includes('Also fill the ledger route record before deep reading'), 'triage footer must remind the route record')
  assert.ok(triageSrc.includes('never only .c'), 'triage footer must say never count only .c')
  // v7.20: corrected-candidate mandatory re-verification, files_unread accounting, quantitative discipline, hunter hard budget, coordinator discipline
  assert.ok(s.includes('Corrected candidates are NEW candidates (mandatory)'), 'corrected candidates must be re-verified as new candidates')
  assert.ok(s.includes('follows` = the original candidate label'), 'corrected follow-up must follow the original candidate label')
  assert.ok(s.includes('A corrected P0-P2 candidate with no fresh-verifier follow-up, a follow-up by the same verifier, or a CONFIRMED follow-up that is not a numbered finding fails check-ledger'), 'corrected-chain enforcement must be stated')
  assert.ok(s.includes('files_unread'), 'unread requested files must be tracked in files_unread')
  assert.ok(s.includes('files_read` must equal the count of distinct requested files actually opened by lead or subagents'), 'files_read counts only actually read requested files')
  assert.ok(s.includes('never count an unread file such as an unbuilt legacy main_v1.c as read'), 'unread files must never be counted as read')
  assert.ok(s.includes('Quantitative claims come from the actual dynamics at the stated trigger state, never from a limiter ceiling'), 'quantitative claims must derive from actual dynamics')
  assert.ok(s.includes('PID integral grows at Ki x error per second'), 'PID integral growth example required')
  assert.ok(s.includes('Slew/current/rate limits'), 'limits are only upper bounds')
  assert.ok(s.includes('Hunter budget (hard wall, v7.29)'), 'hunter hard budget must be stated')
  assert.ok(s.includes('~120 s of activation'), 'hunter wall-clock budget must be stated')
  assert.ok(s.includes('at most ~30 s grace'), 'hunter grace window must be stated')
  assert.ok(s.includes('interrupt_agent'), 'overrunning hunters must be interrupted/replaced')
  assert.ok(s.includes('Never wait 400-500 s on one hunter'), 'must not wait 400-500 s per hunter')
  assert.ok(s.includes('INCLUDING interrupted/replaced subagents'), 'report must disclose interrupted/replaced subagents')
  assert.ok(s.includes('Report every corrected P0-P2 candidate'), 'report must disclose corrected follows-chain outcomes')
  assert.ok(triageSrc.includes('files_unread'), 'triage skeleton must include files_unread')
  // v7.21: strict replacement hunter budgets, wait/list discipline, per-spawn hunter accounting and report disclosure
  assert.ok(s.includes('stop_at = spawn + 150 s'), 'hard stop deadline must be spawn + 150 s')
  assert.ok(s.includes('Every replacement hunter gets its own fresh 120 s clock'), 'replacement hunters get a fresh 120 s clock')
  assert.ok(s.includes('timedOut: false` IS the completion or notification'), 'non-timeout wait result is already the notification')
  assert.ok(s.includes('do NOT call `list_agents` afterwards'), 'must not call list_agents after non-timeout wait')
  assert.ok(s.includes('Call `list_agents` ONLY when `wait_agent` returned `timedOut: true`'), 'list_agents restricted to timeout or interrupt/replacement')
  assert.ok(s.includes('never call it after a non-timeout wait'), 'non-timeout list_agents explicitly forbidden')
  assert.ok(s.includes('one entry per actual spawn'), 'one hunter entry per spawn')
  assert.ok(s.includes('NEVER merge multiple hunters into one entry'), 'merging hunter runs is forbidden')
  assert.ok(s.includes('hunters_spawned'), 'ledger must record hunters_spawned')
  assert.ok(s.includes('hunters_completed'), 'ledger must record hunters_completed')
  assert.ok(s.includes('hunters_interrupted'), 'ledger must record hunters_interrupted')
  assert.ok(s.includes('verifiers_spawned'), 'ledger must record verifiers_spawned')
  assert.ok(s.includes('replaced_by'), 'interrupted hunters must record replaced_by')
  assert.ok(s.includes('subagents: hunters_spawned=<n> completed=<n> interrupted=<n>'), 'report must print the subagent disclosure line')
  assert.ok(s.includes('corrected P0-P2 follows'), 'report must disclose corrected P0-P2 follows outcome')
  assert.ok(s.includes('interrupted/replaced subagents'), 'report counts include interrupted/replaced subagents')
  assert.ok(triageSrc.includes('hunters_spawned') && triageSrc.includes('verifiers_spawned'), 'triage skeleton must include subagent count fields')
  // v7.22: full-tree scope enumeration (collapsed Inc/Startup included) and remaining-grace immediate interrupt
  assert.ok(s.includes('Scope enumeration (mandatory'), 'scope enumeration rule required')
  assert.ok(s.includes('triage.mjs build/Core/Inc build/Core/Src --ledger .review-scratch/ledger.json'), 'triage must cover Inc+Src')
  assert.ok(s.includes('never run triage on `Src` alone when `Inc` is in the requested tree'), 'Src-only triage forbidden when Inc requested')
  assert.ok(s.includes('`files_scanned` may be smaller than `files_requested`'), 'files_scanned may be smaller than requested')
  assert.ok(s.includes('never shrink `files_requested` to exclude it'), 'do not shrink files_requested to drop in-scope files')
  assert.ok(s.includes('a Core tree with collapsed `Inc`+`Startup` was reduced to the 10 expanded `Src` `.c` files'), 'v7.21 scope failure recorded')
  assert.ok(s.includes('remaining grace, NOT a fixed 30 s'), 'wait must use remaining grace')
  assert.ok(s.includes('wait_agent({timeout_ms: remaining})'), 'remaining grace wait form required')
  assert.ok(s.includes('if any hunter is still running and `now >= stop_at`, call `interrupt_agent` for it right away and do not start another wait for that hunter'), 'immediate interrupt at stop_at required')
  assert.ok(s.includes('let wrap happen at ~227 s and interrupt at ~340 s instead of stopping at spawn+150 s'), 'v7.29 overrun recorded')
  assert.ok(s.includes('Scope sanity check'), 'report must include scope sanity check')
  assert.ok(s.includes('A screenshot with collapsed `Inc` and `Startup` still requests those folders'), 'collapsed folders still requested')
  // v7.23: verifier mechanism/severity split, state-transition table, per-round identity, coverage manifest, wait minimum, references split
  assert.ok(s.includes('Split mechanism from severity (mandatory)'), 'verifier mechanism/severity split required')
  assert.ok(s.includes('A CONFIRMED mechanism must NOT be wholesale REFUTED'), 'confirmed mechanism cannot be dismissed over severity')
  assert.ok(s.includes('reachability'), 'verifier reachability dimension required')
  assert.ok(s.includes('State-transition table (mandatory'), 'state-transition table required')
  assert.ok(s.includes('initial state | operation | immediate reply | next tick/cycle | final effect'), 'state-transition table columns required')
  assert.ok(s.includes('Judge a command by its FINAL effect'), 'judge commands by final effect')
  assert.ok(s.includes('Per-round identity (mandatory)'), 'per-round review_id required')
  assert.ok(s.includes('NEVER copy another round'), 'no reuse of other round records')
  assert.ok(s.includes('Per-file coverage manifest (mandatory)'), 'per-file coverage manifest required')
  assert.ok(s.includes('triage.mjs <roots...> --scope'), 'scope enumeration command required')
  assert.ok(s.includes('complete + partial` must equal `files_read'), 'coverage must match files_read')
  assert.ok(s.includes('host-declared MINIMUM timeout'), 'wait minimum timeout boundary required')
  assert.ok(s.includes('do NOT issue a wait that would run past stop_at'), 'no overshoot wait below minimum')
  assert.ok(existsSync(join(refDir, 'embedded.md')), 'references/embedded.md must exist')
  assert.ok(readFileSync(join(refDir, 'embedded.md'), 'utf8').includes('Mandatory source-class sweeps'), 'embedded reference keeps the sweeps')
  assert.ok(s.includes('references/embedded.md'), 'SKILL must point to the embedded reference')
  // v7.24: severity anchor evidence, state_transitions ledger table, taken_over_by/disclosure list, early-wake clock, concurrency precheck
  assert.ok(s.includes('escalation_evidence'), 'verifier escalation_evidence field required')
  assert.ok(s.includes('assigning P0 or P1 for ANY reachability requires non-empty `escalation_evidence`'), 'any P0/P1 requires escalation_evidence')
  assert.ok(s.includes('For FAULT_ONLY: the proven normal-input path or deterministic pre-reset safety failure'), 'FAULT_ONLY escalation needs normal-input path')
  assert.ok(s.includes('check-ledger rejects any P0/P1 without it'), 'anchor is mechanically enforced')
  assert.ok(s.includes('An `UNREACHABLE` defect cannot be numbered P0/P1'), 'unreachable P0/P1 forbidden')
  assert.ok(s.includes('state_transitions` array as an object `{initial, operation, immediate, next, final}`'), 'state_transitions ledger table required')
  assert.ok(s.includes('a `divide` review MUST have at least one row'), 'divide requires state table')
  assert.ok(s.includes('PRINT the `state_transitions` table'), 'report must print state table')
  assert.ok(s.includes('taken_over_by'), 'taken_over_by field required')
  assert.ok(s.includes('lead-takeover'), 'disclosure must list lead-takeover for interrupted without replacement')
  assert.ok(s.includes("does NOT reset or extend any other hunter's clock"), 'early wake must not reset other hunters clock')
  assert.ok(s.includes('send wrap-up to each hunter individually at its own warn_at'), 'individual wrap-up required')
  assert.ok(s.includes("Observed failure v7.23: hunter-c's message woke the wait after ~117 s"), 'v7.23 early-wake failure recorded')
  assert.ok(s.includes('Concurrency precheck (v7.24)'), 'concurrency precheck rule required')
  assert.ok(s.includes('`subagent limit reached` is NOT a spawned verifier'), 'failed spawn not counted')
  assert.ok(s.includes('do not count it in `verifiers_spawned`/records'), 'failed spawn excluded from counts')
  // v7.25: lean core + on-demand references, one-time skill loading, verifier budget, list_agents capacity exception, tighter hunter budget, model disclosure
  assert.ok(coreText.includes('Loading discipline (v7.25, hard)'), 'loading discipline required in core')
  assert.ok(coreText.includes('load `code-review` ONCE per review'), 'load code-review once per review')
  assert.ok(coreText.includes('do NOT call the `skill` tool for it again in the same review'), 'no repeated code-review skill calls')
  assert.ok(coreText.includes('If a loaded skill/reference was pruned,'), 'prune-safe no-reload rule required')
  assert.ok(coreText.includes('references/ledger.md') && coreText.includes('references/high-yield.md') && coreText.includes('references/embedded.md') && coreText.includes('references/divide.md') && coreText.includes('references/evidence.md') && coreText.includes('references/report.md'), 'core must point to every on-demand reference')
  assert.ok(coreText.includes('Verifier budget (v7.25, mechanical)'), 'verifier budget rule required')
  assert.ok(coreText.includes('at most 12 verifier sessions per review IN TOTAL'), '12 verifier session cap required')
  assert.ok(coreText.includes('check-ledger rejects >2 verifier records per verifier identity and verifiers_spawned >12'), 'verifier budget mechanically enforced')
  assert.ok(s.includes('<=~4 assistant steps / <=~8k output tokens'), 'hunter budget tightened to 4 steps / 8k output')
  assert.ok(!s.includes('~180 s of activation') && !s.includes('<=~6 assistant steps / <=~12k output tokens'), 'old hunter budget thresholds must not return')
  assert.ok(s.includes('observed 7.29 hunter-c: 28 steps / ~49k output / 2.16M'), 'v7.29 hunter overrun recorded')
  assert.ok(s.includes('ONCE immediately before launching a new verifier/hunter batch to count free active-child slots'), 'list_agents capacity-precheck exception required')
  assert.ok(coreText.includes('actual model `provider/model` and `reasoningEffort`'), 'model/reasoning disclosure required')
  assert.ok(coreText.includes('do not attribute quality/cost changes solely to the workflow version'), 'model-change confound disclosure required')
  assert.ok(existsSync(join(refDir, 'ledger.md')) && existsSync(join(refDir, 'high-yield.md')) && existsSync(join(refDir, 'evidence.md')) && existsSync(join(refDir, 'report.md')), 'on-demand reference files must exist')
  // v7.32: working state + review->implementation handoff
  assert.ok(existsSync(join(refDir, 'work-state.md')) && existsSync(join(refDir, 'handoff.md')), 'work-state and handoff references must exist')
  assert.ok(s.includes('Working state (v7.32)'), 'work-state discipline required')
  assert.ok(s.includes('references/work-state.md') && s.includes('references/handoff.md'), 'work-state/handoff pointers required')
  assert.ok(s.includes('survives compaction'), 'work-state compaction durability stated')
  // v7.26: actual reasoning tier/provider-model, generalized P0/P1 escalation anchors, corrected P3->P2 upgrade evidence, further lean core
  assert.ok(coreText.length <= 28000, 'v7.47 core must be <=28k chars (v7.45 raised from 26k; v7.47 to 28k for reasoning/output hygiene)')
  assert.ok(coreText.includes('never write `default` as a placeholder'), 'reasoning placeholder forbidden in core')
  assert.ok(coreText.includes('must be `provider/model`'), 'provider/model format required in core')
  assert.ok(s.includes('assigning P0 or P1 for ANY reachability requires non-empty `escalation_evidence`'), 'general P0/P1 escalation rule required')
  assert.ok(s.includes('NORMAL_INPUT reset P2→P1'), 'NORMAL_INPUT P2->P1 drift recorded')
  assert.ok(s.includes('reset/stop command that leaves only a short (~20 ms) drive window before hardware reset defaults to P2'), 'stable reset P2 anchor required')
  assert.ok(s.includes('latent telemetry seq tearing defaults to P3 suggestion'), 'seq P3 anchor required')
  assert.ok(s.includes('yaw-hold deadband) is not a defect ONLY when a comment/doc explicitly states'), 'design acceptance criterion required')
  assert.ok(s.includes('If the original corrected_severity is P3 and a follow-up CONFIRMED grades the residual P0-P2'), 'P3->P2 upgrade rule required')
  assert.ok(s.includes('the follow-up MUST carry non-empty `escalation_evidence` justifying the upgrade'), 'P3->P2 escalation evidence required')
  assert.ok(existsSync(join(refDir, 'divide.md')), 'divide.md reference must exist')
  // v7.27: subagent tokens in the team ledger
  assert.ok(coreText.includes('team-usage.js'), 'core must require running team-usage.js for divide reviews')
  assert.ok(coreText.includes('use that final snapshot for report item 5 and the ledger `team_usage` field'), 'ledger team_usage field required')
  assert.ok(s.includes('team tokens: total <T> = lead <L> + subagents <S>'), 'report must print the team totals line')
  assert.ok(s.includes('Team token accounting (v7.27'), 'ledger.md must document the team_usage schema')
  assert.ok(s.includes('never zero-filled'), 'missing children must not be zero-filled')
  // v7.14/v7.15 prose rules were intentionally reverted; do not silently reintroduce them
  assert.ok(!s.includes('Read-batch format:'), 'v7.15 hard read-batch prose must stay reverted')
  assert.ok(!s.includes('Policy comments do NOT excuse OK-without-action'), 'v7.15 accepted-design strong text must stay reverted')
  assert.ok(!s.includes('Severity rubric (apply consistently)'), 'v7.15 severity rubric must stay reverted')
  assert.ok(!s.includes('Trigger list = verified entries only'), 'v7.14 trigger-list long rule must stay reverted')
  assert.ok(!triageSrc.includes('A comment explaining a gate/retry policy'), 'v7.15 triage footer note must stay reverted')
})

test('static Coding preset wires the bundle skills dir into skill-filesystem', () => {
  const preset = JSON.parse(readFileSync(join(root, 'presets/coding-static.json'), 'utf8'))
  const skillRow = preset.plugins.find(row => row.name === '@deepseek-ai/dsh-skill-filesystem')
  const dirs = skillRow?.config?.customSkillDirs
  assert.ok(Array.isArray(dirs) && dirs.length >= 2)
  assert.ok(dirs.some(dir => typeof dir.__jsExpr === 'string' && dir.__jsExpr.includes("resolve('dsh-coding-token/package.json')")), 'bundle skills dir must be a customSkillDir')
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.ok(pkg.files.includes('skills'), 'package.json files must ship skills/')
})

test('skill frontmatter parses as YAML plain scalars and rejects the unquoted colon-space regression', () => {
  const meta = parseSkillFrontmatter(readFileSync(skillPath, 'utf8'))
  assert.equal(meta.name, 'code-review')
  assert.ok(typeof meta.description === 'string' && meta.description.length > 80, 'description must be non-trivial')
  assert.ok(meta.description.includes('divide-and-verify'), 'description keeps divide-and-verify wording')
  // The exact v7.16 regression: unquoted ': ' in the description made js-yaml fail.
  assert.throws(() => parseSkillFrontmatter('---\nname: code-review\ndescription: use divide-and-verify: 2-3 hunters\n---\n'), /unquoted YAML scalar must not contain colon-space/)
  assert.throws(() => parseSkillFrontmatter('---\nname: code-review\ndescription: foo # comment\n---\n'), /unquoted YAML scalar must not contain/)
  assert.throws(() => parseSkillFrontmatter('---\nname: code-review\nname: dup\ndescription: ok\n---\n'), /duplicate frontmatter key/)
  assert.throws(() => parseSkillFrontmatter('---\nname: "code-review\ndescription: ok\n---\n'), /quoted scalar must close/)
  // Quoted scalars with a colon are legal and accepted.
  assert.equal(parseSkillFrontmatter('---\nname: code-review\ndescription: "x: y"\n---\n').description, 'x: y')
})

test('quote check: ledger with UTF-8 BOM and extra triage/guards keys parses', () => {
  const obj = parseLedger('\uFEFF{"findings":[{"file":"x","line":1,"quote":"q"}],"triage":["A=0 B=0 C=0"],"guards":[]}')
  assert.equal(obj.findings.length, 1)
  assert.deepEqual(obj.triage, ['A=0 B=0 C=0'])
})

test('quote check: real quote passes, fabricated quote fails', () => {
  const { results, pass, fail } = checkFindings([
    { file: fixture, line: 3, quote: 'int calibrated_flag = 1;', claim: 'real' },
    { file: fixture, line: 3, quote: 'int calibrated_flag = 99;', claim: 'fake' },
  ])
  assert.equal(pass, 1); assert.equal(fail, 1)
  assert.equal(results[0].ok, true)
  assert.equal(results[1].ok, false)
  assert.match(results[1].reason, /NOT found verbatim/)
})

test('quote check: quote present but at the wrong line is rejected (tight window)', () => {
  const { results } = checkFindings([{ file: fixture, line: 1, quote: 'int calibrated_flag = 1;' }], { window: 0 })
  assert.equal(results[0].ok, false)
  assert.match(results[0].reason, /NOT near line/)
})

test('quote check: all-real ledger passes; missing file/quote rejected', () => {
  const good = checkFindings([{ file: fixture, line: 3, quote: 'int calibrated_flag = 1;' }])
  assert.equal(good.fail, 0)
  const bad = checkFindings([{ file: join(here, 'fixtures', 'nope.c'), line: 1, quote: 'x' }, { file: fixture, line: 3, quote: '' }])
  assert.equal(bad.fail, 2)
  assert.match(bad.results[0].reason, /cannot read file/)
  assert.match(bad.results[1].reason, /missing file\/line\/quote/)
})

test('team-coding skill exists with valid frontmatter, write-collab brief and Lead verification rules', () => {
  const p = join(root, 'skills', 'team-coding', 'SKILL.md')
  assert.ok(existsSync(p), 'skills/team-coding/SKILL.md must exist')
  const s = readFileSync(p, 'utf8')
  const meta = parseSkillFrontmatter(s)
  assert.equal(meta.name, 'team-coding')
  assert.ok(meta.description.includes('write scope') || meta.description.includes('write scopes'))
  for (const phrase of [
    'When to use it', 'Do **not** use it for a one-file small edit',
    'Write scopes:', 'Scopes MUST be disjoint', 'one writer per file',
    'Spawn at most 2-3 implementers', 'self-contained', 'Lead: write the brief before spawning',
    'Implementer brief template', '完成:', '证据:', '风险/未覆盖:',
    'Lead integration (mandatory)', 'read the actual diff/files yourself',
    'Run the acceptance build/tests yourself', 'Two failed attempts',
    'no commit/push/GitHub', 'team-usage.js', 'code-review',
  ]) assert.ok(s.includes(phrase), 'team-coding missing: ' + phrase)
  const preset = readFileSync(join(root, 'presets', 'coding-static.json'), 'utf8')
  assert.ok(preset.includes('dsh-coding-token') && preset.includes("'skills'"), 'Coding preset must resolve the package skills dir')
})

test('v7.28 divide.md has subagent brief, replacement cost rule and two-strike rule', () => {
  const s = readFileSync(join(root, 'skills', 'code-review', 'references', 'divide.md'), 'utf8')
  for (const phrase of [
    'Subagent brief, replacement cost rule and two-strike rule (v7.28)',
    '**non-goals**', 'Replacement cost rule', 'roughly <~300 lines or one isolated function',
    'taken_over_by', 'Replacement brief', 'what the previous hunter returned',
    'Two-strike rule', 'return UNVERIFIED/[] and state which evidence is missing',
    'overlapping file/line ranges to different hunters',
  ]) assert.ok(s.includes(phrase), 'divide.md missing: ' + phrase)
})

test('v7.29 cost controls: whole-review budget, diff review, wait cap and stm32-workflow ban', () => {
  const skillDir = join(root, 'skills', 'code-review')
  const coreText = readFileSync(join(skillDir, 'SKILL.md'), 'utf8')
  let s = coreText
  for (const fn of readdirSync(join(skillDir, 'references')).sort()) if (fn.endsWith('.md')) s += '\n' + readFileSync(join(skillDir, 'references', fn), 'utf8')
  for (const phrase of [
    'Whole-review budget (v7.29, hard)', '<=~30 assistant steps total', '<=~3M tokens', '8.48M',
    'never wait longer or spawn another hunter to "check a little more"',
    '~120 s of activation', 'warn_at = spawn + 120 s', 'stop_at = spawn + 150 s',
    '<=~4 assistant steps / <=~8k output tokens', 'wait_agent` timeout must be <=120000 ms',
    'Any wait error or timeout is NOT a completion', "immediately recompute every running hunter's checkpoints from its recorded spawn time",
    'call `interrupt_agent` for it right away',
    'Fix-verify / diff review (v7.29, default after a fix)', 'git diff', 'git status', 'changed files/hunks',
    '`files_requested` = changed files only', 'direct callers are read-only context', 'run triage on changed files only',
    'do NOT spawn 3 hunters or re-read all ~20 unchanged files',
    'Divide only for a large diff or independent modules',
    'After a fix round, default to changed hunks unless the user explicitly requests a full-tree re-review',
    'No stm32-workflow for read-only reviews',
    'do NOT load it here', 'references/embedded.md',
    'after those gates pass', 'as the LAST tool call before writing the final report',
    'check-ledger.mjs` + `verify-quotes.mjs`', '7.35M', '1.13M', 'final snapshot',
  ]) assert.ok(s.includes(phrase), 'v7.29 cost-control missing: ' + phrase)
  assert.ok(!coreText.includes('warn_at=spawn+180 s') && !coreText.includes('stop_at=spawn+210 s'), 'old 180/210 s budget must not return to SKILL')
})

test('v7.30 catalog-visible stm32-workflow rule, stage budget gate and edit-round closing', () => {
  const skillDir = join(root, 'skills', 'code-review')
  const coreText = readFileSync(join(skillDir, 'SKILL.md'), 'utf8')
  const meta = parseSkillFrontmatter(coreText)
  for (const phrase of [
    'do NOT load stm32-workflow', 'keep stm32-workflow for build/flash', 'load this skill alone first',
    'If a loaded skill/reference was pruned,', 'do not reload it when the checklist exists: use it', 'if you have NOT written one yet, reload the skill ONCE',
    'Write the compact checklist right after loading, before reading files',
    'No stm32-workflow for read-only reviews:', 'do NOT load it here', 'keep `stm32-workflow` for build/flash tasks',
    'mandatory post-wave `--gate`', 'After a later edit turn, this snapshot is stale:',
    'rerun fix-verify on changed hunks and re-collect team-usage last',
  ]) assert.ok(coreText.includes(phrase), 'v7.30 SKILL missing: ' + phrase)
  assert.ok(meta.description.includes('For pure read-only reviews do NOT load stm32-workflow'), 'catalog description must carry the read-only no-load rule before the skill body is read')
  assert.ok(meta.description.includes('use references/embedded.md for STM32 checks'), 'catalog description points to embedded reference')
  const divide = readFileSync(join(skillDir, 'references', 'divide.md'), 'utf8')
  for (const phrase of [
    'Stage budget gate (v7.30, mandatory)', 'after the first hunter wave returns',
    'before ANY verifier batch or replacement spawn', '--gate', 'lead.calls < 30', 'team.totalTokens < 3000000',
    'STOP', 'exit code 3', 'spawn no hunter/verifier, add no wait or replacement',
    'first check at 4.8M, final 10.56M',
  ]) assert.ok(divide.includes(phrase), 'v7.30 divide gate missing: ' + phrase)
  const tc = readFileSync(join(root, 'skills', 'team-coding', 'SKILL.md'), 'utf8')
  for (const phrase of [
    'v7.30: close the edit round', 'Final team accounting (mandatory)', 'team-usage.js', 'never reuse it',
    'Review the changed hunks after edits', 'fix-verify / diff review path', 'changed files only',
    'A successful build or test is not a review', 'full-tree review only when the user explicitly asks for it',
  ]) assert.ok(tc.includes(phrase), 'v7.30 team-coding missing: ' + phrase)
})

test('v7.33 code-implement skill exists with valid frontmatter and the implementation workflow', () => {
  const p = join(root, 'skills', 'code-implement', 'SKILL.md')
  assert.ok(existsSync(p), 'skills/code-implement/SKILL.md must exist')
  const s = readFileSync(p, 'utf8')
  const meta = parseSkillFrontmatter(s)
  assert.equal(meta.name, 'code-implement')
  assert.ok(meta.description.length > 80, 'description must be non-trivial')
  for (const phrase of [
    'Understand', 'Locate', 'Design', 'Implement', 'Verify', 'Review the diff', 'Deliver',
    'root cause', 'every affected caller', 'state transitions', 'reproducing', 'build entry',
    'git diff', 'work-state', 'handoff', 'team-coding', 'stm32-workflow', 'No commit/push/GitHub',
    'Re-collect team-usage', 'single agent',
  ]) assert.ok(s.includes(phrase), 'code-implement missing: ' + phrase)
})

test('v7.35: inline work-state marker, single-route team accounting, fix-verify and pre-edit snapshot rules', () => {
  const core = readFileSync(join(root, 'skills', 'code-review', 'SKILL.md'), 'utf8')
  for (const phrase of [
    'you MUST emit a fenced ```work-state``` JSON block in assistant text', '"goal":"..."', '"phase":"review"',
    'It survives compaction and renders automatically',
    'mandatory for divide and single', 'For route `single` (no subagents) still collect the final team-usage',
  ]) assert.ok(core.includes(phrase), 'v7.35 SKILL missing: ' + phrase)
  const impl = readFileSync(join(root, 'skills', 'code-implement', 'SKILL.md'), 'utf8')
  for (const phrase of [
    'fix-verify / diff review path on the changed hunks',
    'Snapshot BEFORE editing (v7.35, hard)', 'never take an after-edit copy and rename it `post-*`/`pre-*` as a pre-change snapshot',
    'A post-edit copy is not a rollback point',
  ]) assert.ok(impl.includes(phrase), 'v7.35 code-implement missing: ' + phrase)
  const report = readFileSync(join(root, 'skills', 'code-review', 'references', 'report.md'), 'utf8')
  assert.ok(report.includes('mandatory for divide and single'), 'report team-token line covers single')
})

test('v7.45 code-review skill requires work-state and explains triage section F (build coverage)', () => {
  const s = readFileSync(skillPath, 'utf8')
  for (const phrase of [
    'F (build coverage against a nearby Makefile C_SOURCES)',
    'build-coverage candidates',
    'NOT compiled is a P2',
    'mandatory from v7.45',
    'codingWorkState.updates` must be > 0',
  ]) assert.ok(s.includes(phrase), 'code-review SKILL.md missing: ' + phrase)
})

test('v7.47 reasoning/output hygiene: no report drafting in reasoning, no whole-dump inspect', () => {
  const s = readFileSync(skillPath, 'utf8')
  for (const phrase of [
    'Reasoning/output hygiene (v7.47)',
    'never draft the final report inside reasoning',
    'do not `inspect()` a whole skill text or a whole file/long `glob` list',
    'print only the slice you need',
  ]) assert.ok(s.includes(phrase), 'v7.47 SKILL missing: ' + phrase)
  const preset = JSON.parse(readFileSync(join(root, 'presets', 'coding-static.json'), 'utf8'))
  const persona = preset.plugins.find(r => r.id === 'persona').config.prefix
  assert.ok(persona.includes('Never draft the final report inside reasoning'), 'persona missing v7.47 reasoning rule')
  assert.ok(persona.includes('reasoning is re-billed as uncached input next step'), 'persona missing v7.47 billing rationale')
})

test('v7.48 report template starts with a Deep-PTC-style result card', () => {
  const report = readFileSync(join(root, 'skills', 'code-review', 'references', 'report.md'), 'utf8')
  for (const phrase of [
    '## Result card (v7.48, mandatory — FIRST, before section 1)',
    '**结果卡**',
    '| 判定 |', '| 范围 |', '| 门禁 |', '| 未验证 |',
    'It gives the verdict at a glance and does NOT replace the required parts below',
    '主要发现',
  ]) assert.ok(report.includes(phrase), 'v7.48 report.md missing: ' + phrase)
  const iCard = report.indexOf('## Result card (v7.48')
  const iFinal = report.indexOf('## Final report')
  assert.ok(iCard > 0 && iCard < iFinal, 'result card must precede the required report sections')
})

test('v7.49 code-review SKILL carries the duplicate-read, child_process, team-usage JSON and glob rules', () => {
  const core = readFileSync(join(root, 'skills', 'code-review', 'SKILL.md'), 'utf8')
  for (const phrase of ['Read once (v7.49)', 'do not re-read lines you already read', 'hits EPERM: use `tools.pwsh`', 'parse the whole output', 'Glob only paths you have seen']) {
    assert.ok(core.includes(phrase), 'v7.49 SKILL missing: ' + phrase)
  }
})

test('v7.49 code-implement SKILL tells apply_patch to use exact lines read', () => {
  const impl = readFileSync(join(root, 'skills', 'code-implement', 'SKILL.md'), 'utf8')
  assert.ok(impl.includes('apply_patch` hunks from the exact lines you just read'))
  assert.ok(impl.includes('never retry the same hunk blind'))
})


test('v7.51 code-implement SKILL: hunk lines are whole lines; single-line files use edit', () => {
  const impl = readFileSync(join(root, 'skills', 'code-implement', 'SKILL.md'), 'utf8')
  assert.ok(impl.includes('every hunk -/+ line must equal one whole file line'))
  assert.ok(impl.includes('single-line file'))
  assert.ok(impl.includes('use `edit` with a unique substring'))
  assert.ok(impl.includes('include the whole line'))
})


test('v7.52 SKILL: no skill paging via repeat loads, snapshot gate and real build exit code', () => {
  const rev = readFileSync(join(root, 'skills', 'code-review', 'SKILL.md'), 'utf8')
  const impl = readFileSync(join(root, 'skills', 'code-implement', 'SKILL.md'), 'utf8')
  assert.ok(rev.includes('use `read` offset/limit on SKILL.md'))
  assert.ok(impl.includes('Check `$LASTEXITCODE`'))
  assert.ok(impl.includes('host guard (v7.52) BLOCKS source edits'))
  assert.ok(impl.includes('turn-stopping gate (v7.52)'))
})


test('v7.53 code-implement SKILL requires confirming the real build/IDE source tree and tool-read numbers', () => {
  const impl = readFileSync(join(root, 'skills', 'code-implement', 'SKILL.md'), 'utf8')
  assert.ok(impl.includes('STM32CubeIDE project'))
  assert.ok(impl.includes('D:\\ST32_MX\\000') || impl.includes('ST32_MX'))
  assert.ok(impl.includes('must come from a tool read taken AFTER the final edit'))
})


test('v7.54 SKILL and references bind gates to current ledger, macro context rule and result-card consistency', () => {
  const sk = readFileSync(join(root, 'skills', 'code-review', 'SKILL.md'), 'utf8')
  const ld = readFileSync(join(root, 'skills', 'code-review', 'references', 'ledger.md'), 'utf8')
  const rp = readFileSync(join(root, 'skills', 'code-review', 'references', 'report.md'), 'utf8')
  const ev = readFileSync(join(root, 'skills', 'code-review', 'references', 'evidence.md'), 'utf8')
  assert.ok(sk.length <= 28000)
  assert.ok(ld.includes('--expect-triage <M>'))
  assert.ok(ld.includes('Never run gates on a pre-existing found'))
  assert.ok(rp.includes('Never drop the result card'))
  assert.ok(ev.includes('Macro / #define context rule (v7.54'))
  assert.ok(ev.includes('USE_STM3210C_EVAL'))
})
