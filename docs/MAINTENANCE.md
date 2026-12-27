# coding-token 维护评估（2026-12-17）

来源：会话 session-4a8cd7ce-cfea-4385-9fb0-cd430977a3cb（「防范AI代理隐藏Bug留隐患」）的只读审查。本评估把其发现逐条对照当前源码核实后写成；配套任务为「修复统计暗伤 + 红绿回归测试」。

## 一、已确认并修复（本轮，红→绿）

每处先写能复现的回归测试、确认在旧代码上失败，再修复、确认转绿。全套 38/38。

1. **工具调用重复计数（中）— stats.js**
   问题：tool/call（run_code 外层）与 tool/ptc-dispatch（内层）都 toolCalls+1，一次 run_code 含 N 个内层计为 N+1；fan-out 提示（toolCalls/usageCalls>12）反而惩罚 persona 鼓励的合批。
   修复：toolCalls 只计模型可见调用（tool/call）；内层改计新字段 ptcCalls。合批不再误报。
   语义变更：toolCalls=模型可见调用数；ptcCalls=run_code 内层子调用数。stateVersion 保持 3（ptcCalls 为可选字段，旧检查点兼容，viewOf 缺省 0）。
2. **cacheReadTokens:null 误判（低中）— stats.js**
   问题：cacheReported 用 !==undefined，null 被当成已上报→命中率显示 0% 而非 n/a。
   修复：改 typeof==='number'。null→n/a；显式 0 仍算已上报（0%）。
3. **pendingCalls 累积（低）— stats.js**
   问题：调用被中断/永远无结果时条目不清，检查点膨胀。
   修复：turn/end 清空 pendingCalls。
4. **client 注册失败静默（低）— client.js**
   问题：catch 只 console.warn，面板消失且无可见错误，与 No silent success 相悖。
   修复：改 console.error + 声明式降级注释（捕什么/为何不能上抛/失败后行为）；测试断言必须 error 级记录。这是「声明过的降级」，不是吞错。

## 二、结构性风险（仅建议，本轮未实现）

1. **v7 护栏没有强制力（最重要）**。persona 的 No silent success / 红→绿 / 三行交代只是文字提醒，不会自动检查 agent 是否照做，也没有门禁阻止改测试/放宽断言。需诚实承认：构建会话此前「12 条断言真实覆盖」「红绿堵死省力路」的说法过头了——那些断言只是对 YAML 文本做正则，证明「话写进去了」，不证明行为。要真正防暗伤仍需：受保护测试/CI、实现者不能改验收、独立 reviewer、危险 diff 审计。
2. **测试全是假环境**。focus/stats 测试用 fakeCtx/手写事件；宿主升级改了事件字段或回调参数（context.agent、tool/ptc-dispatch 形态）时测试仍会全绿、插件却可能悄悄失效。建议加一条从真实会话日志回放事件的回归测试，或最小集成探针。
3. **硬编码屏蔽清单会随宿主升级静默失效**。focus.js 的 DENY_TOOLS(65)/HIDE_SECTIONS(7) 写死；宿主新增工具/改名不报错，只是 prompt 悄悄变大、省 token 效果变差。建议升级后跑一次 SDK 体积/工具列表对比。
4. **配置与 persona 漂移**。maxOutputTokens/progressEverySteps 可配，但 persona 写死「32,768」「5 silent tool steps」；改配置不改 persona，模型看到的就是错数字。建议文档注明耦合，或让 persona 数字随配置模板化。
5. **cacheHitRate 的 Math.min(1,…) 是防御性死代码**。num() 已把负数归零，cacheRead≤prompt 恒成立，比率到不了 >100%；不是活 bug。可选：改为暴露异常而非静默截断（与「不藏异常」一致）。
6. **历史数据丢失事故**。VERIFICATION.md 记载清理 .virtual-dsh 时 fs.rmSync 顺 node_modules junction 删了源码、靠对话历史重放恢复。教训：源码入库/备份；清理勿递归进含 junction 的目录；恢复后强制重跑全套测试（恢复的代码未必等于当时验证过的版本）。

## 三、未验证 / 限制

- 本轮修复只有单元测试证据（38/38），未在真实会话验证统计口径变化的实际显示效果。
- v7 护栏对真实 Coding 会话的行为约束效果仍未实测。
- 真实 profile 需重启 DSH 后本轮改动才生效。

## 四、验证口径

- node --test --test-isolation=none test/ → 38/38（原 34 + 新增 4 回归）。
- 红→绿：4 个回归测试修复前全失败（exit=1）、修复后全通过（exit=0）。
- 投影保持纯同步/确定性/JSON 安全/检查点+后缀重放（既有 determinism 用例通过）。

## 2026-12-17 结构性加固（依据会话 4a8cd7ce 整改综述）

报告已忠实落盘：docs/AI-CODING-RISKS-REPORT.md（从该会话日志 seq=627 提取原文）。

### 报告 coding-token 清单核对
- 清单 1-4（重复计数 / null 缓存 / pendingCalls / client 静默）：已在 T78 修复（红绿回归）。
- 清单 5（配置漂移 + 硬编码清单）：本轮新增「配置/persona 数字漂移守卫测试」——persona 的 32,768 与 5 须等于 focus.js 默认值。注意：该守卫只保默认值一致；按会话覆盖 config 而不改 persona 仍会漂移，根治需模板化。硬编码 DENY_TOOLS/HIDE_SECTIONS 的升级失效仍属建议（升级后跑 SDK 体积/工具列表对比）。
- 清单 6（测试真实性）：本轮新增「真实会话事件 fixture 回放测试」（test/fixtures/real-events.json + test/real-replay.test.mjs），用宿主真实事件形态回放，断言无重复计数/确定性/JSON 安全/派生指标合理/pendingCalls 不泄漏。较假环境更能抓字段位置漂移；但静态 fixture 要抓「未来宿主升级」仍需升级后重采或加在线集成探针。
- 清单 7（junction 删源事故）：流程教训，本轮未代码化（建议源码入库/备份、清理前解析链接、恢复后重跑全套）。

### 本轮新增测试（全套 42/42）
- config-drift guard（focus.test.mjs）：已负向验证——persona 写 16,384 而默认 32,768 时守卫 FAIL。
- real-session replay ×3（real-replay.test.mjs）：真实 304 事件回放，toolCalls=53=tool/call 数、ptcCalls=131=内层数，无重复计数。

### 仍列为后续可选（未实现）
更广 P0：受保护测试/CI（实现者不能改验收）、diff 风险扫描门禁、独立 reviewer、安全扫描（SAST/SCA/secret）、沙箱最小权限；以及 cacheHitRate Math.min 异常暴露（当前为不可达的防御性死代码）。这些多超出本 bundle，需单独设计。

## 2026-12-17 第三轮（T80，照会话 4a8cd7ce 复核任务书）

- 拆 toolErrors/ptcErrors：toolErrors 只计外层 tool/result 失败，内层 ptc-dispatch 失败计 ptcErrors。回放 toolErrors=4、ptcErrors=21（原混计 25）。viewOf/assertState/formatSummary/client 面板同步；面板/摘要分开显示外层与子调用失败。tools 分工具列表仍合并内外层活动（run_code 记外层、内层工具各自记），按名可区分。
- config-drift 守卫三方比对：persona vs focus.js 默认 vs yml coding-focus.config 实际值，三者不一致即 FAIL（负向验证 yml=16384 会拦）。限制仍在：按会话覆盖 config 而不改 persona 无法静态守卫，需模板化根治。
- client 注册失败：明确为 console-only 降级——用户面板仍静默消失，错误仅 DevTools 控制台可见（console.error）；测试验证实际行为（尝试注册、失败、不抛错、error 级记录）。未做 UI 可见报错（注册失败时 slot 无法可靠挂载，属后续可选）。
- 文档同步：README 统计口径、VERIFICATION 补 T78/T79/T80、本文件。
- 测试 43/43；未重做 T78/T79 四项、未动 cacheHitRate Math.min、未塞正则防作弊进 focus.js。
- 仍未实现（后续可选）：更广 P0（受保护测试/CI、diff 门禁、独立 reviewer、安全扫描、沙箱）、client UI 可见报错、按会话 config 漂移模板化、硬编码清单升级校验、junction 清理规范代码化。

## 2026-12-17 v7.2 审阅协议
- 三会话对比数据表明 Coding 的 93% 耗时为模型生成、集中在 7 个反复 re-derive 的重步；本版扩 Code review 条款为审阅协议（规划+批读+ledger+单次综合；逐文件结论+finding 结构化），persona 上限调至 4500。详见 README/VERIFICATION 的 v7.2 节。
- 待验证：重启后重跑同一截图任务对比墙钟、重步输出 token、报告覆盖与误报。

## 2026-12-17 v7.4 + code-review skill
- v7.3 三条 P0 误报根因＝长推理后终审凭记忆写反（非读不到/非截断）；时长差主要是 provider 吞吐波动。v7.4 删 never re-derive、persona 改准确率核心并指向独立 code-review skill（并行分模块+跨模块+skeptic 证伪+quote 机械校验+ledger）。48/48。详见 README/VERIFICATION v7.4 节。
- 待验证：重启后重跑同一任务，建议同题 3 次 + ground-truth（已知真 bug+已知陷阱），以 P0/P1 误报数与召回率评估，而非报告字数。

## 2026-12-17 委派硬默认
- 四会话 subagent 调用均 0；工具可用，根因是许可式措辞。persona 改 Delegate by DEFAULT+明确触发（>=3文件/广搜/独立模块/full audit 先拆并行子agent）。4483≤4500，48/48。权衡：并行或增总 token 换墙钟/深度；实际自动派需真实会话验证。

## 2026-12-17 v7.5 提速
- v7.4 首跑过度委派：5 子agent 输出 628k + 主线重复深读 + 单账号吞吐摊薄，比串行慢。v7.5 改条件委派（>=12文件/>=6模块才派）、最多2-3、JSON封顶、小任务主线做、不重读/不轮询；skill 同步。4490≤4500，48/48。提速需重跑验证。

## 2026-12-17 v7.6 快且准
- 四版实测：v7.2 最快(8.7min/103k)且召回最好；v7.5 零误报但 ~27min(另33min provider挂起)/320k 且漏 TX绕过、HardFault、非锁存fault；v7.4 过度委派 >15M tok。v7.6 回归默认单agent快审(<=~12文件不派)+高命中检查清单(Guards&bypasses/ISR/寄存器/失败状态机/数值/契约)+廉价quote校验；重型深审可选。4500字，48/48。效果待重启重跑验证。

## 2026-12-17 V7.6 实测 + v7.7
- V7.6 session-a38cd77c：8.7min/108k out/0 误报/11 行文件表；抓到 preload、solo_open_duty、mpu6050×4、syscalls、HardFault、栈、PID、死代码；漏 TX绕过与非锁存fault 拦单轮。v7.2 同速(8.7min)但总token更低(2.50M vs 3.69M)。
- v7.7：skill 加必做 Bypass pass（每个 guard 的全部 caller/writer；全局门控+单实例命令模式；单行 guard 记录）；persona 指向，4491≤4500；48/48。效果待重跑。

## 2026-12-17 V7.7 实测（换模型）+ 多模型对照规范
- session-6c74eda1：deepseek-account/deepseek-flash/low；4.0min/26步/输出47.9k/总2.28M；补回 TX绕过、非锁存fault，抓 PWM预装载；漏 mpu6050×4、solo_open_duty；无假 P0/P1；verify-quotes 9/9；6 次工具错误已恢复。模型/effort 与 v7.2-v7.6 不同，不能单独归因 v7.7。
- 多模型对照表/测试规范/真 bug 基准与已知陷阱已写入 README 与 VERIFICATION。之后调多模型须记录 provider/model/effort 等全配置，固定模型才可比 persona 改动，一次只改一个变量。

## 2026-12-17 v7.8（pstack）
- 用户指明的网上资料是 pstack skills（不是 AI-CODING-RISKS-REPORT）。persona 骨架来自 pstack 的五条原则；本轮按 encode-lessons-in-structure 新增 skills/code-review/triage.mjs（A 声明未实现 / B 多写者 g_* / C 多调用者函数），按 interrogate 在可选深审 skeptic 中用不同 provider/model。
- 真实工程只读试跑：A=4（mpu6050_last_* 4 条）、B=29（g_enabled 7 写者）、C=49（uart_write 2 调用者：uart_printf、telemetry_task）；脚本是提示非结论。SKILL 已接入；测试 53/53；未重跑真实会话。

## 2026-12-17 V7.8 实测 + v7.9
- V7.8 session-4778ef9d（v4.1-flash/low）：9.2min/53步/99.6k out/4.76M，triage 运行成功且 A 组 mpu6050×4 入报告；但主推 P1 I2C CRL RMW 与 TIM6 写 PB0 竞态为误报（TIM6 只写 BSRR/BRR，不碰 CRL），triage C 给出的 uart_write→telemetry_task 被忽略（TX 绕过漏报），HardFault/solo_open_duty 等也漏。
- v7.9：SKILL 加 Triage disposition（每条 A/B/C 必须裁定）、RMW 同寄存器证据门槛、Design-accepted 不算缺陷；triage footer 同步；53/53；效果待重跑。

## 2026-12-17 V7.9 实测 + v7.10
- V7.9 session-f744c5d7（v4.1-flash/low）：17.2min/108步/输出188k/缓存读15.18M/总15.56M；83 read（main.c×35）、61 pwsh、上下文到 206k。结论：不再出假 P1、triage 摘要齐全、抓到预装载+mpu6050×4+P3；TX 绕过仍漏（只查 ISR 没查守卫绕过）；MOTOR_FAULT_ALL_STOP 被 accepted design 豁免。
- v7.10：SKILL 加 HARD BUDGET（≤~40步/≤~120k 输出）、不得重复重读、裁定便宜/仅深查 writer 类 C 项、Bypass 反例（main-loop only != guarded；telemetry_task→uart_write）、accepted design 需明确注释且配置开关不豁免可观察缺陷；triage 尾注同步；53/53；效果待重跑。

## 2026-12-17 V7.10 实测 + v7.11
- V7.10 session-add3a4e7（v4.1-flash/low）：4.0min/37步/输出35.7k/总2.60M（预算达标）；但 triage 没跑成（glob app.asar 失败后静默跳过、无覆盖摘要）；PWM 预装载被判安全（错误：同周期两次 CCR 写 0 被覆盖、旧 compare 到 UEV、旧占空比反加）；main.c 行数写成 2178；漏 mpu6050×4/TX绕过/非锁存fault。
- v7.11：SKILL 写死 triage 工作区路径+glob 兜底+失败须明说并手工 grep；加预装载硬时序规则；HARD BUDGET 不跳过必做项；53/53；效果待重跑。

## 2026-12-17 V7.11 实测 + v7.12
- V7.11 session-5ce2e286（v4.1-flash/low）：7.05min/34步/输出80.9k/总2.87M；triage 成功（19 文件 A4/B29/C48）但报告 0 次提 triage、无逐条裁定/ledger、verify-quotes 未跑；预装载诊断对但置于「复核后无问题」未立 P2；漏 TX 绕过/非锁存 fault 拦单轮/HardFault/solo_open_duty；无假 P0/P1；新 P2-1 不成立；输出增量集中在 3 个长推理步（69.1k，约 4.9min）。
- v7.12：SKILL 加 `.review-scratch/ledger.json` 落盘（triage 1+A+B+C 行）、报告硬字段（编号 findings / triage coverage summary / Guard-bypass table / verify-quotes 实跑结果）、四类机械 source-class sweeps；triage.mjs C 组加 roles 标注 + D Guard-bypass clues（真实工程 D=10，含 uart_write: uart_printf vs telemetry_task）；verify-quotes.mjs 加 UTF-8 BOM 容错（PowerShell 5.1 写 ledger 实测踩到）；测试 55/55；效果待重跑。

## 2026-12-17 V7.12 实测 + v7.13
- V7.12 session-10e9fec8（v4.1-flash/low）：7.08min/41步/输出78.6k/总3.28M；合规落地（ledger 82 行=表头+4+29+48、guards 11、verify-quotes 6/6 实跑 exit0），命中 TX 绕过/预装载/HardFault/Error_Handler/duty 回 OK 不动；无假 P0/P1；1 个新误报（uart_printf 截断）、A 组 mpu6050×4 被无依据理由驳回、solo_open_duty 仍漏；报告正文未贴 Guard 表、finding id 与 ledger 错位；成本与 v7.11 持平（较 v7.10 仍 1.8× 墙钟/2.2× 输出），ledger 生成因 PowerShell UTF-16 多花约 7 步。
- v7.13：SKILL 要求每条编号 finding 反证（含 off-by-one/截断/边界 witness 与 vsnprintf 反例）、写明 verify-quotes 只验引文不验 claim、Triage A 需 grep 事实不得臆测用途、ledger findings 稳定 id 且报告/guards 引用一致、Guard 表必须逐行贴进报告正文；triage.mjs 增 `--ledger <out.json>` 直接写 UTF-8 无 BOM 骨架（buildLedgerSkeleton/writeLedgerSkeleton）；测试 56/56；效果待重跑。

## 2026-12-18 V7.13 实测 + v7.14 + DSH rc.4
- V7.13 session-0bddd07f（v4.1-flash/low）：7.30min/43步/输出78.8k/总3.86M；合规全落地（ledger 82 行、findings P2-1..P2-4、guards 12、verify 终稿 4/4 实跑 exit0、报告正文贴 12 行 Guard 表）；命中 TX 绕过/预装载/PWM/单轮回 OK 不动；uart_printf 截断误报消失，初稿遥测 snprintf 误报经反证删除；无假 P0/P1；瑕疵：P2-4 把 dutyall/spall 误列触发、solo_open_duty 仍漏、set_speed 仍标 checked-no-issue、成本较 v7.12 略升（总 token +17.7%）。
- v7.14：SKILL 加触发列表证据规则（只列追到坏状态的入口；all-instance 循环不共享单实例 bug；报告触发点不得与 ledger checked-no-issue 矛盾）、成本纪律（首步只加载 code-review 技能、prep ≤~10 步、忽略旧 scratch、先 DISPROVE 再定最终 id、verify 只跑一次）、triage 新增 E. Mode-switch cleanup clues（真实工程跑出 wheel_coast<-solo_open_duty、wheel_clear<-solo_speed）、focus.js DENY_TOOLS 增加 rc.4 新可选工具 plugin_market/session_send_message；测试 57/57；效果待重跑。
- DSH rc.4 调研：版本 0.3.0-rc.4，官方 release 仅 Bash description 可选（PR #10729）；可借鉴：token-meter 的 tokenUsage/contextPressure 投影与按尝试计费口径、plugin-market 正式索引格式（git commit SHA、icon≤32KiB、非 private+dsh.bundle 已被我们满足）、skill frontmatter whenToUse、tool-result-pruner 配置兼容、GitHub review 只读边界；已采纳仅为隐藏两个新可选工具。

## 2026-12-18 V7.14 实测 + v7.15
- V7.14 session-be599eb6（v4.1-flash/low）：6.74min/44步/输出71.1k/总3.40M；成本小幅下降（墙钟−7.7%/总token−11.9%）但首步 skill+glob 合批、main.c 200行顺序读、reads 63、先写5条再删2条重编号再verify，纪律失败；最终 ledger 3 findings/guards 6/verify 3/3 合规；命中 TX 绕过/预装载/HardFault；非锁存 fault 单轮回 OK 不动在推理中发现却按 accepted design 豁免（回退），solo_open_duty 推理证明不可达未立项；无新造误报。
- v7.15：SKILL 修 accepted-design 豁免（policy comment 不豁免 OK-without-action）、成本硬格式（首步仅 skill、≤400行分块同一Promise.all、inspect ≤~15k、禁顺序200行、候选不进 ledger 直到 DISPROVE 完成）、严重度口径（IWDG 兜底 CPU fault 默认 P2）、E 不可达不立项；基准文档移除 solo_open_duty 必中项；review-skill +20 断言；57/57；效果待重跑。

## 2026-12-18 V7.15 实测 + v7.16
- V7.15 session-81d8e8c9（v4.1-flash/low）：6.80min/37步/输出81.9k/总2.52M（首次 ≤40 步，总 token 较 v7.14 −25.8%）；但首步仍合批加载 2 技能+glob 截断、main.c 5×480 行顺序读、prep22步；ledger 82 条 triage 处置全空（脚本 split 判断 3 段 vs 实际 4 段）却报 A/B/C 全覆盖；4 条 P2 仅 HardFault/Error_Handler 一条真，P2-1 全零应答、P2-3 solo_open_duty 残留、P2-4 PID 反制动均不成立/不可达；TX 绕过被写成 intentional separate channel、预装载降为建议、非锁存单轮回 OK 不动再次漏。
- v7.16：SKILL 回退到 v7.13 稳定规则集（保留 rc.4 deny 与 triage E 线索），新增大审查 divide-and-verify（≤~8 文件 fast path；≥~12 文件或 ≥6 模块：主线程调度 → 2–3 只读 hunter 并行 JSON 候选 → 每条候选由新上下文独立 verifier 尽力 DISPROVE → 主线程只汇总 CONFIRMED）；新增零依赖 check-ledger.mjs（triage 行数/4 段非空/disposition 合法/finding 引用有效/id 唯一/字段齐全/guards 引用有效；对 v7.15 实盘 ledger 实测 FAIL 164 errors exit1）；README 功能说明同步；测试 62/62；提交推送 main；效果待重跑。

## 2026-12-18 v7.16 修复：skill frontmatter 合法化 + 回归测试
- 回归：dc3ca7b 的 SKILL.md description 含未加引号 `divide-and-verify: `，js-yaml 报 bad indentation of a mapping entry (3:376)，code-review 技能从技能目录消失；session-637eb902（27 步/11.95min/总 2.96M）无技能可用，未走 divide-and-verify/triage/ledger/校验，仅通用审计（命中预装载、reset/fault 未停车、mpu6050_last 4 声明等；漏 TX 绕过、非锁存单轮回 OK）。
- 修复：description 改为 `divide-and-verify - ...` 合法纯量（js-yaml OK name=code-review）；review-skill.test 新增零依赖 parseSkillFrontmatter + 负例回归（拒绝未引号 `: `、` #`、重复 key、未闭合引号）；测试 63/63；待新会话确认技能列表含 code-review 后重跑。

## 2026-12-18 v7.17：路由/验证记录进入 ledger，防“自选快路径”绕过

- **依据（session-dc0f2fd2 有效重跑）**：技能加载已修复、triage/check-ledger/verify-quotes 真跑且过、3 条编号 finding 全真且 0 假报；但全程 0 subagent，模型在 step 9 把路由规则误记为 “<=~12 files fast path” 并只数 10 个 .c，而 triage 自己扫描了 18 个文件（Core/Src 9 + Core/Inc 9，另有 Startup 未读、未进文件表）。同时 accepted-design 豁免复发：别轮未锁存 fault 时单轮 sp/duty/step 回 OK 却被下一拍 any-fault 门控停止，模型识别了现象却拿 hold-stop 注释当豁免，降级为建议 2（v7.13 曾列为真 P2-4）。
- **v7.17 维护要点**：1) 路由计数必须以用户完整请求范围为准（头文件、启动/汇编、折叠文件夹都算），triage 的 `files scanned` 作为 `files_scanned` 自动写入骨架，模型只补 `files_requested`/`files_read`/`modules` 与 `route`；2) check-ledger.mjs 现在要求 route/scope/hunters/verifiers 字段齐全：≥12 文件或 ≥6 模块（或 9–11 文件且 >1 模块）禁止 `fast`；`divide` 要 2–3 个非空 hunters + 至少一条 verifiers，且每个编号 finding 必须有匹配的 `CONFIRMED` 记录（含非空 verifier/reason），REFUTED/UNVERIFIED 不得编号；`fast`/`fallback` 必须空 hunters/verifiers；subagent 不可用时用 `fallback` + 非空 `fallback_reason`；3) accepted-design 再收紧为简短反例（策略注释不豁免 OK-without-action），但不恢复 v7.15 整套冗长规则；4) 严重度锚点：独立看门狗兜底的 CPU fault handler 默认 P2，除非有正常输入可达/复位前确定性安全失效证据；5) 报告必须写 route/scope 且文件表覆盖全部请求文件（含头文件与非 C 文件，未读要说明）。
- **兼容性影响**：新 check-ledger 会拒绝 v7.16 及更早的旧 ledger（缺少 route/scope/hunters/verifiers 字段，实测旧实盘 ledger FAIL 7 errors）；这是有意的 schema 升级，不保留无路由字段的旧格式静默通过。重新运行审查时 triage --ledger 会生成含新字段的骨架；旧记录仅作历史材料，不再用于机械校验。若要读取旧 ledger，请显式迁移补字段而不是放宽校验。
- **验证**：全量 68/68；真实 ledger 副本端到端 7 场景（旧格式 FAIL、fast+18 文件 FAIL、divide 空 hunters/verifiers FAIL、REFUTED 编号 FAIL、divide 完整 OK、fallback 无 reason FAIL、fallback 有 reason OK）。`fallback` 出口避免无 subagent 环境被门禁硬卡死，但模型仍可能谎报“不可用”；机械校验只能约束字段一致性，不能证明 files_requested/modules 或 verifier 身份真实，后续审计仍应核对会话日志里的真实 subagent 派发/hunter/verifier 会话与文件读取。
- **未验证**：仅本地修改，未推送 GitHub（用户自行更新远端）；未重启 DSH；v7.17 未做真实模型重跑，分治是否被真实触发、hunter/verifier 输出质量与主+子 agent 成本仍待下一轮实测。

## 2026-12-18 v7.18：上游契约漂移防护、Persona 单一事实源、focus fail-open

- **借鉴来源**：dsh-deep-ptc-mode v2.9.9 的 preset 派生/快照回退、验证后替换 + last-good、按签名检查不轮询、health failed/pending 分流、可选层 fail-open。coding-token 仍是显式静态 preset，不运行时克隆官方组合；本轮只落低成本 P0。
- **上游契约文件（升级 DSH 后必须复核）**：`compatibility.json` 记录 sources/verifiedUpstream/observedOn 与三份快照 sha256；`test/fixtures/upstream/ptc.patch.yml`、`base.cordis.patch.yml` 是官方声明的字节级快照；`surface.json` 记录已知官方工具（60）、官方 prompt 段落（19）、官方 context（7）、runtime/plugin 段落（4）、observedVisibleTools（25）及各工具的 handling 分类（available/not-mounted/denied；denied 但可见记 residual-visible）。刷新步骤：1) 从新 DSH 安装的 `@deepseek-ai/dsh-web-app/presets/ptc.patch.yml` 与 `@deepseek-ai/dsh-base/cordis.patch.yml` 重新取字节（Windows 桌面版在 `app.asar` 内；按 asar 头 `headerPickleSize=readUInt32LE(4)`、`jsonLen=readUInt32LE(12)`、`base=8+headerPickleSize`、JSON offset 16 提取）；2) 重新扫描 `@deepseek-ai/*` 包 `lib/index.js`/`src/**/*.ts` 的工具与 section/context 名，补 config toolName 与常量注册（todo_write/exit_plan_mode）；最好再从新的真实 Coding 会话 system/message 的 ToolArgsMap 抽 observedVisibleTools；3) 更新 surface 分类、compatibility.json 的 verifiedUpstream/observedOn/三个 sha256；4) 跑 `npm run check:upstream` 与 `npm test`，按 FAIL 项决定是否更新 `DENY_TOOLS`/`HIDE_SECTIONS`（或改 SKILL/persona）。
- **检查器语义**：`upstream-contract.js` 是零依赖纯函数 + CLI。硬失败：compatibility/fixture 哈希不符、verifiedUpstream 不一致、coding-token 引用的 `@deepseek-ai/*` 模块不在官方快照、官方工具或段落未分类/分类与当前 DENY/HIDE 推导不符、HIDE 指向未知来源段落。软告警：observedVisibleTools ∩ DENY_TOOLS（当前 cua_run_code）——仅提示静态 deny 未屏蔽 per-agent 工具，不算测试失败。注意 `check:upstream` 不会自动读 live DSH，只验证随包快照；升级后需先刷新快照再跑。
- **已知实际漂移/待后续 P1**：v7.17 会话 observedVisibleTools 中 `cua_run_code` 在 DENY_TOOLS 却仍出现在 SDK；`stm32_wave`/`stm32_wave_action` 可见但不在 DENY_TOOLS（第三方 stm32 插件工具）。本轮未改静态工具名单/未做 allowlist；若要彻底解决，需先确认 DSH `ctx.tools` 是否支持 allow/枚举，再按 deep-ptc-mode 的动态工具策略设计（P1，未获批）。
- **Persona/规则单一事实源**：code-review 路由阈值只写在 `skills/code-review/SKILL.md`；`cordis.patch.yml:44` 已改成 `skill owns routing/divide-and-verify rules`，不再重复 `<=~12 files` 旧阈值。focus.test 禁止旧阈值回潮。后续修改路由规则只改 SKILL + 对应 review-skill 断言，不要再在 persona 复制一套。
- **fail-open 约定**：`focus.js` 的 `createWarnOnce` 每个 label 只告警一次（优先 ctx.logger.warn，否则 console.warn）。`system-prompt/assemble` 与 `agent/request` 的 `await next()` 必须在 try 外，宿主错误不能被吞；只捕获自有过滤/封顶逻辑失败并返回宿主原 assembly/callConfig。`session/event` 跟踪失败忽略事件；`coding:progress-reminder` 的 text 失败返回空串（每请求绝不能抛）。新增可选 hook/layer 沿用此模式；不要用 `catch {}` 静默吞错。
- **验证**：全量 79/79（新增 upstream-contract.test 8 + focus fail-open 3）；`npm run check:upstream` OK exit0 + cua_run_code WARN。未做真实 DSH 会话重跑；未推送 GitHub（本地工作树修改，用户自行更新远端）。

## 2026-12-18 v7.19：工具正向策略 + 动态派生 Coding preset（借鉴 deep-ptc-mode 2.9.9）

- **结构变更**：`cordis.patch.yml` 只留根插件 `coding-token`（静态 `preset-coding` 行移除，避免动态注册同 id 冲突）；静态预设迁到 `presets/coding-static.json`（18 顶层行；`tool-registry-ptc` 指向 `dsh-coding-token/tool-registry`）。根插件在可选 `ctx.inject(['agentPresets'])` 子上下文启动 `startCodingPresetPublisher`；新增文件 `tool-policy.js`、`tool-registry.js`、`host-runtime.js`、`preset-derive.js`、`preset-runtime.js`。修改配置（maxOutputTokens/progressEverySteps/persona/自定义技能目录）请改 `presets/coding-static.json`（派生时自有 focus 行取自该快照），不要再改已移除的静态行。
- **工具面维护规则**：可见性由 `tool-policy.js` 的 `ALLOW_TOOLS` 正向决定（26 项，含平台二选一 bash/pwsh）；新官方/第三方工具默认隐藏，需要时评审后加入 ALLOW 并更新 surface.json 的 knownOfficialTools/officialToolsByHandling/expectedVisibleToolsWindows；不要退回只维护 DENY 黑名单。per-agent 注入的工具（cua_run_code）不归 restrict 管，由过滤 PTC root（bindings 过滤）+ focus 执行 guard 双保险；若未来官方模块导出形状变化，tool-registry 退回官方 apply 并告警，此时 guard 仍拦截执行但 SDK 可能重新出现该工具（升级契约需核对）。`legacy deny` 只在 allow 被拒（旧宿主/挂载时序）时兜底，应观察日志 `focus allowlist failed`。
- **动态派生维护规则**：`preset-derive.js` 只做 Coding 自有差异：排除 9 项（按 id+模块名）、替换 persona/skill-filesystem/pruner/subagent-control/tool-registry、追加 coding-focus；其余官方行深浅拷贝继承（新增/改名/配置变化自动跟随）。真实 rc.4 官方 fixture 派生结果与静态快照完全相等，未来改规则后应保持/更新此等式并同步 `presets/coding-static.json`。`preset-runtime.js` 复用 deep-ptc 的 5s 超时 resolve 包装与 `loader/volatile-update` 检查（无轮询）；失败顺序：声明→静态回退；首次派生注册失败→静态；更新失败→恢复并保留 last-good；dispose 还原 resolve/unregister。`host-runtime.js` 的 loadYaml/parse 走宿主 js-yaml + `!!js`→`{__jsExpr}` 普通对象；package.json peerDependencies 声明 `@deepseek-ai/dsh-web-app` 与 `@deepseek-ai/dsh-tool-registry-ptc`（linked install 路由，学习 deep-ptc-mode）。
- **契约维护**：surface.json observed 28 修正（零参数 Record 工具 list_agents/exit_worktree/job_list 之前被正则漏掉）；knownOfficialTools 61 加 cua_run_code；分类 allowed26/filtered34/hidden-per-agent1；knownLegacyLeaks 3；knownResidualVisibleTools=[]；expectedVisibleToolsWindows 25；compatibility.json mode=derived 增 staticCoding sha256。升级 DSH 后要重新提取 ptc/base/surface、更新哈希、核对 ALLOW/HIDDEN/HIDE_SECTIONS、重跑 `npm run check:upstream`（现 0 WARN）与 `npm test`。
- **验证与未验证**：`npm test` 95/95 pass；`check:upstream` OK exit0 无 WARN；真实 YAML 冒烟解析/派生与静态快照相等。未重启 DSH、未改 profile/运行副本、未提交/未推送（远端 3581c57）；运行时装载/动态注册/peer 解析/真实 Coding SDK 隐藏效果仍待用户更新并重启后验证；`check:upstream` 只查静态契约，不替代真实会话验收。
## 2026-12-18 v7.20：corrected 复验、文件计数/量化纪律、分治成本、source 日志

- **依据**：v7.17–v7.19 真实会话复核（session-dc0f2fd2 / 3d8e0590 / 4cde5cd5）暴露：verifier 对原候选判 REFUTED 但给出 `corrected_claim`（P2，如 `Error_Handler` 缺口）时被直接丢进建议；`files_read` 把未读的 `main_v1.c` 计入且报告文件表不一致；PID 增速用 limiter 上限冒充而未按 reset 后 `Ki x error` 实际动力学推导；hunter 长时间运行（400–500 s）且协调者轮询/重复等待、报告不披露被中断子代理；发布器缺少成功路径 source 日志。
- **维护规则**：① 任何 verifier 返回 `corrected_claim` + P0–P2 `corrected_severity` 必须视为新候选，交不同 verifier 以 `follows` 复验；`check-ledger` 校验 follows 链（悬空/成环/同 verifier/未编号 CONFIRMED 均报错），既有 CONFIRMED finding 的降级/移入建议需新证据与新 verifier。② `files_read` 只计实际 read 覆盖的请求文件，未读进 `files_unread`（file+reason），报告文件表去重数须等于 `files_read`。③ 定量结论按触发状态动力学推导并写明算术，limiter 仅标注上界。④ hunter 约 180 s 硬预算 + 约 30 s 宽限后 interrupt 换窄分区，协调者等待期不深读不轮询，报告披露中断/替换。⑤ 发布器 source 日志为排查实际生效路径的事实来源，新增分支须保持 source 值（live-official-ptc/static-fallback/last-good）与摘要字段稳定。
- **验证**：`npm test` 100/100 pass；`check:upstream` OK exit0 无 WARN；`git diff --check` exit0。未重启 DSH、未改 profile/运行副本/配置、未提交/未推送（远端 3581c57）。
- **限制/待验证**：ledger 机检只保证字段一致，不能证明 verifier 真正独立或结论正确；hunter 预算/协调者纪律/量化推导为文本约定。v7.20 真实会话效果（corrected 复验遵循、成本回落、source 日志）需用户更新并重启后重跑新会话验证。
## 2026-12-18 v7.21：wait/list 纪律、替换 hunter 硬宽限、per-spawn 计数与报告披露

- **依据**：session-abc533e9 真实 divide-and-verify 重跑（14 子代理、corrected P2 链、20/20 文件覆盖通过）暴露：17 次 wait 后 17 次 list_agents（14 次非超时 wait 后的冗余调用）；hunter-a 约 197 s 合规，但替换的 hunter-a1/a2 约 240 s 才 interrupt（超过 180+30 s）；最终报告只写“两名 main.c hunter 超时中止”，实际 hunter-a/a1/a2 三名均被中断，且缺 hunter/verifier 总数与 corrected follows 披露；台账把 hunter-a/a1/a2 合并成一条字符串导致 check-ledger 抓不到少报。
- **维护规则**：① hunter 每次 spawn（含替换）独立计时 `warn_at=spawn+180 s`、`stop_at=spawn+210 s`；wrap-up 后 wait 的 timeout ≤ 剩余宽限，到 stop_at 立即 interrupt；禁止提前 wrap-up 后拖过 stop。② `wait_agent timedOut:false` 即完成/通知，不得随后调用 `list_agents`；list_agents 仅允许在 wait 超时或 interrupt/replacement 决策前。③ ledger 的 `hunters` 为 per-spawn 对象 `{name,scope,status,replaced_by?}`，修复关系只能指向更靠后的条目；四项计数 `hunters_spawned/hunters_completed/hunters_interrupted/verifiers_spawned` 必须与数组/状态/distinct verifier 身份数一致，禁止把多个 hunter 合并成一条；divide 需 2–3 个根 hunter；fast/fallback 计数为 0。④ 报告必须打印 `subagents:` 披露行（含 interrupted 名称与 replaced_by、verifiers_spawned 和 corrected P0–P2 follows 结果），数字与 ledger 一致。
- **兼容性**：v7.21 是 schema 升级，旧 ≤v7.20 字符串/合并 hunters 台账会被 check-ledger 拒绝（当前 v7.20 实盘 ledger 实测 FAIL 8 errors），需按 triage 新骨架/per-spawn 对象重写。旧记录仅作历史材料。
- **验证**：`npm test` 102/102 pass；`check:upstream` OK exit0 无 WARN；`git diff --check` exit0；未重启 DSH、未改 profile/运行副本/配置、未提交/未推送（远端 3581c57）。
- **限制/待验证**：wait/list 与 hunter 预算、报告披露仍是技能文本约定，check-ledger 只能校验台账自报字段；v7.21 实际重跑（无冗余 list_agents、替换 hunter 在 210 s 内 interrupt、报告完整披露）需用户更新并重启后重跑新会话验证。
## 2026-12-18 v7.22：范围全树枚举与 210 s 硬截止

- **依据**：session-b96c16f3（v7.21 真实重跑）证实 wait/list 与 per-spawn 计数/披露行、corrected P2 链生效；残留：Core 目录树截图（Inc/Startup 折叠、Src 展开）被缩成只审 10 个 `build/Core/Src/*.c`，10/10/10、triage A=0（前两次同类会话按 20 文件处理），漏头文件/启动文件；hunter-a 在 wrap-up 后 `wait_agent(30000)` 到 ~230 s 才返回 []，超 spawn+210 s 硬截止约 20 s。
- **维护规则**：① 请求展示文件夹树/截图或读全部时，`files_requested` 必须递归枚举该文件夹全部文件（headers/sources/startup/assembly，含折叠子目录），不得缩为展开的 .c 或 triage 扫描数；triage 必须传入全部源码与头文件目录（如 `Inc` + `Src`），`files_scanned` 可小于 `files_requested`；有意不读的旧文件留在 `files_requested` 并记入 `files_unread`；报告第 3 项做 Scope sanity check（有 Inc/header 或 Startup 而 files_requested==files_scanned==.c 数且 A=0 时必须重枚举），第 7 项文件表包含折叠目录文件。② wrap-up 后 `remaining = stop_at - now`，`wait_agent({timeout_ms: remaining})`（clamp 1..30000，不用固定 30 s）；wait 返回后立即看墙钟，hunter 仍在跑且 `now >= stop_at` 立即 `interrupt_agent` 且不再开新 wait；replacement 仍各自 180 s 时钟。
- **验证**：`npm test` 102/102 pass；`check:upstream` OK exit0 无 WARN；`git diff --check` exit0；未重启 DSH、未改 profile/运行副本/配置、未提交/未推送（远端 3581c57）。
- **限制/待验证**：范围枚举与时间预算仍为技能文本约定，check-ledger 无法自动识别截图折叠目录或实时墙钟；v7.22 真实效果需用户更新并重启后重跑新会话验证。
## 2026-12-18 v7.23：八项建议逐条加固（结论稳定性优先）

- **依据**：评估指出 v7.22 后首要问题是结论跨轮不稳定（HardFault P1→P3、单轮 OK 不动作 P2→无问题），其次才是成本；另有旧台账污染、范围缩水、等待边界、技能膨胀、父会话漏计子代理、缺独立评测。
- **维护规则**：① verifier 三维（mechanism/reachability/severity）分离，机制成立不得因严重度分歧被整体否定；严重度引用稳定锚点。② 状态机/门控审查强制状态转换表，按命令最终效果判定。③ 每轮唯一 review_id + generated_at，禁止复用他轮 verifier/hunters 记录；旧台账只作参考。④ 文件覆盖用逐文件 complete/partial/unread 清单 + enumerateScope 物理行枚举，complete+partial=files_read、unread=files_unread.length、总数=files_requested。⑤ wait 尊重宿主最小超时，剩余宽限不足时到 stop_at 立即 interrupt。⑥ 嵌入式专项规则放 references/，SKILL 留核心；改规则同步 review-skill（读合并内容）。⑦ 团队成本用 aggregateTeamUsage 纯函数；live 接线依赖宿主子会话用量，不虚构。⑧ 评测夹具/答案键放 test/（非审查目录），改门禁同步 review-eval。
- **兼容性**：v7.23 是 schema 升级——check-ledger 现要求 review_id 与 files 覆盖清单，旧版（≤v7.22，无 review_id/files）台账会被拒绝，需按 triage 新骨架重写；hunters per-spawn 对象/四项计数沿用 v7.21。
- **验证**：`npm test` 115/115 pass；`check:upstream` OK exit0 无 WARN；`git diff --check` exit0；未重启 DSH、未改 profile/运行副本/配置、未提交/未推送（远端 3581c57）。
- **限制/待验证**：三维结论/状态表/范围/等待仍为文本约定，check-ledger 只校验自报字段；评测验证机械门禁，模型推理召回与团队统计 live 接线需用户更新并重启后重跑新会话验证。
## 2026-12-18 v7.24：严重度锚点/状态表/预算保持/披露完整/并发预检

- **依据**：session-e9fa0f1d 真实重跑（16 子代理、20 文件全覆盖、review_id/三维字段/披露行生效、findings 5→8）暴露：HardFault P1-1 的 verifier 自填 FAULT_ONLY 却定 P1（历史 P2→P3→P1 漂移）；报告无状态转换表；原 hunter-a/b 被 wake 后未重算截止、无 wrap-up，约 250 s 才 interrupt；披露行 interrupted=3 漏列被 lead 接管的 hunter-a2；一次 verifier 批量启动撞并发上限 8。
- **维护规则**：① 严重度锚点机械化：FAULT_ONLY 定 P0/P1 必须有 `escalation_evidence`（正常输入路径或复位前确定性安全失效），否则默认 P2；UNREACHABLE 不得编号 P0/P1。② 状态机/门控审查的每一行写入 ledger `state_transitions`（`{initial,operation,immediate,next,final}` 五列非空），divide 至少一行，报告第 4 项打印表格。③ wait_agent 被一个 hunter 消息唤醒不得重置其他 hunter 的 warn_at/stop_at；逐个发 wrap-up，下一次 wait 取最小剩余截止。④ interrupted 且无 replaced_by 必须写 `taken_over_by`，披露行列出每个 interrupted hunter（含 lead-takeover）。⑤ 批量 spawn verifier 前按宿主 active-child limit 预检；失败启动不计 spawn 计数，等槽位重试。
- **兼容性**：v7.24 继续 schema 升级——check-ledger 要求 `state_transitions`、interrupted 无替换者带 `taken_over_by`、FAULT_ONLY P0/P1 带 `escalation_evidence`；旧版（≤v7.23）台账会被拒绝，需按 triage 新骨架重写。
- **验证**：`npm test` 118/118 pass；`check:upstream` OK exit0 无 WARN；`git diff --check` exit0；未重启 DSH、未改 profile/运行副本/配置、未提交/未推送（远端 3581c57）。
- **限制/待验证**：锚点/状态表/预算/披露仍为技能与台账自报字段，check-ledger 不能验证证据真实充分或报告是否照印；v7.24 真实效果需用户更新并重启后重跑新会话验证。
## 2026-12-18 v7.25：技能精简/按需加载、一次性加载、verifier/hunter 预算与模型披露

- **依据**：session-57f12ec6（v7.24 + deepseek-flash low）质量最好（11 findings/0 P1，状态迁移表与披露完整）但成本高：70 步、21 子代理（18 verifiers）、主线程 6.46M token、每 finding 587k（e9fa 358k）；skill 4 次/2 秒重复调用；hunter-a ~149 s ran out of room；一次 list_agents 在非超时通知后/批量启动前，与 wait/list 条款张力；对比受模型切换混杂。
- **维护规则**：① SKILL 保持精简核心（当前 32.3k 字符，≤34k 断言），长细节放 references/ 按需一次读取；同一审查只加载一次 code-review，禁止重复 skill 调用/重读段落。② verifier 预算：首轮≤8 候选、每 verifier≤2 个相关候选、总 verifier 会话≤12（含 corrected/设计复核），低危 P3/设计复核转未验证建议；check-ledger 机械限制 verifier 记录/总数。③ 批量启动前允许一次 list_agents 容量预检。④ hunter 输出预算约 6 步/12k tokens，临近上限立即返回；180/210 s 截止保留。⑤ 报告写实际 provider/model/reasoningEffort，模型切换需注明；ledger 可选 model/reasoning 非空校验。⑥ 团队 token 用 aggregateTeamUsage 合并已采集状态；live 子会话采集仍依赖宿主接口，不虚构。
- **兼容性**：v7.25 继续 schema 升级——check-ledger 拒绝每 verifier >2 条记录或 verifiers_spawned >12 的台账（旧 57f 的 18 verifier 台账实测 FAIL 1 error）及空 model/reasoning；旧版台账需按新预算重写。
- **验证**：`npm test` 120/120 pass；`check:upstream` OK exit0 无 WARN；`git diff --check` exit0；未重启 DSH、未改 profile/运行副本/配置、未提交/未推送（远端 3581c57）。
- **限制/待验证**：精简与预算/披露为技能与台账自报约定，check-ledger 不验证真实加载次数或报告照印；57f 成本/质量变化受模型切换影响，v7.25 效果需固定模型重跑验证。
## 2026-12-18 v7.26：推理档披露、P0/P1 与 P3→P2 升级证据、技能再瘦身

- **依据**：session-579136f0 暴露 reasoning 实际 max 但报告/ledger 写 default；cd 的 reset P2→P1 无新证据；verifier-2 corrected P3 被 follow-up 确认 P2 却无升级理由；SKILL 仍被 prune 后重复加载 4 次。
- **维护规则**：① `model` 写 `provider/model`，`reasoning` 写宿主实际档位（off|minimal|low|medium|high|max|unspecified），禁止 `default` 占位；报告注明模型/推理档变化对对比的混杂。② 任何 P0/P1（含 NORMAL_INPUT）须有非空 `escalation_evidence`；稳定锚点：reset 短窗口默认 P2、seq 撕裂默认 P3 建议、yaw-hold 设计接受需注释/文档明确且既有 finding 无新证据保持原严重度。③ 原 corrected P3 的 follow-up CONFIRMED P0-P2 也须带 `escalation_evidence`。④ divide 细则放 `references/divide.md` 按需读一次，SKILL 核心当前 23.7k（≤26k 断言）；继续警惕 skill 输出被 prune 重载。
- **外部兼容**：dsh-agent-team-playbook v1.52.6 与 coding-token 无技术硬冲突（独立插件 id/命令/投影/预设），但当前配置会把 29KB AGENTS.playbook.md 注入主会话及子代理，增加 Coding token 成本并与 code-review 只读/紧凑纪律竞争；建议按需调 summary/applyToSubagents，本轮未改其配置。
- **验证**：`npm test` 123/123 pass；`check:upstream` OK exit0 无 WARN；`git diff --check` exit0；旧 579 台账新检查 FAIL 2 errors（reasoning default、P3→P2 无证据）；未重启 DSH、未改 profile/运行副本/配置、未提交/未推送（远端 3581c57）。
- **限制/待验证**：check-ledger 不能验证 reasoning 是否如实或报告是否实际打印；divide 参考读取次数需日志核验；v7.26 真实效果需固定模型重跑验证。
## 2026-12-18 v7.27：子代理 Token 总账

- **依据**：父会话统计系统性低估 divide-and-verify 成本（6ab 子代理约 3.7M vs lead 9.3M/两回合）；v7.23 纯聚合函数缺采集接线。
- **维护规则**：① 团队总账唯一入口为 `team-usage.js`（CLI/库）与 `/tokens team`；新增子代理来源时保持三级回退 projcache→log-fold→missing，missing 不计零。② roots 仅经 `CODING_TOKEN_SESSIONS_ROOT`/`CODING_TOKEN_PROJCACHE_ROOT` 覆盖（测试），生产默认 `~/.dsh`。③ ledger `team_usage` 为可选字段，但 divide 审查一旦写入即受 check-ledger 算术与覆盖校验；报告第 5 项必须打印团队行。④ 不虚构宿主接口：面板投影不折子会话，credits 缺失如实 n/a。⑤ 会话日志为 zstd jsonl，解析须容忍坏行与缺 usage 事件。
- **验证**：真实 6ab 收集结果与投影逐字一致、11 子代理全计入；`npm test` 129/129；`check:upstream` OK 0 WARN；`git diff --check` exit0；未重启 DSH、未改 profile/运行副本/配置、未提交/未推送（远端 3581c57）。
- **限制/待验证**：缓存滞后、children credits 不可得、模型是否真跑收集器需新会话验证。
## 2026-12-19 v7.28：面向改代码的子代理协作

- **依据**：用户明确“不只审查，之后还得改代码”。playbook 06 的组队判据/任务书/写范围/交付/接手/两次失败/时间账值得借鉴；Coding 之前只有只读 code-review。
- **维护规则**：① 改代码任务用 `team-coding`（不混入只读 code-review）：≥2 独立写范围才分派 2-3 implementer；Lead 必须写 brief（目标/非目标/验收/互斥写范围/禁止提交流程/预算），实现者只改自己范围并交「完成/改动/证据/风险/建议」；Lead 自己读 diff、跑构建测试并整合；两次失败上报；replacement brief 带已试/已改/剩余/阻塞。② code-review 的 `divide.md` 要求自包含 brief（含 non-goals/证据门槛）、hunter 行段互斥；替换 hunter 前按剩余范围判成本（小范围 Lead 接管 `taken_over_by`，不硬补）；两次追证不闭合 → UNVERIFIED/[]。③ team-usage 的 elapsedSec 是墙钟跨度，含等待；报告团队行可带耗时摘要。④ 不把 playbook 常驻内容复制进 Coding，不引入其依赖。
- **验证**：`npm test` 131/131；`check:upstream` OK 0 WARN；`git diff --check` exit0；真实 6ab team-usage timing 运行成功；未重启 DSH、未改 profile/运行副本/配置、未提交/未推送（HEAD 用户提交 2fb9b33）。
- **限制/待验证**：team-coding/brief 判据是文本约定，无机械门禁；elapsedSec 含空闲；需新会话验证模型是否真按此用子代理改代码。

## 2026-12-19 v7.29：全量审查降本、diff 复核与 elapsed 过滤

- **全量预算**：code-review divide 的主线程目标 ≤~30 步、团队 ≤~3M tokens；hunter 120/150 s、≤~4 步/≤~8k output。预算/截止到点即停，只保留 CONFIRMED 结果并报告未覆盖，不为“多查一点”加 wait 或 hunter。阈值以 `skills/code-review/references/divide.md` 为准，SKILL Stage 1 只保留摘要/指针。
- **等待硬约束**：`wait_agent` 单次 timeout ≤120000 ms（宿主会把更大的 timeout 截断）；错误/超时不是完成，须按每个 hunter 的 spawn 重算 `warn_at=spawn+120 s`/`stop_at=spawn+150 s`，不得重置钟；到 stop_at 立即 `interrupt_agent`，不跨过 150 s 继续等；替换 hunter 各自获得新的 120/150 s 时钟。
- **fix-verify / diff review**：用户要求复核刚改的修复或只改少数文件时，用 git diff/git status 或备份/哈希比对列变更文件与 hunk，`files_requested` 与 triage 只含变更文件（必要直接调用方作只读上下文），默认单 Agent fast path，不派 3 hunter、不重读全部未变文件；只有 diff 很大或独立模块才 divide；修复轮默认只审变更 hunk，除非用户明确要求全树重审。
- **技能加载**：纯只读 code-review 不加载 `stm32-workflow`，嵌入式检查用 `references/embedded.md`；加载纪律仍是一次性/按需，不重复调用 skill。
- **时间账**：`team-usage.js` 的 elapsedSec 只取 `assistant/message`、`step/end`、`turn/end` 的最后时间，忽略 `plugin:*`（可迟到到回合结束之后）；测试夹具必须含迟到 plugin 事件回归。team-usage 在 check-ledger/verify-quotes 全部通过后作为最后一次工具调用收尾，最终快照用于报告与 ledger team_usage（勿引用早期 7.35M 快照当最终 8.48M）。
- **同步位置**：改这些规则须同步 `SKILL.md`、`references/divide.md`、`references/ledger.md`、`references/report.md`、`test/review-skill.test.mjs`、`test/team-usage.test.mjs`、README 与 docs/CHANGELOG、docs/VERIFICATION、本文件；不要重写旧版历史阈值条目，只确保当前口径一致。
- **验证**：`npm test --silent` 133/133；`npm run check:upstream --silent` OK 0 WARN；`git diff --check` exit 0；真实会话 elapsedSec 复验 hunter-b 340.5 s（过滤前 1079.1 s）。未重启 DSH、未改 profile/运行副本/配置、未提交/未推送。
- **限制**：预算/路由/加载/排序仍是技能文本约定，需新会话真实重跑验证；elapsedSec 仍含等待/空闲，只是过滤 plugin 噪声。

## 2026-12-19 v7.30：catalog 禁加载、阶段预算门、修复后收口

- **加载前的约束放 description**：`code-review` 的 frontmatter description 是模型选 skill 前唯一可见的信号；纯只读 review 不加载 stm32-workflow 的提示必须同时放这里。不要删除/禁用/缩小 stm32-workflow 的触发范围，后续烧录/构建仍要用它。
- **prune 后不重载**：大块 skill/reference 结果可能被 prune；加载时先写 compact checklist，之后不要为找回被裁掉的文本再次调用 skill。
- **阶段预算门**：`team-usage.js --gate` 是 v7.30 的可机读门禁（默认 FULL_REVIEW_BUDGET：leadSteps 30、teamTokens 3,000,000；>= 任一 → STOP/exit 3；缺数据 fail-safe STOP）。divide 流程必须在第一波 hunter 返回后、每次 verifier/replacement 批次前调用；STOP 不再 spawn/wait，仅保留已有 CONFIRMED 并报告未覆盖。修改阈值要同步 team-usage.js、SKILL/divide、测试与本记录。
- **修复回合收口**：最后编辑与验证之后必须重新跑 team-usage 并报告最新总账；旧（审查结束）快照不算，v7.29 反例 5.4M→10.56M。修复后走 code-review 的 fix-verify/diff review 只审变更 hunk，成功编译不是 review；全树重审只在用户明确要求时。
- **测试**：review-skill 的 v7.30 断言覆盖 catalog 文案、prune、gate、修复后收口；team-usage gate 边界与 CLI `--gate` 0/3 退出码；`npm test` 136/136、check:upstream OK 0 WARN、git diff --check exit 0。
- **限制**：gate 仍需模型主动调用；宿主没有在 30 步时自动打断。真实会话效果待新会话验证。

## 2026-12-19 v7.31：运行时 review 预算硬拦截与 prune 提示

- **硬门禁在 focus.js，不在 skill 文本里**：`installReviewBudgetGuard` 通过 `session/event` 跟踪当前 turn 的 reviewActive/steps，并在 `ctx.tools.guard` 拒绝新 `subagent`/`subagent_fork`/`wait_agent`；`interrupt_agent` 必须放行以便收尾。非 review turn 不得误拦；turn/start 重置计数。
- **阈值同源**：使用 team-usage.js 的 `reviewBudgetGate`（30 lead steps / 3,000,000 team tokens）与 `FULL_REVIEW_BUDGET` 口径；baseline 在加载 code-review 时用 `collectTeamUsage({sessionId})` 捕获，guard 取增量。`deps.collectTeamUsage` 是单测 seam；生产调用真实 collector。usage 读不到时至少按步数拦截并 warnOnce。
- **prune 提示**：`compaction/prune` 且 reviewActive 时设一次 pending，`coding:review-prune-notice` context 在下一次请求返回短提示，之后 assistant/message 清除；不要把 text 变成纯函数之外的副作用。
- **测试**：focus.test 的 guard/listener 数量断言已随新增组件更新；新 3 个测试覆盖 29/30、3M 边界、缺 usage 兜底、interrupt 放行、prune 一次后清除。`npm test` 139/139、upstream OK 0 WARN、diff-check 0。
- **限制/待验证**：需新会话/重启加载才生效；`session.id`/team-usage 本地日志不可得时只能步骤拦截；同步读日志的延迟未在超大日志实测。历史 step45 回放只说明门会拦，不等于真实重跑。

## 2026-12-19 v7.32–v7.34：工作状态、单 Agent 路由、编码技能、增量预算

- **工作状态在投影，不在内存 WeakMap**：codingWorkState 是 sessionProjections 投影（index.js），可压缩/重载恢复；语义字段来自模型 ```work-state``` 标记块，机械信号来自事件。改 fold 须保持 JSON-safe、无关事件返回同引用、checkpoint+suffix=full replay。
- **context 门控**：coding:work-state context 用 ctx.get('systemPrompt')（可选），renderWorkState 非 active 返回 ''，避免污染非编码会话；text 绝不抛错。
- **single 路由**：大审查单 Agent 用 route single（任意规模、无子代理、完整门禁）；fast 仍限小范围，divide 留给独立/高风险。改路由须同步 check-ledger ROUTES/分支、SKILL、ledger.md、review-skill 与 check-ledger 测试。
- **失效与重复读取**：编辑被引用文件→fact 标 STALE（invalidateFile  bump fileGen）；重复读未变更文件计 duplicateReads；停滞≥STAGNATION_THRESHOLD(4) 提示。改阈值须同步 work-state.test 与 coding-eval。
- **增量用量**：collectTeamUsageCached 短 TTL（默认 1.5s）避免预算检查反复解压日志；focus guard 默认用缓存，deps.collectTeamUsage seam 供测试覆盖；需新鲜总数用 ttl=0 或 collectTeamUsage。
- **分阶段输出**：phaseOutputTarget 是指引非硬截断；硬上限仍 DEFAULT_MAX_OUTPUT_TOKENS=32768，保留长思考。改目标须同步 work-state.test。
- **code-implement**：单 Agent 默认实现工作流；team-coding 仅≥2 独立写范围。修后必须重收 team-usage（最终快照），diff 复核变更 hunk。
- **评测**：test/coding-eval.test.mjs 为离线确定性场景；真实降本/提速需固定模型新会话对照，勿把离线通过当成实测收益。
- **验证**：npm test 161/161、upstream OK 0 WARN、diff-check 0。未提交/推送、未改配置/固件、未重启。

## 2026-12-19 v7.35：work-state 可达性、范围重复读、single 预算门与收口

- **systemPrompt 必须 inject**：宿主层 `ctx.get('systemPrompt')` 可为 undefined；index.js inject 列表需含 systemPrompt 并用 ctx.systemPrompt（fallback get）。改 work-state context 注册要保留 plugin test 的 active 渲染断言。
- **work-state 语法在 SKILL 内联**：模型没去读 work-state.md；SKILL 必须保留 ```work-state``` JSON 示例（goal/phase/constraints/facts/todos），否则语义更新为 0。
- **duplicateReads 行范围**：recordRead(offset,limit)→{start,end}，范围重叠才算 duplicate；分块读不误报；写入后旧范围失效。改判定需同步 work-state.test。
- **single 预算门**：SINGLE_REVIEW_BUDGET={leadSteps:25,teamTokens:2000000}；focus 在 reviewActive 轮累计 lead tokens（usage 四桶），context `coding:single-review-budget` 强提示；guard 拒绝 read/grep/glob/read_image，保留 write/pwsh/interrupt。达 30/3M 仍由原 FULL_REVIEW_BUDGET 拦 spawn/wait。
- **收口**：team token line 覆盖 divide 与 single；single 也需最终 team-usage 与修后重收；code-implement 修后走 code-review fix-verify/diff review；备份规则硬性要求先快照后改（备份失败就手工先拷贝，绝不改完改名为 post-*）。
- **验证**：npm test 168/168、upstream OK 0 WARN、diff-check 0；仍为离线测试，需新会话实测。

## 2026-12-19 v7.36：宿主强制 closeout 与 25+3 收尾预算

- **team-usage pending**：reviewActive turn 的 turn/end 若 collected=false → teamUsagePending=true；检测到 pwsh 命令 `/node...team-usage(.js)/i` → collected=true, pending=false。下一请求 context order126 显示强制提示。不要把该检测绑定到文件 read 或 skill 文本。
- **fix-verify pending**：任何 write/edit/apply_patch 令 edited=true；turn/end → fixVerifyPending=true；加载 code-review skill 后清。context order127。
- **25+3 预算**：SINGLE_REVIEW_BUDGET={leadSteps:25,teamTokens:2_000_000,wrapUpSteps:3}；达到后 exploration (read/grep/glob/read_image) 拒，write/pwsh 有 3 步豁免；超过（steps > wrapAtStep+3）除 interrupt_agent 外全拒。改数值须同步 focus.test 与 docs。
- **验证**：npm test 170/170、upstream OK 0 WARN、diff-check 0；仍需新会话实测 context 是否改变模型行为。

## 2026-12-19 v7.37：reasoning marker、机械门禁、即时 fix-verify、team-tokens 行

- **work-state marker**：visible text 优先，reasoning 块回退（work-state.js assistantReasoning）。不要只解析 reasoning，也不要把 reasoning 当可见输出。
- **机械门禁**：focus 用 pwsh cmd 正则识别 triage.mjs/check-ledger.mjs/verify-quotes.mjs → gateTriage/gateLedger/gateQuotes；reviewActive turn/end 缺任一 → gatesPending，context 128 列缺失项；全齐后清。turn/start 在 gatesPending 时不得重置 gate 状态。
- **fix-verify 即时**：isSourceEditCall 识别 write/edit/apply_patch 并排除 .review-scratch 路径；source edit 立即 fixVerifyPending，加载 code-review 清。
- **team-tokens 行**：team-usage 命令 → teamTokensReportPending，context 129 要求报告 team tokens 行；visible text 含 `team tokens` 清。
- **验证**：npm test 174/174、upstream OK 0 WARN、diff-check 0；仍需新会话实测。

## 2026-12-19 v7.38：脚本检测、implement 预算、证据化义务、收尾兜底

- **脚本检测统一走 scriptTextOf**：pwsh/run_code/bash/shell，args 可能是字符串（tool/call 的 run_code）；新增检测项时不要只读 `arguments.command`。
- **回合预算**：review 回合 SINGLE_REVIEW_BUDGET（25/2M/+3），implement 回合 IMPLEMENT_BUDGET（15/1.5M/+3）；改数值同步 team-usage.js、focus.js、测试与文档。
- **fix-verify 需证据**：加载 code-review 不清除；`isDiffReviewCall`（git diff / diff --no-index / verify-quotes.mjs / check-ledger.mjs）且必须晚于最近一次 source edit。
- **门禁需结果**：gateLedgerCmd/gateQuotesCmd 记录 eventSeq，tool/result 文本含 `ledger: OK` / `summary: N pass, 0 fail` 才置 passed；triage 以调用为准。
- **收尾兜底**：预算门触发且 missingObligations(state) 非空时，guard 同时拒绝 spawn/wait；宽限耗尽消息必须列出未完成义务。注意 guard 无法阻止回合结束。
- **验证**：npm test 177/177、upstream OK 0 WARN、diff-check 0；仍需新会话实测。

## 2026-12-19 v7.39：调用形状与证据收紧

- **脚本执行判定**：`invokesScript(text, name)` = `INVOCATION_HEAD + name`，要求 node/npx + 脚本路径（边界含引号/反引号）。新增检测项必须走它，不要用裸 `/name\.mjs/`。
- **diff 证据**：`isDiffReviewCall` 必须先 `isScriptTool`；`git diff`/`diff --no-index` 边界不含引号；gate 脚本作证据需调用形状。apply_patch 正文永远不算证据。
- **门禁通过**：`ledger: OK (findings <数字>` 才算（源码模板含 `${}` 不会命中）；verify-quotes 需 `summary: N pass, 0 fail`。
- **死代码**：isCodeReviewSkillEvent 已删，勿再引入；skill 识别统一用 codingSkillOf。
- **验证**：npm test 180/180、upstream OK 0 WARN、diff-check 0；仍需新会话实测。

## 2026-12-19 v7.40：宿主会话读取工具进入白名单

- **策略**：`sessions_list`/`sessions_read`/`sessions_search` 属 ALLOW_TOOLS（只读）；`session_send_message` 仍属 LEGACY_DENY_TOOLS。改这两个数组时同步 focus.test 的长度与成员断言。
- **契约**：三者不在 surface.json 的任何列表中，因此 allow 数变化不会触发漂移；若将来要把它们纳入契约校验，需同时更新 surface.json 的 observed/expected 列表与 compatibility.json 的 sha256。
- **验证**：focus 32/32、check:upstream OK（allow 29 / 0 WARN）、npm test 全绿、diff-check 0；真实可见性需新会话确认。

## 2026-12-21 v7.41：分支安全加固与 work-state 回归修复

- **renderWorkState 不能对已序列化 JSON 做 clip**：先构造 `reported` 对象逐项缩减（staleFacts/counterexamples/hypotheses/todos/reportedFacts/constraints/handoff 数组），再 `JSON.stringify`；整条 prompt ≤1500。新增状态 max 字段测试必须 `JSON.parse` payload。
- **handoff 白名单**：`mergeSemantic` 与 `renderWorkState` 都要保留 `summary/findings/files/locations/invariants/checks/risks`（对应 references/handoff.md 示例）；只丢未知字段，字段值 bounded。
- **parseEvents 尾部半行**：只容忍末尾无换行的未完成片段（实时日志追加）；完整坏行（有换行）必须 throw。改此规则同步 test/team-usage。
- **测试脚本**：package.json 必须是 `node --test --test-isolation=none` 与 README 一致（沙箱/CI 都可用；默认隔离会 spawn 子进程，在本地沙箱 EPERM）。.github/workflows/test.yml 用 Node 24（Node 22 只有 experimental-test-isolation）。
- **文档同步**：分支 diff + 修复后必须在 CHANGELOG/VERIFICATION/MAINTENANCE/README 记 v7.41；不要出现 README 命令与 package.json 不一致。
- **验证**：npm test 196（195 pass / 1 skipped symlink env）、check:upstream OK 0 WARN、git diff --check 0。未提交未推送；需自行提交分支/PR。

## 2026-12-23 v7.42：残差式 work-state 修正（阈值分桶）

- **计数器分桶**：`residualBucket(count, base)` 取 ≤count 的最大 base·2^k（低于 base 为 0）。`renderWorkState` 的 stagnation 行用 base=STAGNATION_THRESHOLD，duplicateReads 行用 base=1；文案写“≥N”，不再写精确计数。同一桶内文本必须逐字节一致（有测试）；不要退回每步 +1 的数字——DSH 任一 context 文本变化都会整段重发 runtime-context 快照。
- **改阈值**：STAGNATION_THRESHOLD 仍为 4，分桶底数随它走；改阈值时同步 work-state.test 的 v7.42 用例与 coding-eval。
- **验证**：npm test 199（198 pass / 1 skip）、check:upstream OK 0 WARN、diff-check 0；重放 session-e07d792e 快照变化 30→15 次、重发字符 56,648→30,447。

## 2026-12-23 v7.43：内置 grill-me（仅用户的任务卡式拷问）

- **仅用户技能**：`skills/grill-me/SKILL.md` 必须保留 `disable-model-invocation: true`（DSH 语义：modelInvocable=false、userInvocable=true）；不要改 false，否则它会进入模型 skill 目录并被自动调用。
- **任务卡格式**：每轮先在回复正文输出 `Task card v<N> — awaiting your answers` 任务卡（Goals/Constraints/Acceptance/Context/Open questions；G1/C1/A1/K1/Q1 编号；[user]/[inferred] 标注），再调用一次 `ask_user_question`（一次一轮、推荐项第一并带 "(Recommended)"、等回答后再下一轮）。frontier 清空后发最终任务卡并等用户确认，确认前不行动。
- **工具边界**：Coding 预设允许 ask_user_question，但没有 Deep PTC 的 task / ui_card；不要写调用 task/ui_card 的指令。若将来 Coding 放开这些工具，可再升级任务卡为原生卡。
- **验证**：npm test 201（200 pass / 1 skip）、check:upstream OK 0 WARN、diff-check 0；需重启 DSH 后人工点选 grill-me 验证卡片。

## 2026-12-23 v7.44：预算门 context 文案冻结在阈值

- **context 文案不能带实时计数**：`reviewBudgetGate` reasons 带 `lead steps 26 >= 25`、`team tokens 2156612 >= 2000000` 等实时数字；context 里用 `budgetLimitLabels(gate, limits)` 映射成 `lead steps limit 25 reached` / `team tokens limit 2000000 reached`。`coding:single-review-budget` / `coding:implement-budget` 不要再用 `gate.reasons.join()` 直接拼。
- **不要倒计时**：wrap-up 文案不能再写 `(N left)`；只用固定的 `${allowance} wrap-up steps`。allowance 用尽切换 STOP 文案（仍用阈值标签）。
- **guard 不受影响**：guard 的 tool-error 文案保留实时数字（不进 runtime-context 快照），相关测试断言保持。
- **验证**：npm test 203（202 pass / 1 skip）、check:upstream OK、diff --check 0；重放 a5a9f675 30→27 次变化、省 5,393 字符。

## 2026-12-23 v7.45：审查质量缺口（C_SOURCES 覆盖 / work-state 强制 / 20 步提前提醒）

- **triage section F**：`buildCoverage` 从 roots 向上找 `Makefile`/`makefile`/`GNUmakefile`（最多 4 层），解析 `C_SOURCES`（含 `\` 续行）按 basename 比对 scanned `.c`；`notBuilt` 非空要在报告里处置：请求范围内非 legacy → P2 候选，legacy → note；找不到 Makefile → 明说 skipped。改解析要同步 triage.test。
- **work-state 强制**：code-review SKILL 要求加载后必须发 ```work-state``` 块，最终报告前更新；`codingWorkState.updates` 为 0 即不完整。改文案同步 review-skill.test 与 coding-eval。
- **20 步 warning**：`SINGLE_REVIEW_WARN_STEPS=20`（`focus.js`）；`coding:single-review-budget` 在 20–24 步返回固定文案（不含实时数字），25 步仍走 reached。改阈值同步 focus.test。
- **SKILL core 长度上限**：26k→27k（v7.45 因 work-state 强制与 F 说明增加约 650 字符，26644 ≤ 27000）。
- **验证**：npm test 208（207 pass / 1 skip）、check:upstream OK、diff-check 0；motor_control triage notBuilt = main_v1.c/syscalls.c/sysmem.c。

## 2026-12-23 v7.46：prune 死锁（没有 checklist 时允许重载一次）

- `focus.js` PRUNE_RELOAD_NOTICE：两分支文案（已写 checklist → 不重载；没写 → 重载一次并立刻写 checklist）。改文案同步 focus.test 与 review-skill.test。
- `work-state.js` pruned 行同上；改后同步 work-state.test 的 /do NOT reload/ 与 /if not, reload the code-review skill ONCE/ 断言。
- SKILL loading discipline：加载后先写 checklist（在大量读文件之前）；已写则不重载，没写则重载一次。SKILL 26836 ≤ 27000。
- 根因：step1 把整段 skill 正文 inspect 出来 42k 字符，下一步前被 prune，模型从未看到 triage/门禁要求。

## 2026-12-23 v7.47：缓存导向的 reasoning 输出纪律 + 不整段 inspect

- persona（presets/coding-static.json）：Reasoning terse 句加 “Never draft the final report inside reasoning … reasoning is re-billed as uncached input next step.”；persona 上限 4500→4700（测试 focus.test 同步）。
- code-review/SKILL.md：**Reasoning/output hygiene (v7.47)**；run_code 不 `inspect()` 整段 skill 正文/整份文件/长 glob，只打印需要的片段；SKILL 上限 27000→28000。
- 改 `presets/coding-static.json` 后必须同步 `compatibility.json` 的 `snapshots.staticCoding.sha256`（test/upstream-contract.test.mjs 校验），否则上游契约测试失败。

## 2026-12-23 v7.48：结果卡（Result card）式结论排版

- `references/report.md` 顶部新增强制的 **Result card (v7.48)**：标题后、第 1 节前，≤10 行，固定标签 判定 / 范围 / 门禁 / 未验证；有缺陷可加一行 主要发现。数字必须与 ledger / check-ledger / verify-quotes 输出一致。原七节保留不变。
- 改这个模板时同步 `test/review-skill.test.mjs` 的 v7.48 断言；Coding 预设没有 ui_card，不要写调用 ui_card 的指示。

## 2026-12-23 v7.49：P1/P2/P3 修复

- `focus.js`：`OUTPUT_BLOAT_TOKENS=8192` → `coding:output-bloat-notice`（review 模式，上一 step outputTokens≥阈值时）。state 的 `lastOutputTokens` 在 assistant/message 更新、turn/start 归零。改阈值同步 focus.test 的 v7.49 用例；文案写死（不要写随 step 变化的数字——会破坏 context 快照缓存）。
- `SINGLE_REVIEW_TOKEN_WARN_RATIO=0.75` → token 预警文案（固定 ≥75% 字样）；与 v7.45 的 20 步 warning 并存。
- SKILL 长度断言 28,000：v7.49 SKILL 27839；再加文字前先看余量。
- `triage.mjs --makefile <path>`：`analyze(roots, { makefile })` 传到 buildCoverage。

## 2026-12-23 v7.50：single 路由 team-usage 可发现 + implement 预算 uncached 计数

- `findRecentSession` 不再要求 `"subagent/catalog"`（v7.27 的那个条件把 single 路由排除在外）；最近的同 workspace session 都能被选中。改这条要同步 team-usage.test 的 v7.50 用例。
- `focus.js` 新增 `turnUncachedTokens`（input+output+cacheWrite，不含 cacheRead）；**implement 预算**（1.5M）guard/context 用它，review 预算（2M）仍用 `turnTokens`。implement 在 75%（1,125,000）发固定 `Implement budget warning (v7.50)`。

## 2026-12-23 v7.51：work-state 缺失机械提醒 + apply_patch 单行 hunk 规则

- `focus.js` 新 state `skillStep` / `workStateSeen` / `patchMismatchNotice`：`turn/start` 重置；`skillStep = state.steps` 只在 coding skill 事件设置；`assistant/message` 用 `parseWorkStateMarker`（text 或 reasoning）置 `workStateSeen`。
- 提醒文案固定：`coding:work-state-missing`（order 132）在 `steps - skillStep >= 2` 且未见到有效 block 时；`coding:patch-hunk-mismatch`（order 133）只在 `FS_PATCH_MISMATCH` 后一个请求出现，`assistant/message` 清除。改文案要同步 focus.test 的 v7.51 case（不含实时计数，避免每步快照重发）。
- SKILL: hunk 的 -/+ 行必须整个文件行（不是前缀）；单行文件用 `edit` 唯一子串或整行。v7.49 旧测试仍要求 exact-lines 子句。
- 固件：不要把 `startup.o` 加进 `build/link.rsp`；正式 `motor_control/Makefile` 的 OBJECTS 已包含 startup，审查 rebuild 脚本还显式传 `startup.o`。`build/` 只是审查工作副本的构建目录。

## 2026-12-23 v7.52：改代码链路六项加固

- work-state 跨 turn：区分 `turnSkillLoaded`（本轮是否加载 skill）与 `codingSessionActive`（本会话是否加载过 coding skill，不随 turn/start 清）。`coding:work-state-missing` 同时服务两种情况，文案固定、均不含实时计数。
- 快照 guard 在现有 budget guard 内最前（因此 `calls.guard.length` 仍为 2，`rawGuard` 测试口不变）：`isNonScratchSourceEdit` 只拦有具体路径的编辑与非构建中间产物的 shell 删除/覆写。改快照判定要同步 focus.test v7.52 用例。
- `agent/turn-stopping` 用 `agent.steer`（plain message object，`id` 用 `crypto.randomUUID()`，不新增 `@deepseek-ai/dsh-llm` 裸依赖）；每轮硬上限 `stopSteers < 2`。reason 异常时静默放行并 `warnOnce`。
- 统计 skill 加载次数只看 `tool/call` 与 `tool/ptc-dispatch` 且 `!data.isError`（被 guard 拒绝的 dispatch 也会落事件，绝不能计数）。`pruneReloadAllowance` 消费一次即清。
- build exit 只看构建命令或 label 含 build/make/npm 的 job，普通命令失败不置 `buildExitNonZero`；teamUsageStale 只看 team-usage 之后的非 team-usage 成功 dispatch，纯文字 Q&A 不触发。

## 2026-12-23 v7.53：v7.52 门误伤修复（事件源与语句解析契约）

- **铁律：编辑/diff/快照/build 判定绝不扫 `run_code` 的 `code` 或 `assistant/message` 工具参数。** 只认 `tool/ptc-dispatch` 非错误事件；native `tool/call` 是 guard 前写入的（BatchSettlement.start），必须经 `pendingNative` 缓冲到无错 `tool/result` 才算执行。team-usage / triage / check-ledger / verify-quotes 的调用闩锁仍允许扫 `run_code`（v7.38 契约）。
- shell 判定统一走 `shellCommandOf`（只读 pwsh/bash 的 command）与 `shellCommandStatements`（语句位置动词头）；不要用裸正则 `\bdel\b`/`\brm\b` 扫整段命令，否则 `'DEL '+$rel`、路径过滤里的 `build` 都会误伤。
- `buildCmdSeq` 必须在下一次 `tool/result` 消费后清零；`job/settled` 用 `isBuildCommandText(label)`。
- `agent/turn-stopping` steer 前检查 `wrapAtStep` 与预算 gate（预算已 STOP 时让预算门收口）；source 用 `{ kind: 'coding-focus', form: 'notice', summary }`，不要用 `'user'`（会触发 `dsh-session-title` 的 `sessionTitleUserMessageOf`）。
- work-state 解析器继续兼容 `confirmedFacts` 和字符串 todos（模型实测高频输出），同时提醒文案直接给 `"facts"`/`"todos"` 字段名。

## 2026-12-23 v7.54：账本归属绑定、参考模板读取与 prune 封顶

- `focus.js` 的 `writtenLedgers` 记录本会话写入/triage --ledger 的账本路径（跨 turn 保留）；gate pass 绑定 `ledgerOkPath`（check-ledger 与 verify-quotes 必须同一路径）。`.review-scratch/ledger.json` 作为旧测试兼容的默认规范路径，但前提是本轮已执行过 `triage.mjs`（`gateTriage`）。改规则须同步 v7.38 与 v7.54 两组测试。
- `scriptPositionalArg` 用正则取 node 脚本后第一个非 flag 参数，`--help` 返回 null。
- `--expect-triage` 的数值口径是 `checkLedger().counts.triage`（A+B+C 非 header 行数，即输出里的 `triage M`），不是 `ledger.triage.length`。改口径要同步 ledger.md 说明与测试。
- wrap-up 参考读取上限 `refReadsAfterGate < 4`（order/位置在 wrap-up 硬上限 `state.steps > wrapAtStep + allowance` 检查之后），硬收尾耗尽时不可绕过。
- prune 重载：`pruneReloadUsed` 全会话只消费一次，且 guard 另有 `prevCount < 2` 双保险。SKILL.md 全文件长度硬限 28,000（coreText = 整个文件），长规则写进 references/*.md，SKILL 只放指针。

## 2026-12-23 v7.55：同消息工具调用纪律 + 未完成审查兜底

- 两条 progress 文案与两条 work-state-missing 文案都含 `SAME assistant message that also calls the tools`；改文案时保留旧测试依赖的关键词（`started this turn with 5 tool steps and no visible text`、`last 5 tool steps had no visible assistant text`、`Honor an explicit request for silence`、`No fenced work-state JSON block has been emitted`、`Work-state was not updated in this turn`）。
- `agent/turn-stopping` 现在有两个门：改后 fix-verify/team-usage 门（v7.52）与未完成审查门（v7.55，条件：reviewActive && !reportSeen && openTodos>0），共享 `state.stopSteers < 2`（每轮总上限 2）与 `coding-focus`/notice source；预算 wrap-up/STOP 时两者都不 steer。
- `reportSeen` 由 `REPORT_MARKERS`（结果卡/报告标题）在助手可见文本里匹配；`openTodos` 从助手文本里的 ```work-state``` JSON 块解析 `todos[].done !== true` 计数。

## 发布与插件市场（2026-12-23 v0.2.0 记录）

- **市场不实时查 GitHub**：插件市场面板的仓库信息全部来自目录侧（`awesome-dsh-plugin`）的**每日探测**，结果发布为 `dsh-plugin-updates` 包；市场自己从不请求 GitHub（见 `dshmarket/lib/changelog.js`）。所以刚推的提交要等下一次探测才会出现在面板。
- **版本号来源**：目录探测读仓库 `HEAD/package.json` 的 `version`，所以要更新市场显示的版本，改 `package.json` 并推送即可（`0.1.0` → `0.2.0`）。
- **面板「更新过」的日期**：显示的是 GitHub 的 `updated_at`（只在仓库元数据变化时更新，**代码推送不动它**）；有 GitHub Release 的条目则额外显示 `release.tag` 与 `publishedAt`。要日期准确就发 Release。
- **发布物料**：`docs/RELEASE_NOTES_v0.2.0.md`（Release 正文）与 `docs/CATALOG_ENTRY_proposed.yml`（目录条目建议文案，改完提 PR 到 `awesome-dsh-plugin/awesome-dsh-plugin` 的 `data/plugins/monikajijibka__dsh-coding-token.yml`）。

## 用 GitHub Release 分发（不走 npm，2026-12-23 v0.2.0 起）

npm 官方已禁止 API 建号（`PUT /-/user/org.couchdb.user` 返回 403 “Account creation via legacy auth is unavailable”），网页注册页也可能被 Cloudflare 风控拦（本机实测 403）。所以本包走 **GitHub Release tarball** 分发：

1. `npm pack --cache <临时目录>` 产出 `dsh-coding-token-0.2.0.tgz`（本机默认 npm-cache 目录 EPERM，必须指定 `--cache`）。
2. 建 Release `v0.2.0` 并把 tgz 作为资产上传（tarball 名固定为 `dsh-coding-token-<version>.tgz`）。
3. 安装：`dsh plugin --profile <profile> add https://github.com/monikajijibka/dsh-coding-token/releases/latest/download/dsh-coding-token-0.2.0.tgz`
4. 插件市场目录条目加 `tarball:` 字段指向 **同一仓库** 的 `releases/latest/download/<file>.tgz`（市场会校验 tarball 的 owner/repo 必须等于条目的 url，且只有 `latest/download` 形状能被自动更新识别）。

取 GitHub API token：本机 Git Credential Manager 可用，`git-credential-manager.exe get`（输入 `protocol=https\nhost=github.com\n`）会直接返回 password；不要用 `-c credential.helper=` 覆盖默认 helper，否则拿到的是空。注意 GitHub 账号名是 `monikajijibka`（三个 j 位置容易拼错，API 会返回 404 Not Found）。

## 2026-12-27 DSH 0.4.0-rc.1 升级复核

- **失败现象**：`list_bundles` 中 `@local/dsh-coding-token` 报 `incompatible-version`：`engines.dsh: ^0.3.0-rc.2` 不接受运行时 `0.4.0-rc.1`，`rows: []` 整包被跳过。
- **版本声明**：`engines.dsh` 改为 `^0.4.0-rc.1`；`peerDependencies` 的 `dsh-web-app` / `dsh-tool-registry-ptc` 改为 `>=0.4.0-rc.1`。
- **快照刷新**：从安装包 `app.asar` 内 `@deepseek-ai/dsh-web-app/presets/ptc.patch.yml` 与 `@deepseek-ai/dsh-base/cordis.patch.yml` 重新取字节；重扫 `@deepseek-ai/*` 的 `lib/index.js` / `src/**/*.ts` 工具与 section/context 名（补充常量/工厂注册的 `todo_write`、`exit_plan_mode`、`list_host`、`change_host`、`cua_run_code`；排除 `mcp:${server}`、`tool:${toolName}:depth` 动态模板）；`observedVisibleTools` 保留 0.3.0-rc.4 历史证据并在 provenance 注明。
- **预设变化**：官方 ptc 新增 `progress-updates`（纯 prompt 段落 `behavior:progress-updates`）；`delegation` 分组与 workflow 行移除、subagent 行上移顶层；`presets/coding-static.json` 用新版官方声明重新派生（`upstreamRows=31`、`derivedRows=24`、`excluded=7`）。`preset-derive.js` 的排除表保留旧 workflow id/module 以兼容旧版上游。
- **升级指南核对**（v0.3.0-rc.4 → v0.4.0-alpha.3）：`agent/request-finish`、`agentCarrier`、`agentLoop.create`、`timer`、`llm/types`、`subagent` 等变化本插件未使用；唯一需迁移的调用面是客户端 `ctx.inject(['remote', 'remote.commands'])` → `['remote', 'remote:commands']`。
- **生效条件**：`plugin_manager set_bundle` 返回 `restart-required / unmanaged-plugin`，运行中的 DSH 需重启后才会加载新版本插件；重启前 `list_bundles` 已不再报版本错误且出现 `coding-token` 行。
- **验证**：`npm run check:upstream` OK（verifiedUpstream 0.4.0-rc.1；static modules 20/114；official tools 72；allow 29；hidden 1；expected visible (win) 25；official sections 19；hidden 7）；`npm test` 252 项 251 过 0 失败 1 跳过。
- **发布**：`0.3.1`（`v0.3.1` tag + GitHub Release，资产 `dsh-coding-token-0.3.1.tgz`）；发布说明见 `docs/RELEASE_NOTES_v0.3.1.md`。本次发布同时把此前未推送的 `0.3.0` loop-check 提交并入 `main`。
