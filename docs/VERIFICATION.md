# dsh-coding-token — 验证记录

## MVP（2026-12-16 早先）

- 单元测试：`node --test --test-isolation=none test/` 通过（当时 23/23；加入 focus 测试后 28/28）。
- 隔离虚拟 DSH 实测：coding 预设可选且激活；真实会话中 `codingTokens` 投影得到 usageCalls=1、inputTokens=14256、outputTokens=5、totalTokens=14261；失败会话统计到 toolErrors=1；`/tokens` 经 commands/execute 返回成功并含 by tool 行；UI 截图确认会话面板有 Token 用量区块。
- 真实 profile 安装：plugin_manager install_bundle 返回 applied；rows `include:coding-token`、`include:preset-coding` active；预设菜单出现 Coding。
- 未验证/限制：子 agent token 未计入；缓存命中率依赖适配器上报 cache 桶；CDP 自动点击未验证。

## Coding 预设 token 优化（v2）

- 依据 875ace6b：systemTokens 44,731（tools:sdk 140,955 字符≈35.2k；其中 65 个宿主工具 93,177 字符）、助手消息 160.6k 占 surface 59%、单步输出峰值 23,226 token。
- 代码：focus.js（tools.restrict deny 65 + 空 section 覆盖 7 个 + system-prompt/assemble 过滤 cua）、persona 重写（约 1.6k 字符，输出预算）、cordis.patch.yml 加 coding-focus 行。
- 隔离虚拟 DSH（干净 web profile + 探针插件）：coding session systemTokens 7,381、tools:sdk 24,626 字符；stm32_flash（deny 名单内）从 coding SDK 消失、未在名单的 focus_noise_probe 仍在；standard 会话仍看到 stm32_flash 且 cua/timeline section 仍在 → scope 隔离成立。
- 真实 desktop profile（重启前热重载后）：新 coding 冒烟会话 42868ab6：1 步、usageCalls 1、input 13,215、输出 3；systemTokens 12,437（原 44,731，−72%）、tools:sdk 28,307 字符、宿主工具消失；cua 段 16,542 字符当时仍在（per-agent 注入）。
- 重启：首次重启后 Coding 消失，原因是清理 .virtual-dsh 时 fs.rmSync 顺着 node_modules junction 误删了 workspace/coding-token 内容；从对话历史归档重放写入代码恢复源码并重新安装。
- 重启后实测（新冒烟会话 20472758，Coding）：systemTokens **8,199**（较原 44,731 −82%）、tools:sdk 28,307 字符、sections 15 段、cua 段消失、stm32/cg/timeline 工具消失，模型回复 OK；codingTokens inputTokens=9,730, outputTokens=3。`cua_run_code` 为 per-agent 工具仍在 SDK（restrict 只过滤继承工具）。
- 途中修正：重启后曾报 `cannot get property "commands" without inject`，按历史修复改为 `ctx.get('commands')`；测试 28/28。

## v3（按两会话对比结论再优化）

- 依据：80d48804（deep-ptc，22 响应/2.93M total，12m33s）vs 64df67b3（coding，73 响应/5.76M total，22m07s）：Coding 单响应 total −40.8%、缓存命中 96.45% vs 94.86%、systemTokens 9,763 vs 63,925；但响应数 3.32×、总 token 1.97×。高输出步骤几乎全是 reasoning（B turn2 工具中间步 4k–9.5k 输出、正文 0 字），1–2k 预算仅软约束（B 30/73 步 >2k、最大 12,601；A 9/22 步 >2k）。B 还派了 driver-review 子 agent 但失败被停、token 不可考；B 有 3 次工具错误、1 次 prune。
- 改动：focus.js 新增 `agent/request` 钩子（`DEFAULT_MAX_OUTPUT_TOKENS=16384`，config.maxOutputTokens 可覆盖；低于上限保留原值；不改 provider/model/reasoningEffort）；cordis.patch.yml 新 persona（Output budget 硬上限说明、Scope gate、子 agent opt-in 与追踪纪律、工具错误处理、结构化评审）；coding-focus config `maxOutputTokens: 16384`；移除 tool-subagent-control 的 interrupt:false。
- 测试：node --test --test-isolation=none test/ → 30/30（新增 agent/request 上限、配置覆盖/非法值回退、persona 关键词与 config 断言）。
- 虚拟 DSH 验证（独立 DSH_HOME `.verify-dsh`，bundle 副本，zzz/claude-haiku-5-5）：presets 含 coding 且描述为新版；新会话 session-08392d96-eabd-42dc-8eeb-09e84331371e：persona 3089 字符含 Scope gate/16,384；SDK 24,926 字符，出现 `interrupt_agent`，无 stm32_/cua section；**request/header config.maxTokens=16384**（原来 128000，证明 agent/request 钩子生效）；模型正常回 OK；systemTokens 7,722（干净环境，比 v2 的 7,381 +341 token，因 persona 变长）。
- 真实 desktop profile：源码已落盘、测试 30/30；plugin_manager set_plugin / set_bundle 均返回 restart-required(unmanaged-plugin)，所以运行中的 DSH 仍是 v2，**重启 DSH 后 v3 生效**。

## v4：按需派发子 agent

- persona 子 agent 段改为「按需派发」：可用 subagent / subagent_fork 做独立并行调查、大范围检索/审查、可拆分子任务，无需每次等用户指示；仍要求 tight brief、追踪到完成并核验关键结果、失败/停止要说明或就地补查、跑偏可用 interrupt_agent 停止。
- 同时更新 preset 描述（含「按需子 agent」）；focus.test 更新关键词断言（Delegate on demand / without waiting for the user to ask / subagent_fork / interrupt_agent，并断言不再含「Subagents are opt-in」）；persona 3,821 字符。
- 测试 30/30。
- 虚拟 DSH 实测（独立 home + bundle 副本，zzz/claude-haiku-5-5）：预设描述含「按需子 agent」；新会话 session-82708eb9-5008-44ba-b773-380d6285909e：persona 3380 字符，含 Delegate on demand / without waiting for the user to ask / Close the loop / interrupt_agent / subagent_fork，不再含旧「Subagents are opt-in」；SDK 24,926 字符含 subagent、subagent_fork、interrupt_agent，无 stm32_/cua 段；request header config.maxTokens=16384；模型正常回 OK；systemTokens 7,795（比 v3 的 7,722 +73）。
- 生效：真实运行中的 DSH 需重启后使用 v4（plugin_manager set_plugin 返回 changed:false/application:applied，未能确认在线切换；v3 同类改动也需重启）。

## v5：借鉴 pstack/skills

- 来源：poteto/plugins 的 pstack/skills（poteto-mode + 原则 + how/reflect/tdd/unslop/show-me-your-work 等 34 个技能）。
- 采纳：Guard the context window（大块内容/独立模块交子 agent、主线留摘要、核验产物非自述）、Prove it works、Laziness protocol、Fix root causes、Verifiable units、Never block 式自主（可逆工作不请示，只有不可逆/对外需确认；最小充分验证）、轻量进度更新（每 4–6 工具调用/阶段一句话，10 次无结果先报中期发现）、结构化评审保留。
- 调参：`DEFAULT_MAX_OUTPUT_TOKENS` 与 `coding-focus.config.maxOutputTokens` 16,384 → **32,768**（应对 875884a8 中两次 16,384 全 reasoning 截断；仍为默认 128,000 的 1/4）；persona 说明被截断后从断点继续。
- 未采纳：Cursor 专属的 `/` 路由、多模型 arena/interrogate/setup-pstack、`/why` MCP、`/automate-me`/`/reflect`、TSV 决策日志、全部 34 个技能目录（体积/平台不匹配）。
- focus.test 更新：pstack 关键词（Guard the context window / Prove it works / Laziness protocol / Fix root causes / Verifiable units / progress update / Autonomy）、32,768 配置与默认值；30/30 通过。
- 虚拟 DSH 实测（独立 home + bundle 副本，zzz/claude-haiku-5-5）：预设描述为 pstack 风格新版；新会话 session-cb0fa544-601b-4d22-b335-d02b3c0a24ed：persona 3,894 字符，Guard the context window / Prove it works / Laziness protocol / Fix root causes / Verifiable units / progress update / 4-6 tool calls / Autonomy / 32,768 output tokens / delegate to subagents (subagent / subagent_fork) in parallel without waiting for the user to ask / interrupt_agent 全部命中；SDK 24,926 字符含 subagent、subagent_fork、interrupt_agent，无 stm32_/cua 段；request header config={provider:zzz,model:claude-haiku-5-5,maxTokens:32768}；模型回 OK；systemTokens 7,923（v4 为 7,795，+128）。
- 真实 profile：源码已更新、测试 30/30；Preset 子插件热重载仍受 unmanaged-plugin 限制（需重启 DSH 后使用 v5）。

## v6：运行时进度提醒

- 依据：v5 的 persona 进度要求在 A（b45c5c0a，19 响应）和 D（6b85d7d4，39 响应，仅最终1条，静默14分钟）均未被执行；deep-ptc 的 C 有 13 条进度（deep-ptc-mode 的运行时 progress.mjs：session/event 计数 silent 工具步 + 动态 context 提醒）。
- 实现（focus.js）：按会话状态 { silent, spoke }；assistant/message 有非空 text → 清零并 spoke=true；仅 tool-call → silent++; silent 封顶 quietSteps；turn 边界重置；纯 reasoning 不计数。`systemPrompt.context` 名 `coding:progress-reminder`、order 123，在 silent ≥ quietSteps 时给模型提醒（两种措辞），否则空字符串。默认 quietSteps=5；config `progressEverySteps` 可调、`progressReminder:false` 可关。persona 与描述同步更新（运行时进度提醒）。
- 测试：34/34 通过（新增 4 个 progress 用例 + manifest 配置/关键词断言）。
- 虚拟 DSH 实测（独立 home + bundle 副本，副本中 progressEverySteps 暂调为 1 以便触发；真实源码仍为 5；模型 zzz/claude-haiku-5-5）：会话 session-e8416702-5bf8-43a2-acf1-88c21f81852a 在 t1s1 仅 reasoning + run_code 工具调用（无可见文本）后，于 21:58:11 自动注入一条新的 runtime-context 用户消息（1349 字符，末尾追加『You started this turn with 1 tool steps and no visible text. Before your next tool call, tell the user in one sentence what you are doing and why, in the user's language. Honor an explicit request for silence.』），全日志 reminder 注入次数 = 1；随后模型继续第 2 步工具调用且遵守了测试消息里的保持静默要求（未被打断）。该会话读取文件用的 run_code 因虚拟环境已知的 windows-acl grantWrite 沙箱错误（Win32 5）失败，故本轮未完成文件读取（环境问题，不是提醒导致）。
- 同一虚拟 DSH 中另一无工具 Coding 会话 session-8fb873d4-f9be-4e81-bd0b-6903bf03f8c4 正常完成：outcome=idle，回复 OK。

## v7：禁止以通过换正确（反暗伤护栏）

- 依据：用户担忧「agent 为了让代码运行而把 bug 隐藏、留下暗伤」。现有 persona 只有 Prove it works（验证要真实），缺「不得以通过换正确」的负面约束。
- 改动（纯文本，focus.js 未动、maxOutputTokens/progressEverySteps 不变）：persona 新增 ① No silent success 负面清单（吞异常/空 catch、删/放宽断言、跳测试、桩/no-op、静默降级、sleep/重试/超时掩盖）+ 保留 catch 的三要素申报（捕什么/为何不上抛/失败后行为）；② Prove it works 并入红→绿（旧代码失败、新代码通过的检查，两者都展示；新测试反向自检：改错实现必须变红）；③ Report facts 并入三行交代（改了/没改/已知风险与未验证）。
- 预算：其余段落无损精简，去缩进正文 4,014 → 3,997 字符（≤4,000）；全部既有断言短语保留。preset 描述加「红绿验证反暗伤」。
- 测试：node --test --test-isolation=none test/ → 34/34。focus 的 manifest/persona 用例新增 12 条护栏断言（四类禁令 + 掩盖症状 + 申报三要素 + 红绿两条 + 三行交代），长度断言改为对去缩进正文判 ≤4,000（原为含缩进 <4800）。
- 未验证/限制：本轮无运行时行为变化，未做虚拟 DSH 冒烟；护栏对真实 Coding 会话的实际约束效果（是否减少吞异常/假绿）需后续在真实会话观察。真实 profile 需重启 DSH 后使用 v7。

## 维护加固（T78 / T79 / T80，2026-12-17）

来源：会话 session-4a8cd7ce 的只读审查与复核任务书；详见 docs/MAINTENANCE.md 与 docs/AI-CODING-RISKS-REPORT.md。

- T78：修 4 处统计暗伤——run_code 内外层重复计数（拆 ptcCalls）、cacheReadTokens:null 误判 0%（改 typeof==='number'→n/a）、pendingCalls 中断累积（turn/end 清理）、client 注册失败静默（console.error+声明降级）。红→绿回归。
- T79：落盘整改综述（AI-CODING-RISKS-REPORT.md，原文提取）；新增 config-drift 守卫 + 真实会话事件 fixture 回放测试（test/fixtures/real-events.json，304 事件，来自 session-4a8cd7ce）。
- T80：拆 toolErrors/ptcErrors（外层失败 4 / 内层失败 21，不再混计 25）；config-drift 守卫升级三方比对（persona vs focus.js 默认 vs yml coding-focus.config）；client 降级明确为 console-only（用户 UI 仍静默，仅 DevTools 可见）；README/VERIFICATION/MAINTENANCE 口径同步。
- 测试：node --test --test-isolation=none test/ → 43/43。fixture 回放：toolCalls=53、ptcCalls=131、toolErrors=4、ptcErrors=21、pendingCalls={}；旧 checkpoint（无 ptcCalls/ptcErrors）仍过 assertState 且 viewOf 不抛。
- 未验证/限制：只有单测/回放证据，未真实会话验证显示效果与 v7 护栏效果；真实 profile 需重启 DSH 生效。更广 P0（受保护测试/CI、diff 门禁、独立 reviewer、安全扫描、沙箱）与按会话覆盖 config 的漂移、硬编码清单升级失效，仍未实现（见 MAINTENANCE.md）。

## v7.1：评审结论前逐条回读源码（2026-12-17）

- 依据：0d3248d8（Coding 预设）评审 STM32 固件时把 `motor_coast()` 误报为未复位 `dir_state`，而 `motor.c:108` 明确复位了它（文件 12-02 后未改）；Deep PTC 与 PTC 均未犯此错。
- 改动（纯文本）：persona Code review 条款加 「verify each cited definition/line against source before reporting」；其余处无损精简，去缩进正文 3,997 → 3,999 字符（≤4,000），既有断言短语全保留。focus.test 新增对应断言。
- 测试：node --test --test-isolation=none test/ → 43/43。
- 未验证/限制：纯文案改动，实际减少误报的效果需真实评审会话观察；真实 profile 需重启 DSH 后生效。

## v7.2：审阅协议（2026-12-17）

- 依据：同源三会话对比（ddbcfb69 Deep PTC / 0d3248d8 Coding / 80edaa8e PTC，同一截图、deepseek-v4.1-flash high）。turn 实际时长 14.1 / 22.9 / 26.6 min；总 token 5.82M / 2.01M / 6.33M；报告 9,861 / 3,881 / 6,975 字。Coding 21.5/22.9 min 为模型生成，7 个重步（各 156–215s、21k–30k output）占约 20 分钟且反复 re-derive；深度上缺逐文件结论与触发路径结构。
- 改动（纯文本）：persona Code review → 审阅协议：规划→批读→findings ledger→不重复推演→一次综合解析；逐文件一行结论；finding 含触发路径/后果/修法/static-vs-needs-runtime-test；查历史 review/fix 文档防重复上报；deliberation 从简。
- 预算：正文 3,999→4,431 字符，测试上限 4,000→4,500（理由：协议增 ~110 tokens/请求，预期省一个重步）；focus.test 新增 8 条协议断言。
- 测试：node --test --test-isolation=none test/ → 43/43。
- 未验证/限制：尚未重跑真实任务验证提速与提深效果；provider 每 token 生成速度与 reasoningEffort 不由预设控制，本轮未改动；真实 profile 需重启 DSH 后生效。

## V7.2 真实会话验证（2026-12-17，session-e4d44096）

- 重启后重跑同一 STM32 审查任务，v7.2 生效（system prompt 含 findings ledger）。实际任务时长 8.7 min（旧 Coding 22.9、Deep PTC 14.1）；输出 103,536（−40%）；总 token 2.50M（+25%，步数 27→37）；工具错误 0；14 条 P0/P1/P2 finding，旧 motor_coast 误报未再现。
- 7 重步各 156–215s→42–71s、单步输出 21k–30k→10k–18k；重步总时长 20.2→6.2 min。
- 抽查核实：#1 PWM 预装载、#2 非锁存 fault 静默拦单轮命令（新发现，main.c:967-979 属实）、#3 HardFault、#11 main_v1.c/目录差异、#12 双构建产物、#13 12 次 lroundf/tick、#14 iwdg_init 位置——均成立，未见误报。
- 保留：截图字节不同（72,776 vs 58,914）但 main.c/motor.c SHA-256 一致；重步速率 ~140→~226 token/s 含 provider 波动；总 token +25% 因步数增多。逐文件结论表仅部分做到。

## v7.3：逐文件结论表硬要求 + 强合批（2026-12-17）

- persona Code review：one-line verdict → End with a file-to-verdict table covering every requested file；large parallel batches → batch reads and checks into few large run_code calls。
- 正文 4,431→4,470（≤4,500）；focus.test 更新两条断言，其余保留；43/43。
- 未验证：v7.3 效果未重跑；需重启后对比逐文件表覆盖与步数/总 token。未改 focus.js/profile。

## v7.4 + code-review skill（2026-12-17）

- 依据：审查会话 seq984/993。v7.3 三条 P0 误报（UART_TX_RETRY_MS 注释、g_calibrated 未置位、mpu6050_bus_name 无实现）均被源码证伪，且正确代码在上下文、模型中途推对、终审写反；非 pruner 截断。时长差主要为 provider 吞吐波动。
- persona v7.4：删 never re-derive settled points；Code review 改准确率核心（逐字引用/无问题合法/禁编造/编译需真实输出/只编号确认项/终审 P0/P1 证伪）+ 指向 code-review skill。正文 4470→4430≤4500。
- 新增 skills/code-review/SKILL.md（四段工作流+ledger+深度清单+skeptic 证伪+证据硬规则）与 verify-quotes.mjs（checkFindings 纯函数+CLI，quote 逐字核对，fail 即 exit 1）。customSkillDirs resolve bundle package.json 已实测可解析，仅 Coding 加载。
- 测试：focus.test persona 断言改 v7.4 + 负向断言；新增 review-skill.test.mjs 5 项。48/48。CLI 自测：真 quote PASS、假 quote FAIL、exit=1。
- 未验证：skill 实际加载与并行/skeptic/quote 的真实准确率/速度效果需重启后重跑（建议同题 3 次 + ground-truth）。未改 focus.js/profile，未重启宿主。

## 子 agent 委派硬默认（2026-12-17）

现象：旧 Coding/v7.2/v7.3 甚至 Deep PTC 四个会话 subagent 调用均为 0——「按需派」没生效。核实：subagent/subagent_fork 工具可用（未被 focus.js deny、预设已配 spawn/fork），根因是 persona 委派措辞为许可式/条件式（For X, delegate…），模型默认自己串行。

改动：persona 委派改硬默认——Delegate by DEFAULT, not on request: >=3 files, a broad search, independent modules, or a full audit -> split into parallel subagents (subagent / subagent_fork) first; do not read it all yourself in the main thread。保留 tight brief/追踪到完成/核验产物/interrupt_agent。正文 4430→4483（≤4500）。focus.test 委派断言同步更新+新增硬默认/触发断言；48/48。

权衡与限制：并行子 agent 可能增总 token，换墙钟时间与深度（各子 agent 上下文小、更专注）。委派是模型决策，无机械强制手段，本次为 prompt 硬化；实际是否自动派需重启后真实会话验证（看 subagent 调用数）。未改 focus.js deny/subagent 配置/profile，未重启宿主。

## v7.5 提速（2026-12-17）

依据 session-28418611（v7.4 自动委派首跑）：主线约 76 tok/s、5 子 agent 输出合计 628k、主线等待时重复深读（cache 2.84M→5.40M）、单账号吞吐被 6 路摊薄（聚合约 575，仅单流 2.3 倍）。对 10 文件审查，串行 v7.2（8.7min）反而比并行快。结论：过度委派 + 开放式子 agent 输出 + 主线重复劳动 = 慢且贵。

- persona v7.5 委派：Delegate only when it pays——只在 >=12 文件或 >=6 模块的大且可并行任务才派；最多 2-3 个子 agent、每个输出封顶为 JSON findings（无长文）；较小任务主线自己做不派；不重读子 agent 范围、等待时只 merge/plan 不深读、批读、不反复轮询。正文 4483→4490（≤4500）。
- code-review skill：Stage1 先判规模（<=~10 文件主线做不派；大审查最多 2-3 子 agent、硬输出上限 JSON findings ≤~12 条无长文）；Stage2 主线不重读子 agent 文件/不等待时深读 HAL/反汇编，只合并+跨模块+验证 P0/P1、不轮询；保留 skeptic 证伪与 quote 校验仅对 P0/P1。
- 测试：focus.test 委派断言改 v7.5；review-skill.test 新增 6 条提速守卫断言（小任务不派/最多2-3/JSON封顶/无长文/不重复深读/不轮询）。node --test → 48/48。
- 未改 focus.js 行为/subagent 预设配置/profile；未重启宿主。
- 未验证：提速效果需重启后重跑同一任务对比（墙钟/输出 token/总 token/误报）。预期：10 文件审查回到主线串行（约 v7.2 量级），大任务才少量并行。

## v7.6 快且准（2026-12-17）

依据同一 STM32 审查任务的四版实测（fail/false 以我们逐条源码核实的为准）：

| 版本 | 墙钟 | 输出 tok | 总 tok | 真 bug 召回 | 误报 |
|---|---|---|---|---|---|
| 旧 Coding 0d3248d8 | 22.9min | 173k | 2.01M | TX绕过、PWM预装载、mpu6050声明、syscalls | 1（motor_coast） |
| v7.2 e4d44096 | **8.7min** | **103.5k** | 2.50M | PWM预装载、非锁存fault拦单轮、HardFault、mpu6050声明、syscalls | 0 |
| v7.3 25fc659a | 15.1min | 112k | 1.60M | PID抗饱和、运行中dir/encdir/cpr、NaN、syscalls 等 | **3 假 P0/P1**（UART_TX_RETRY_MS 注释、g_calibrated、bus_name） |
| v7.4 28418611 | 21.4min（+5 子agent） | 主线 85k + 子agent 556k+ | >15M（18min 时） | — | — |
| v7.5 cf5cb645 | 60.3min（含 33min provider 挂起：idle timeout 300s + 502；实际 ~27min） | 320k | 6.26M | 仅 P2 预装载 + P3；**漏 TX绕过/HardFault/非锁存fault** | 0 |

结论：v7.2 是当前最快且召回最好的点；v7.5 靠 79 次 pwsh + 全量核验做到零误报，却更慢且召回反而下降。精度靠证据规则保住，召回靠针对高发 bug 类型的检查清单，而不是靠更重的全流程核验。

改动：
- persona v7.6 Code review：明确 **fast default: one agent; no subagents <=~12 files**；**Verify only what you report; skip git history/toolchain**；保留 verbatim quote/无问题合法/禁编造/编译需真实输出/只编号确认项/终审 P0/P1 证伪/文件-结论表。总 4500（上限 4500）。
- code-review skill 重写为 **Default fast workflow (3 passes, no delegation)**：①1-2 步批量准备（读目标文件+快速看 review_fix 文档，不查 git 历史/备份/工具链）② **高命中清单**（Guards & bypasses / ISR vs main loop / Hardware register semantics / Failures & state machines / Numeric / Contracts），含「被守卫的写入 + 别处直接写 = bug」专项 ③ 廉价核验（ledger + verify-quotes 跑一次；只对 P0/P1 回读证伪，默认不派 skeptic）→ 报告。**Optional deep mode** 仅用户明确要 exhaustive 或 ≥~12 文件/≥6 模块才启用（≤2-3 子 agent、JSON 封顶、独立 skeptic）；证据硬规则全保留。
- 测试：focus.test 新增 fast default/verify-only 断言；review-skill.test 新增默认快审/高命中清单/深审可选断言；48/48。
- 未改 focus.js/profile，未重启宿主；不改 subagent 预设。
- 未验证：v7.6 效果需重启后重跑同一截图任务对比（目标：对齐 v7.2 量级 ~10-15min、输出≤~110k、关键真 bug 尽量召回、0 假 P0/P1）。provider 请求挂起（33min）不可控。

## V7.6 真实会话验证（session-a38cd77c，2026-12-17）

- turn 19:56:04→20:04:46 = **8.7 min**（与 v7.2 相同）；35 步；输出 108,074；未缓存输入 160,280；缓存读 3,424,128；总 3,692,482；0 错误 / 0 重试 / 0 子 agent（10 文件走快审默认正确）。
- 报告 6,266 字，含 11 行逐文件结论表；未发现假 P0/P1。
- 抓到的真问题：P1-1 PWM 预装载使换向消隐失效；P2-1 solo_open_duty 不清闭环 target_rpm/step 状态；P2-2 mpu6050.h 4 个未实现声明；syscalls/sysmem 未参与构建且有 NULL 回调陷阱；HardFault/Error_Handler 未先停电机；栈 0x800 偏小；PID 抗饱和可改进；motor_brake 死代码；注释漂移。
- 仍漏：遥测 TX 绕过（telemetry_task 直调 uart_write）与非锁存 fault 拦单轮命令——两点都是「守卫/门控被另一路径绕过」类，促成 v7.7。
- 代价：总 token 3.69M 比 v7.2 的 2.50M 高约 48%（cache 读 3.42M vs 2.30M；输出 108k vs 103.5k）；仍低于 v7.5 的 6.26M。skill 被重复加载 7 次（code-review/stm32-workflow），小浪费。

## 2026-12-17 v7.7：快审末尾加必做 Bypass pass（补守卫绕过类漏报）

- code-review skill：新增 **「### 3. Bypass pass (one step, mandatory)」**（原核验节改编号 4）——列出读到的每个守卫/门控（TX 退避、any-fault→stop-all 门控、fault latch、IMU freshness、pause/resume、lock/timeout）；对每个守卫保护的资源 R **grep 全部 caller/writer**（不止 guarded wrapper：直接低层写、ISR、telemetry/task、init、error callback、其它命令）；检查「全局门控由逐实例 flags 推导时，单实例命令只清自身标志、下一拍又被全局关掉却回显 OK」模式；命中成为带触发路径的候选 finding，无命中则在报告 checked-no-issue 写一行 `guard: <name> -> only guarded writer <path>`。
- persona：review 条款加「end with the guard-bypass pass」；删去 persona 里可省的 priority/strengths/unverified 短语（skill 报告节仍保留），总长 4500→4491。
- 测试：focus.test 新增 guard-bypass 断言；review-skill.test 新增 Bypass pass 步骤/全 writer 核对/单实例命令/guard 记录行断言；48/48。
- 未改 focus.js/profile，未重启宿主；**v7.7 效果未重跑验证**（目标：保持 8-9min、零假 P0/P1，并补回 TX 绕过与非锁存 fault 两条）。

## V7.7 真实会话验证（session-6c74eda1，2026-12-17）

> 注意：本轮条件与之前不同——`deepseek-account / deepseek-flash / reasoningEffort: low`（之前各轮为 `workbuddy / deepseek-v4.1-flash / high`）。因此提升不能单独归因于 v7.7 persona/skill；要验证 v7.7 需回到同一模型同 effort 重跑。

- turn 20:12:10→20:16:13 = **4.0 min**；26 步；输出 47,903；未缓存输入 110,822；缓存读 2,121,728；总 2,280,453；0 重试。
- 错误 6 次：一个 run_code 批量读 `motor_control/Core/Src/syscalls.c`/`sysmem.c` 不存在（该目录没有，实际在 build/Core）+ 2 个 stat aborted + 外层失败；重试后恢复，未影响报告。
- 报告 5,178 字 + 逐文件结论表；声明 9 条引用经 `verify-quotes.mjs` 校验 9/9 通过——工具日志确认脚本运行（`.scratch/review_ledger.json`）且输出 PASS 行，属实。
- 抓到：P1-1 PWM 预装载换向消隐无效；**P2-1 非锁存 fault 拦单轮命令（v7.6 漏，本轮补回）**；**P2-2 telemetry_task 绕过 TX 卡死退避（v7.6 漏，本轮补回）**；建议项 HardFault 未先关 PWM、IWDG 启动晚、死代码、weak `__io_putchar` 陷阱等。
- 漏：`mpu6050.h` 4 个未实现声明、`solo_open_duty` 不清旧 target/step（两条 v7.6 有）；PID 抗饱和被判「无确认问题」。无假 P0/P1。

## 多模型对照记录规范（后续会配多种模型）

不同 provider/模型的墙钟与 token 不可直接横向比较（同一 workbuddy 单流也会在 ~135–260 tok/s 间波动，并出现过 33 分钟请求挂起）。跨模型对照必须记全配置与表现，判定「模型适配如何」时看误报数、已知真 bug 召回、合规性（是否加载 skill、是否执行 Bypass pass/quote 校验），不只看字数或报告长度。

测试规范：
- 每轮记录：日期、session、provider/model、reasoningEffort、maxTokens、墙钟、步数、输出/总 token、工具错误/重试、报告字数、命中真 bug、误报 P0/P1。
- 验证 persona/skill 改动：固定模型+effort+同题重跑；一次只改一个变量。v7.7 与 v7.6 的模型/effort 不同，属混淆变量，不能算 v7.7 的单独收益。
- 换模型调优时先测新模型的指令遵循（是否加载 code-review skill、是否跑 Bypass pass 与 quote 校验）；不合规的模型可能需要更短更直接的 persona/skill 文案。

### 对照表（同一 STM32 审查任务；召回/误报以对源码核实为准）

| 版本 | session | provider / model / effort | 墙钟 | 步数 | 输出 tok | 总 tok | 错误/重试 | 命中真 bug | 误报 P0/P1 |
|---|---|---|---|---|---|---|---|---|---|
| 旧 Coding | 0d3248d8 | workbuddy / deepseek-v4.1-flash / high | 22.9min | 27 | 173,011 | 2.01M | 0/0 | TX绕过、PWM预装载、mpu6050×4、syscalls 等 | 1（motor_coast） |
| v7.2 | e4d44096 | workbuddy / deepseek-v4.1-flash / high | 8.7min | 37 | 103,536 | 2.50M | 0/0 | PWM预装载、非锁存fault、HardFault、mpu6050×4、syscalls 等 | 0 |
| v7.3 | 25fc659a | workbuddy / deepseek-v4.1-flash / high | 15.1min | 27 | 112,088 | 1.60M | 0/0 | PID、运行中dir/encdir/cpr、NaN、syscalls 等 | 3 假 P0/P1 |
| v7.4 | 28418611 | workbuddy / deepseek-v4.1-flash / high | 21.4min（5 子agent） | 58 | 主线 85k + 子agent 556k+ | >15M（18min 快照） | 0/0 | 未逐条评估 | — |
| v7.5 | cf5cb645 | workbuddy / deepseek-v4.1-flash / high | 60.3min（含 33min provider 挂起；实际 ~27min） | 56 | 320,138 | 6.26M | 0/0 | 仅 P2 预装载 + P3；漏 TX绕过、非锁存fault、HardFault | 0 |
| v7.6 | a38cd77c | workbuddy / deepseek-v4.1-flash / high | 8.7min | 35 | 108,074 | 3.69M | 0/0 | PWM预装载、solo_open_duty、mpu6050×4、syscalls、HardFault、栈、PID、死代码；漏 TX绕过、非锁存fault | 0 |
| **v7.7** | 6c74eda1 | **deepseek-account / deepseek-flash / low** | **4.0min** | 26 | **47,903** | 2.28M | 6/0（已恢复） | PWM预装载、**非锁存fault**、**TX绕过**、HardFault、IWDG、死代码、weak钩子；漏 mpu6050×4、solo_open_duty | 0 |

已知真 bug 基准（供后续多模型评测，2026-12-18 修订）：遥测 TX 绕过、PWM 预装载、非锁存 fault 拦单轮、HardFault/Error_Handler 未先停电机、`mpu6050.h` 4 个未实现声明、PID 抗饱和、运行中 dir/encdir/cpr、syscalls/sysmem 未链接、NaN 输入；已知陷阱（不是 bug）：`motor_coast` 已复位 dir_state、`UART_TX_RETRY_MS` 注释正常、`g_calibrated` 已置位、`mpu6050_bus_name` 已实现。**基准修订（2026-12-18，v7.15）**：`solo_open_duty` 不清旧 target/step 已移出必中基准，降级为“需先证明可达性的候选”——v7.14 推理逐条核对所有离开 open-loop 的路径（`sp`/`step`→`solo_speed`→`wheel_clear`、`spall` 逐个 `set_speed`、`vel`→`all_enable`→`wheel_reset`、`en 1`→`wheel_reset`）都会清/重写旧 target，未找到旧目标可生效的路径；不得再因模型不报此项而判漏报。

## 2026-12-17 v7.8（pstack）：triage.mjs 机械检查 + 跨模型 P0/P1 skeptic

pstack 来源（用户指明的网上资料）：<https://github.com/poteto/plugins/tree/main/pstack/skills>
- 当前 persona 的骨架直接来自它：principle-guard-the-context-window、principle-laziness-protocol、principle-prove-it-works、principle-fix-root-causes、principle-sequence-verifiable-units（「Guard the context window / Laziness protocol / Prove it works / Fix root causes / Verifiable units」）。委派阈值按我们实测偏离了它的「大块内容路由给 subagent」——单账号并行会摊薄吞吐。
- 本轮按 `principle-encode-lessons-in-structure`（把重复教训固化为脚本/运行时检查，而非更多文字）新增机械脚本；按 `interrogate`（多模型对抗评审，模型多样性暴露盲点）在可选深审里加入跨模型 skeptic。

### 新增 skills/code-review/triage.mjs（零依赖 Node ESM，C/C++）
`node <skill dir>/triage.mjs <dir-or-file>... [--limit N] [--json]` 输出三节确定性**提示**（非 findings，需核实）：
- A. header 声明但没有任何 .c/.h 定义的函数（契约缺口）；
- B. 被 ≥2 个不同函数写入的 `g_*` 全局变量（共享状态/门控候选，列每个写者与行号）；
- C. 被 ≥2 个不同函数调用的项目内函数（低层 writer/门控候选，列定义处与各调用方行号）。
导出 `analyze()` / `formatReport()` 供测试直接 import（子进程在测试沙箱被 EPERM，不再 spawn）。默认 limit 60，路径按公共根缩短，每项最多列 5 个写者/调用方。

**在真实工程只读试跑**（`motor_control/Core/Src` + `Core/Inc`，18 个文件，默认输出 11,213 字符）：
- A=4：`mpu6050_last_ack/id/addr/bus`（`Inc/mpu6050.h:31-34`）——v7.6 曾漏掉的契约缺口现在机械可见；
- B=29：如 `g_enabled` 7 个写者（all_stop / fault_stop_all / all_enable / set_open_duty / set_speed / control_tick / +1）、`g_imu_ok` 3、`g_uart_tx_stalled` 仅 1 写者未入 B；
- C=49：如 `uart_write` 2 个调用者 `uart_printf(Src/main.c:360)` 与 `telemetry_task(Src/main.c:1323)`——TX 绕过类的线索直接列出；`wheel_coast` 4 个调用者含 `solo_open_duty`。
局限（如实）：正则/花括号级 C 解析而非编译器前端；只跟踪 `g_*` 全局；多调用者只统计 .c 中定义的函数；会包含未参与构建的文件（本次 `Src` 下有 `main_v1.c`，使部分计数含它）；宏/函数指针可能误判。永远先核实再用。

### SKILL.md 接入
- Prep 第一步：先跑 `triage.mjs`，A/B/C 作为候选线索喂给高命中清单与 Bypass pass；非 C 项目或脚本跑不了时手动 grep 等价检查。
- Bypass pass：从 triage 的 B（多写者）与 C（多调用者）出发，确认脚本列出的写者/调用者，并补上脚本看不见的（file-local/static、宏、HAL 回调、未构建文件）。
- 可选深审（用户明确要 exhaustive 或 ≥~12 文件/≥6 模块）：skeptic 子代理若宿主支持 provider/model 参数，使用与作者**不同的模型**（interrogate）；跨模型一致=更高置信，仅对 P0/P1 做、不铺开到所有 finding。
- persona 未改（仍 4,491 ≤ 4,500）；fast default、证据硬规则、quote 校验全保留。

### 测试与状态
- 新增 `test/triage.test.mjs`（5 项：A/B/C 检出、行号、注释/字符串不误报、不误报单写者/同函数多写/已定义与 inline、确定性）；`review-skill.test` 新增 triage/interrogate 断言。
- `node --test --test-isolation=none test/` → **53/53**。
- 未改 focus.js/profile，未重启宿主；未做真实会话重跑（v7.8 为首个带机械前置提示的版本，是否有助速度/召回需重启后同题验证）。

## 2026-12-17 V7.8 实测（session-4778ef9d）+ v7.9：triage 逐条裁定、RMW 同寄存器证据、接受设计不算 bug

### V7.8 实测（workbuddy / deepseek-v4.1-flash / low）
- 9.2 min（20:36:06→20:45:19）；53 步；输出 99,587；未缓存输入 126,985；缓存读 4,538,368；总 4,764,940；4 内层 + 2 外层工具错误（读 motor_control 下不存在的 syscalls/sysmem、rg 不存在路径；已恢复），0 重试。
- `triage.mjs` 于 20:45:00 成功执行（18 文件，A=4 mpu6050_last_*、B=29、C=49，输出含 uart_write 的两个调用者 uart_printf / telemetry_task(Src/main.c:1323)）；A 组 4 条进入报告第 6 条建议。
- **问题 1（假 P1）**：报告主推 P1「软件 I2C 对 GPIOB CRL/CRH 的 RMW 与 TIM6 写 PB0 竞争」。核查源码：`mpu6050.c:62/75` 确实 RMW CRL/CRH，但 TIM6 ISR 里 `motor_set_duty()` 写 PB0 用的是 HAL_GPIO_WritePin → BSRR/BRR（`motor.c:87-95`），不碰 CRL/CRH；运行时改 CRL/CRH 的只有 mpu6050.c，软 I2C 只在主循环调用。BSRR 写不会改 CRL 模式位，写回旧 CRL 值也保留 PB0 位 → 竞态不成立。
- **问题 2（忽略 triage 线索）**：triage C 输出明明有 `uart_write` 的调用者 telemetry_task(Src/main.c:1323)，报告全文无 uart_write/telemetry_task，TX 绕过再次漏报（v7.7 曾抓到）。同时漏 HardFault、solo_open_duty 旧目标、IWDG 启动晚、栈 0x800。PWM 预装载降为建议 #12 且表述含糊；P2 #2 stale_now 回绕边界误判缺成立触发（无符号差值比较在 <2^32 区间内有效）；P2 #3 自述“不是 bug 而是明确接受的设计”；P2 #4（未锁存 fault 拦单轮）部分命中但被写成“若这是预期…”。
- 对比：v7.6 同模型 high 8.7min/35 步/108k 输出/3.69M、v7.7 deepseek-flash low 4.0min/47.9k/2.28M。v7.8 输出与 v7.6 相当但步数/缓存读更高，且新增假 P1、召回下降。

### v7.9 改动（SKILL.md 证据规则 + triage 提示）
- **Triage disposition (mandatory)**：triage.mjs 的每条 A/B/C 候选必须在 scratch ledger 里留一行裁定（finding / checked-no-issue + 理由），不得静默跳过——尤其 C 组里调用者包含 guard 或 wrapper 的低层 writer（如被守卫 wrapper 与 ISR/遥测/task 同时调用的函数）。报告给出 triage 覆盖摘要；接触 guard/gate 的 B/C 命中要么 finding 要么 checked-no-issue；完整明细可留在 ledger/附录，不要求贴 80 行。
- **RMW/寄存器竞态门槛**：列 finding（P0/P1 更甚）前必须点名抢占上下文并给出它写**同一寄存器/同一字段**的源码证据；不同寄存器（BSRR/BRR/ODR 与 CRL/CRH、CCR 与 CCMR）不算竞态；拿不出同寄存器写入证据不得列。
- **Design-accepted behaviour is not a defect**：注释/文档写明有意为之或已接受（如 "give up: operator runs imu/yawcal"）只放『accepted design / suggestions』，不得编号 P1/P2。
- 同步：triage.mjs 末尾提示加入「Give EVERY A/B/C entry a disposition…」「An RMW race needs another context writing the SAME register…」；Final report 要求写 triage coverage summary 与 accepted design 分离。
- 测试：review-skill.test 新增 v7.9 断言（Triage disposition / every A/B/C entry / SAME REGISTER / BSRR/BRR/ODR vs CRL/CRH / Design-accepted behaviour / triage footer）；`node --test` → **53/53**。
- 未改 persona（仍 4,491 ≤ 4,500）/focus.js/profile；未重启；**v7.9 效果待重启后同题重跑验证**（重点看：TX 绕过是否从 triage C 跟进、RMW 假 P1 是否消失）。

## 2026-12-17 V7.9 实测（session-f744c5d7）+ v7.10：便宜裁定、硬预算、反例、收紧 accepted design

### V7.9 实测（workbuddy / deepseek-v4.1-flash / low）
- 17.2 min（21:00:09→21:17:23）；**108 步**；输出 187,962；未缓存输入 191,701；缓存读 15,179,392；**总 15,559,055**（v7.8 的 3.3 倍）；3 内层 + 2 外层工具错误，0 重试；无子 agent。
- 成本来源：triage 于 21:01:51 成功运行，但模型为逐条裁定 29 B + 49 C + 4 A 做了 83 次 read（`main.c` 被读 **35 次**）、61 次 pwsh；13 个重输出步（3k–23k）；上下文从 11k token 涨到 **206k/步**。
- 规则执行：报告 6,541 字含「triage 覆盖摘要」（A 4→P3-4；B 29 逐项；C 重点核）；v7.8 的 I2C CRL 假 P1 消失（RMW 门槛有效）；P2-1 PWM 预装载、P3-1..5（IMU 状态显示不一致、mpu6050_last_* 4 条、死变量）在列；无假 P0/P1。
- 仍未解决：**TX 绕过再次漏报**——报告写「重点核了 uart_write/uart_printf（仅主循环调用）」「uart_printf …不会从 ISR 调用」，只查了 ISR，没查 telemetry_task 绕过 uart_printf 的退避守卫直调 uart_write；**accepted design 被滥用**——把 `MOTOR_FAULT_ALL_STOP=1` 归为实车拍板设计，豁免了「单轮命令回 OK 却不动」；HardFault 以 IWDG 兜底放过；solo_open_duty 旧目标、IWDG 启动晚、栈余量未列。

### v7.10 改动（SKILL.md 证据规则/预算/Bypass pass + triage 尾注）
- **硬预算**：默认目标 ~20-30 步/≤~100k 输出；新增 HARD BUDGET `<=~40 steps and <=~120k output tokens`，达到即停加检查，报告已覆盖与未覆盖项；**禁止为重复推导重读同一文件/区间**（已定论事实放 ledger，只在新问题需要新行时才重读）。
- **便宜裁定**：Triage disposition 改为 mandatory, CHEAP——每条 A/B/C 只从已有笔记写一行（finding / checked-no-issue + 理由），不得逐条重读源码；仅 writer 类 C 项（写硬件/状态/标志，如 *_write/set_*/clear_*/coast/task）且调用者含 guard/wrapper 或不同上下文时才深查。
- **反例**（Bypass pass）：守卫过的低层 writer 不能因『只在主循环被调用』就判安全——必须确认每个调用者都经由守卫 wrapper；例：telemetry_task 直接调 uart_write 会绕过只在 uart_printf 生效的 stall backoff；`'main-loop only' != 'guarded'`。
- **收紧 accepted design**：仅当注释/文档明确说明该具体行为有意为之才算；配置开关或策略选择（如 MOTOR_FAULT_ALL_STOP=1）不能豁免可观察缺陷（命令回 OK 却不动），仍列为 finding（通常 P2）；拿不准就带置信度列出。
- triage.mjs 尾注同步（disposition 便宜、writer 类才深查）。测试：review-skill.test 更新/新增 7 条断言；`node --test` → **53/53**。
- 未改 persona（4,491）/focus.js/profile，未重启；**v7.10 效果待重启后同题重跑**（重点看：步数/输出是否回到 ≤~40 步/≤~120k、TX 绕过是否命中、是否还滥用 accepted design）。

## 2026-12-17 V7.10 实测（session-add3a4e7）+ v7.11：triage 路径/兜底、预装载硬规则、预算不跳过必做项

### V7.10 实测（workbuddy / deepseek-v4.1-flash / low）
- 4.0 min（21:23:30→21:27:29）；37 步（≤~40 预算内）；输出 35,731（≤~120k）；未缓存输入 107,416；缓存读 2,452,480；总 2,595,627。read 38 次（main.c×7）、pwsh 14、skill 4 次加载；工具错误 1 内层 + 1 外层（下条）。
- **triage 未运行**：唯一相关调用是 `glob **/triage.mjs`，path=`D:\deepseek\resources\app.asar\dsh` → 失败（app.asar 不是目录）；之后未做任何 triage 或手工等价检查，报告无 triage 覆盖摘要。
- 报告 8,867 字。**把 PWM 预装载判为安全**：写「motor_set_duty 换向前先 CCR=0…CCR 写入在下个更新事件生效，换向顺序正确」，并把最坏情况说成「只有一拍 0 占空比、方向安全不会反接」——实际同一 PWM 周期内两次 CCR 写使 0 被覆盖、从不输出，旧 compare 持续到下一个 UEV，方向脚先翻转会让旧占空比加在新方向上（反向脉冲）。另把 `main.c` 写成 2,178 行（实际 2,378）；漏 `mpu6050.h` 4 个未实现声明、TX 绕过、非锁存 fault 拦单轮、HardFault 等。列出的 P2 多为低危/文档级（step ms 对齐且标题与正文矛盾、velto errno 自述功能安全、文档 PE7 过时）。无假 P0/P1。
- 结论：硬预算 + 便宜裁定治好了 v7.9 的成本爆炸（总 token 15.56M→2.60M），但出现把「省钱」滑成「少查」、triage 找不到就静默跳过、硬件时序判反的问题。

### v7.11 改动（SKILL.md）
- **triage 路径写死 + 兜底**：明确本 profile 命令 `node coding-token/skills/code-review/triage.mjs <src dirs...>`（工作区相对）；若不存在，在 workspace 内 glob `**/code-review/triage.mjs` 定位（不要在 app.asar 里找）；仍无法运行必须在报告里说明，并手工做 A/B/C 三项 grep 等价检查——不得静默跳过 triage。
- **预装载硬件时序硬规则**（Hardware register semantics）：OCxPE=1 时，同一 PWM 周期内先写 CCR=0 再写新 compare，缓冲的 0 被覆盖、从不输出；旧 compare 持续有效到下一个更新事件（UEV）；方向脚在 UEV 前翻转则旧占空比加在新方向上（反向脉冲）。因此 'CCR=0 -> flip IN1/IN2 -> new compare' 不是安全换向序列，不得列为 checked-safe，应按 finding 上报（通常 P2，注明需示波器测宽度）并写清这个时序。
- **预算不跳过必做项**：HARD BUDGET 只限制额外的探索性检查；达到预算时先砍可选验证，绝不能跳过 triage、高命中清单、triage 裁定、Bypass pass、quote 校验等必做项。
- 测试：review-skill.test 新增 7 条断言（triage 路径/兜底/手工 grep、Preload timing rule、old compare…UEV、must NOT be listed as checked-safe、budget NEVER skips mandatory items）；`node --test` → **53/53**。
- 未改 persona（4,491）/focus.js/profile，未重启；**v7.11 效果待重启后同题重跑**（重点看：triage 是否真的运行/失败是否明说、预装载是否不再被判安全、37 步/低 token 是否保持）。

## 2026-12-17 V7.11 实测（session-5ce2e286）+ v7.12：triage 裁定落盘、逐 guard 结论、quote 校验实跑、机械 source-class sweeps

### V7.11 实测（workbuddy / deepseek-v4.1-flash / low，maxTokens 32768）
- 7.05 min（21:46:37→21:53:40）；34 步（≤40）；输出 80,874（≤120k）；未缓存输入 133,807；缓存读 2,654,976；总 2,869,657；工具错误 0、重试 0；read 37（main.c×12）、pwsh 19、glob 6、skill 3 次加载（code-review、stm32-workflow、code-review）。
- 成本拆解：增量不是重复读文件——前 20 步（含 triage 与全部源文件读取）到 21:47:53 仅约 76 s；之后 step 21/29/30 三步长推理输出 17,538 + 35,076 + 16,492 = 69,106（占全部输出 85.4%），耗时约 4.9 / 7.05 min，内容是 HAL UART/PWM 预装载核对。对比 v7.10：3.98 min / 37 步 / 35,731 输出 / 2,595,627 总 token，同样 3 个长推理步 25,822（72%）。预算形式达标但耗时/输出约翻倍。
- triage 真的跑成：21:47:37 `node coding-token/skills/code-review/triage.mjs build/Core/Src build/Core/Inc`，19 文件，A=4 / B=29 / C=48；A 组 4 个 `mpu6050_last_*` 进入报告 S1。**但报告全文 0 次 triage**：无覆盖摘要、无 B/C 逐条裁定、未写 ledger；C 组已列 `uart_write` 的两个调用者 `uart_printf` 与 `telemetry_task`，却被忽略。`verify-quotes` 只被 `Get-ChildItem` 查找，未执行。
- 预装载：诊断说对了（OCxPE 下同周期写新 compare 覆盖缓冲的 0、旧 compare 到 UEV、旧占空比加新方向），但放在「复核后无问题」节、motor.c 表写「符合意图」，只称「需示波器确认的边界，未归入 P0/P1」，未按 skill 立 P2。
- 仍漏：TX 绕过（报告中 `uart_write`/`stalled`/`backoff`/`退避` 0 次，仅 S1 泛泛提共用阻塞 TX 通道）；非锁存 fault 拦单轮 / 单轮命令回 OK 不动（报告反称「故障锁存与 stop/en 清除路径均与注释一致」）；HardFault（文件表写 `stm32f1xx_it.c` 无问题，实际 `while(1){}` 未停 PWM）；`solo_open_duty` 旧 target/step。accepted design 未再被引用，但原因是根本没提该缺陷，不算修复。
- 报告质量：无假 P0/P1；但编号 P2 里 P2-2、P2-4、P2-5 自认安全/仅补注释，P2-3 重号且第一条 I2C 自认无问题（残留「上条复核后删除」草稿句），仅 P2-3 第二条 `g_fault_all_stopped` 只写不读属实；新提 P2-1「RX 环形缓冲 ISR 覆盖 tail 槽」经源码核对不成立（ISR 满判定 `next != g_rx_tail` 时丢字节、不覆盖 tail；head/tail 各单写者，ring[tail]/ts[tail] 成对）。报告 5,536 字，未再写错 main.c 行数。

### v7.12 改动（SKILL.md + triage.mjs + verify-quotes.mjs）
- **triage 落盘**：新增 `.review-scratch/ledger.json` 硬要求（shape：`{findings, triage, guards}`）；`triage` 数组共 1 + A + B + C 行，逐条 `group|name|disposition|reason`（`checked-no-issue` 或 `finding:<id>`），首行带 A/B/C 总数，必须写成文件（不能只在脑中或末步补）。triage 失败写 `TRIAGE ERROR` 并手工 grep 填充；`findings` 数组供 verify-quotes 使用，`guards` 收 guard 表行。
- **报告硬字段**：结论 → 编号 findings（只有确认缺陷；自证无问题不得保留编号或草稿句）→ triage coverage summary（A/B/C n/n + ledger 路径 + 涉及 guard/gate 的 B/C 条目）→ Guard-bypass table（每个 guard/gate 一行：`guard: <name> -> only guarded writer <path>` 或 `guard: <name> -> checked <writers/callers> -> finding <id>`，缺失即 pass 未完成）→ `verify-quotes: N/N pass` → accepted design/建议 → 文件-结论表。
- **quote 校验实跑**：明确命令 `node coding-token/skills/code-review/verify-quotes.mjs .review-scratch/ledger.json`，必须真正执行并贴实际输出与 `verify-quotes: N/N pass`；只定位脚本不算；FAIL 须修/删后重跑；脚本确实跑不了须明说并逐字符人工核对。
- **四类机械 source-class sweeps**（一次批量 grep/Select-String，预算不可跳过；符号名只是形状示例、不是项目白名单）：① 被守卫的低层 writer 的全部 raw 调用者（wrapper 走退避/锁，task/ISR/telemetry 直调 raw writer 即绕过）；② 致命 handler（HardFault/MemManage/BusFault/UsageFault/Error_Handler）须先停执行器，`while(1){}` + 看门狗不算豁免；③ 单通道/open-loop/solo 切换须清另一模式消费的全部状态（target/step/PID 积分）；④ 由逐实例 flag 派生的全局门控 vs 单实例命令（回 OK 却不动仍列 P2；配置开关不豁免）。
- **triage.mjs 机械辅助**：C 组行尾加 `| roles: ...`，把每个调用者标为 `wrapper-cand(N callers)`（自身被 ≥2 个函数调用）或 `direct(N callers)`；新增 **D. Guard-bypass clues** 节，列出「writer-like callee 同时有 wrapper-cand 与非 wrapper 调用者」的线索。真实工程试跑 D=10，其中包含 `uart_write [Src/main.c:325] - wrapper-cand: uart_printf(Src/main.c:360) | other callers: telemetry_task(Src/main.c:1323)`——与 v7.11 漏掉的 TX 绕过对应。启发式仅线索，需核实。
- **verify-quotes.mjs BOM 容错**：端到端实测发现 Windows PowerShell 5.1 `Set-Content -Encoding utf8` 写出的 ledger 带 UTF-8 BOM，`JSON.parse` 会报错退出 2；新增 `parseLedger()` 剥离 BOM 后再解析（其余行为不变）。
- 测试：`review-skill.test` 新增 22 条 v7.12 断言（ledger 路径/覆盖行数/coverage summary/guard 表/verify-quotes 实跑+命令+结果/FAIL 处理/四类 sweep/非白名单/报告硬 schema/自证无编号/草稿清理/triage D 线索与 footer）+ 1 个 BOM/附加字段解析测试；`triage.test` 新增 1 个夹具测试（caller 角色 + D 线索 + 格式化）。`node --test --test-isolation=none test/` → **55/55**。
- 未改 persona（4,491）/focus.js/profile，未重启；**v7.12 效果待真实重跑验证**（重点看：ledger 是否真的写出且行数=1+A+B+C、报告是否带 coverage summary 与 guard 表、verify-quotes 是否实跑、TX 绕过/非锁存 fault/HardFault/solo_open_duty 是否命中、耗时/输出是否回到 4 min / 36k 级或至少不高于 v7.11）。

## 2026-12-17 V7.12 实测（session-10e9fec8）+ v7.13：编号 finding 反证、A 组证据、稳定 id、--ledger 骨架

### V7.12 实测（workbuddy / deepseek-v4.1-flash / low，maxTokens 32768）
- 7.08 min（22:08:42→22:15:47，425 s）；41 步（略超 ≤~40）；输出 78,599；未缓存输入 122,083；缓存读 3,083,008；总 3,283,690；工具 isError 0、重试 0；工具 skill 2 / pwsh 23 / glob 1 / read 33 / write 2。对比 v7.11：墙钟 +2 s、步数 +7、输出 −2.8%、总 token +14.4%；相对 v7.10 仍约 1.8× 墙钟、2.2× 输出。输出大头仍是推理：step 26–29 四步共 49,849（63.4%）；前 25 步（读文件+triage）约 114 s；ledger 生成经历 PowerShell `>` 写 UTF-16、read 2000 行截断等重试后改用 node 脚本，多花约 7 步。
- **合规落地**：triage 以 `--json` 成功跑出 19 文件 A=4 / B=29 / C=48；磁盘 `.review-scratch/ledger.json` 真实存在（9,132 字节、无 BOM），`triage` 82 行 = 表头 `A=4 B=29 C=48` + 4 + 29 + 48，78 条 checked-no-issue + 3 条 finding 引用，`guards` 11 行，`findings` 6 条；`verify-quotes` 真执行：`summary: 6 pass, 0 fail, 6 total` exit 0，报告写 `verify-quotes: 6/6 pass`。
- **召回**：命中 TX 绕过（P2 第 1 条，并指出失败遥测不断重写 `g_uart_tx_stalled_ms` 使 500 ms 重探永不成立）、PWM 预装载（P2 第 2 条，旧占空比在新方向持续到 UEV/最多 50 µs，需示波器）、HardFault/MemManage/BusFault/UsageFault 裸循环（P2 第 3 条）、Error_Handler 不停电机且 IWDG 未启动（P2 第 4 条）、`MOTOR_FAULT_ALL_STOP=1` 下单轮 `duty/dutyall` 回 OK 却被下一拍全停（P2 第 5 条，并注 `sp/spall` 同理；accepted design 只用于文档明确的全零停止确认）。无假 P0/P1；`main.c` 2378 行等事实准确。
- **剩余问题**：① 新误报 P2 第 6 条（`uart_printf` 截断丢末字符）：`vsnprintf(buf,256)` 最多存 255 字符 + NUL，代码把 n 截到 255 后发送 `buf[0..254]` 正好是全部已存字符，并不丢第 255 个；长消息静默截断属实但 off-by-one 结论错，5/6 有效，verify-quotes 只验引文不验 claim。② A 组 `mpu6050_last_*` 4 条被 `checked-no-issue` 驳回，理由「diagnostic getter; host/SWD only」无源码依据（.c 无定义、全工程无调用）；v7.11 曾作 S1 列出。③ `solo_open_duty` 旧 target/step 仍漏；PID 抗饱和、运行中 dir/encdir/cpr、NaN、syscalls/sysmem 未链接等旧基准仍未标出。④ 报告正文只有「11 条 guard 过表、命中 1 条」摘要，未逐行贴 Guard-bypass 表（11 行只在 ledger）；triage/guards 引用 TX 绕过为 `finding:P2-2` 而报告写「即 P2-1」，finding id 未与报告对齐；`set_speed` 被标 checked-no-issue 但报告称 sp/spall 同理会中招。⑤ `.review-scratch/`（ledger、disp.json、build-ledger.mjs）与根目录 `.review-scratch-triage.json` 为本次遗留；`build/Core` git 干净，源文件未改。

### v7.13 改动（SKILL.md + triage.mjs）
- **编号 finding 必须反证**：§4 由「只回读 P0/P1」改为「**EVERY numbered finding** 回读一次并尝试 DISPROVE（定义/调用点/注释/API 契约）；P0/P1 强制，P2 同样过一遍廉价反证」。新增边界类断言硬要求：**Off-by-one / truncation / boundary claims need a concrete witness**——给出确切输入、跟踪存储值 vs 发出/生效值两条分支；写明 `vsnprintf(buf,N,...)` + 截到 N-1 再写 N-1 字节不会丢末字符的反例；给不出丢数据/错分支的输入不得立项。
- **verify-quotes 边界写明**：只证明引文在引用行附近逐字存在，**不证明 claim 为真**；PASS 不代表缺陷成立。
- **Triage A 规则**：header 声明但无定义的符号，`checked-no-issue` 仅在给出 grep 事实时成立（如「扫描的 Src/Inc 中无定义、无调用」），且应放 suggestions/契约清理；**禁止为无定义符号臆测用途**（如 diagnostic getter / host/SWD only）；无定义本身就是契约缺口。
- **稳定 finding id**：ledger 的每条 finding 带 `id`（P2-1…），triage disposition / guard 行 / 最终报告必须引用同一 id；明确「不得在 ledger 与报告之间重编号」。
- **Guard 表进正文**：必须在报告正文 `### Guard-bypass table` 标题下逐行打印来自 ledger `guards` 的原文；只写「N 条 guard 已查/全过」或只留在 ledger 不算完成。
- **triage.mjs `--ledger <out.json>`**：新增 `buildLedgerSkeleton(res)` / `writeLedgerSkeleton(res, outPath)`；CLI 直接写 UTF-8 无 BOM 的 ledger 骨架（`findings: []`、`guards: []`、`triage` = 1 表头 + 每条 A/B/C 一行 `group|name||`，自动建父目录），SKILL 写明这是最快建 ledger 方式，并警告 PowerShell `>` 写 JSON 会得到 UTF-16，应使用 `--ledger` / `Set-Content -Encoding utf8` / write 工具。真实工程实测：82 行（表头 A=4 B=29 C=48 + 81 条），2,036 字节、无 BOM、disposition 全空待填。
- 测试：review-skill.test 新增 19 条 v7.13 断言（--ledger 用法/UTF-16 提示/稳定 id/off-by-one witness/DISPROVE every finding/verify-quotes 只验引文/A 组 grep 事实/Guard 表进正文）；triage.test 新增 1 个 `--ledger` 骨架测试（行数=1+A+B+C、占位格式、UTF-8 无 BOM、自动建目录）；`node --test --test-isolation=none test/` → **56/56**。
- 未改 persona（4,491）/focus.js/profile，未重启；**v7.13 效果待真实重跑验证**（重点看：误报 P2 是否消失、A 组 mpu6050×4 是否恢复为契约建议、报告是否贴出 Guard 表、finding id 是否与 ledger 一致、是否用 `--ledger` 减少步骤）。

## 2026-12-18 V7.13 实测（session-0bddd07f）+ v7.14 + DSH 0.3.0-rc.4 调研

### V7.13 实测（workbuddy / deepseek-v4.1-flash / low，maxTokens 32768）
- 7.30 min（438 s，22:25:34→22:32:52）；43 步；输出 78,839；input 123,457；cacheRead 3,662,208；总 3,864,504；工具 isError 0；skill 3 / pwsh 26 / glob 1 / read 28；10 个 >3k 输出步共 69,724 输出（88.4%）。对比 v7.12：墙钟 +13 s、步数 +2、输出持平、总 token +17.7%（多步带来的 cacheRead）；较 v7.11 总 token +34.7%。
- 合规落地：triage 以 `--ledger` 生成 82 行骨架并成功运行（19 文件 A=4/B=29/C=48）；磁盘 ledger 11,052 字节、无 BOM，79 条 checked-no-issue + 2 条 finding 引用，findings 4 条带 id P2-1..P2-4，guards 12 行；verify-quotes 初稿 6/6 实跑、终稿 4/4 pass exit 0；报告正文打印 12 行 Guard-bypass table；finding id 在 ledger/triage/guards/报告一致。
- 正确性：命中 TX 绕过（P2-1）、HardFault/MemManage/BusFault/UsageFault 裸循环（P2-2）、PWM 预装载（P2-3，写明缓冲 0 被新 compare 覆盖从不输出、旧 compare 在新方向持续到 UEV ≤50 µs）、非锁存 fault 下单轮命令回 OK 却被下一拍全停（P2-4 核心成立）。`Error_Handler` 降为建议 #3（调用点全在 `motor_init` 开 PWM 之前，`USE_FULL_ASSERT` 关闭，可达性论证成立）；`mpu6050_last_*` 恢复为建议 #1（A 组带 grep 事实）；v7.12 的 `uart_printf` 截断误报已消失并被明确判安全；初稿的遥测 `snprintf` 溢出也被反证删除（6→4 条后重跑 verify），反证机制真实生效。无假 P0/P1。
- 仍存瑕疵：① P2-4 把 `dutyall/spall` 也列入触发（实际二者循环对四轮调 `set_open_duty`/`set_speed`，会清掉全部非闩锁 fault，不触发该 bug；仅单轮 `duty/sp/step` 成立）；② `solo_open_duty` 旧 target/step 仍漏；③ `set_speed` 在 triage 中仍标 checked-no-issue 而报告正文点名 `sp`，前后不一致；④ PID 抗饱和/NaN/运行中 dir/encdir/cpr 等旧基准仍未提；⑤ 上一轮遗留的 `.review-scratch-triage.json`、旧 `build-ledger.mjs`/`disp.json` 仍在 workspace，被本轮读取干扰。

### v7.14 改动（SKILL.md + triage.mjs + focus.js + tests + README 一处功能说明）
- **触发列表证据规则**（SKILL Evidence rules）：finding 的触发列表只能列实际追到坏状态的命令/调用者，不得按同类命名补兄弟命令；要逐个看 handler —— 循环处理所有实例（清掉全部逐实例 flag）的 helper 不共享单实例 bug。报告点名为触发点的函数不得在 triage/ledger 同一缺陷上同时标 `checked-no-issue`；给形状示例（all-channel command 不触发 single-channel gate），无项目白名单。
- **triage 新增 E. Mode-switch cleanup clues**：状态复位类 callee（tokens: coast/stop/clear/reset/disable/zero/off）被名字像单通道/模式切换 helper（tokens: solo/single/manual/mode/channel/open/openloop/override/direct）的调用者调用时给出线索；真实工程跑出 2 条：`wheel_coast <- solo_open_duty`、`wheel_clear <- solo_speed`，正好覆盖上轮漏报的 `solo_open_duty` 线索。SKILL 的 Mode-switch stale state sweep 要求把每条 E 当作 worklist 项，检查 helper 是否清掉其他模式消费的 target/step/积分器状态。
- **成本纪律**（SKILL Budget discipline）：第 1 步只加载 `code-review` 技能（不要把别的技能/大列表/大读取合批进首个调用，超大输出会被持久化/截断而丢文本）；prep（triage + ledger 骨架 + 2-3 批大并行读）目标 ≤~10 步；先收敛候选并跑 DISPROVE，再一次性分配最终 finding id，最终 ledger 只写一次、verify-quotes 只跑一次（仅当 ledger 真变了才重跑）；忽略并覆盖上一轮遗留的 `.review-scratch/ledger.json`/`.review-scratch-triage.json`，不得把旧 scratch/ledger 当提示读。
- **DSH 0.3.0-rc.4 适配**：`focus.js` 的 `DENY_TOOLS` 增加 rc.4 新可选工具 `plugin_market`、`session_send_message`（默认关闭，但开启实验包后会漏进 Coding 的 SDK）；`test/focus.test.mjs` 断言同步扩到这两个名字。
- 测试：`review-skill.test` 新增 15 条 v7.14 断言（单技能首步/prep ≤~10 步/旧 scratch 忽略/DISPROVE 后再定 id/触发列表规则/all-instance 反例/不得与 checked-no-issue 矛盾/E 线索与 footer）；`triage.test` 新增 1 个 E 线索夹具测试；`node --test --test-isolation=none test/` → **57/57**。
- README 同步 triage 的 E 说明；未改 persona（4,491）/profile/其它预设，未重启；**v7.14 效果待真实重跑验证**（重点看：误报是否保持为 0、P2-4 是否只列 duty/sp/step、E 线索是否让 `solo_open_duty` 命中、步数/耗时/总 token 是否下降、Guard 表与 id 是否继续一致）。

### DSH 0.3.0-rc.4 调研（当前安装版本）
- 版本：`D:/deepseek/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/package.json` = `0.3.0-rc.4`。官方 release 说明（github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.4）只列 1 项用户可见改动：执行 Bash 时可省略 `description`（PR #10729 backport）；社区资料显示 npm dist-tags 仍 latest=rc.3 / next=rc.4。与 coding-token 无破坏性变更，`engines.dsh ^0.3.0-rc.2` 仍覆盖。
- 已采纳：rc.4 新增可选工具 `session_send_message`（docs/user/session-control.zh.md，Web profile 的 session-control overlay）与 `plugin_market`（docs/user/guide/plugin-market.zh.md，打开实验性「自定义插件索引」+ Creator 模式时出现）；默认关闭，但开启后会进入 Coding 的继承工具面，已加入 `DENY_TOOLS` 并加测试。
- 可借鉴候选（未实施，留待需要时）：① 官方 `@deepseek-ai/dsh-token-meter`（docs/README）：`ctx.tokenMeter` 提供 `tokenUsage` / `contextPressure` / `contextBreakdown` 投影，字段 `uncachedInputTokens`/`outputTokens`/`cacheReadTokens`/`cacheWriteTokens`；按尝试计费（最终 assistant-message 替换同次流式样本，`llm/retry-started` 开启新计费尝试）。我们的 `codingTokens` 已覆盖 input/output/cacheRead/cacheWrite/reasoning，但可对齐该口径并增加上下文压力/占用展示。② rc.4 的插件索引格式（guide/plugin-market.zh.md）支持 LocalizedText title/description、SVG/PNG/JPEG/WebP 图标（≤32KiB 或 https URL）、git source 用 40 位 commit SHA + engines.dsh；参考生成器只收录 `private` 非 true 且声明 `dsh.bundle` 的 Git 仓库——我们的包现已满足（非 private、dsh.bundle、icon.svg），若要自建索引或进实验性「发现」可生成 index.json。③ `dsh-skill-filesystem` 支持 SKILL frontmatter 可选 `whenToUse`/`metadata`/`disable-model-invocation`/`user-invocable`，目前 code-review 只用 name/description，可按需补 `whenToUse`。④ `dsh-compaction-tool-result-pruner` 文档字段仍为 thresholdChars/headChars/tailChars，我们的 4096/2048/512 配置兼容，无需改。⑤ GitHub review webhook（guide/github-review.zh.md）的只读 PR 评审边界（禁改文件/分支/PR/GitHub 状态）可借鉴到未来自动审查；本次不接入 webhook。
- 调研依据：安装包内 docs/user 与各官方包 README、官方 release 页、npm registry；未改 DSH profile/其它预设/persona。

## 2026-12-18 V7.14 实测（session-be599eb6）+ v7.15

### V7.14 实测（workbuddy / deepseek-v4.1-flash / low，maxTokens 32768）
- 6.74 min（404.3 s）；44 步；输出 71,079；input 109,490；cacheRead 3,222,784；总 3,403,353；isError 0；reads 63 次；7 个 >3k 输出步共 55,880（78.6%）。对比 v7.13：墙钟 −7.7%、输出 −9.8%、总 token −11.9%，但步数 43→44（仍超 ≤40）、reads 28→63。
- 合规最终态：ledger 15,859 字节、无 BOM；findings 3（P1-1、P2-1、P2-2）；triage 82 行 = 表头 + A4/B29/C48，79 条 checked + 2 条 finding；guards 6 行；findings/triage/guards/报告 id 一致、无悬空引用；verify-quotes 初稿 5/5（#478）→ 终稿 3/3（#498）实跑 exit 0；报告正文有 6 行 Guard 表、coverage summary；可见正文 5,289 字。
- 纪律失败：第 1 步仍 `Promise.all([skill, glob])`（CALL#16）；`main.c` 被拆成多段 200 行顺序读（#173–#246），prep 延续到约第 21 步，远超 ≤10；先写 5 条 findings 并 verify，再删 2 条重编号再 verify，违反“先 DISPROVE 再定稿”。旧 scratch 已清空，本轮未读旧台账。
- 正确性：命中 TX 绕过 P2-2、PWM 预装载 P2-1、HardFault/Error_Handler P1-1（真 bug，但从前两轮 P2 升到 P1，偏重）；mpu6050×4 恢复为契约建议；`uart_printf` 截断未再误报；初稿 I2C/SysTick 注释漂移经复核自我反证删除（好）。**回退**：非锁存 fault 下单轮 `duty/sp/step` 回 OK 却被门控全停——推理 #270 已完整发现、#492 再次确认，却以 all-stop 策略注释视为 accepted design 豁免，最终报告/ledger 无此 finding，guard 表反把 fault gate 标 checked-no-issue（v7.12/v7.13 曾命中）。`solo_open_duty` 旧 target/step：推理 #270/#284 逐条追所有离开 open-loop 的路径（`sp`/`step`→`solo_speed`→`wheel_clear`、`spall` 逐个 `set_speed`、`vel`→`all_enable`、`en 1`→`wheel_reset`），认为不可达而未立项 → 据此修订基准。PID 抗饱和/NaN/运行中 dir/encdir/cpr 仍未提。无新造误报。

### v7.15 改动（SKILL.md + triage.mjs footer + tests + docs）
- **修 accepted-design 豁免**：Global gate sweep / Bypass pass / Evidence rules 三处写明——描述门控/重试策略的注释（'hold the stop for as long as ANY wheel is faulted'、'do not wash away another wheel's fault'）只解释门控为何保持，**不构成**对“命令回 OK 后静默不执行”的认可；只要单实例 handler 设置 enable/target 且回 OK、下一拍被门控撤销，一律列 finding（通常 P2），即使存在这类策略注释。Accepted-design 只有在注释/帮助文本/文档明确写出回显/接受语义（如 'OK is returned even though the motion may be skipped while another wheel is faulted'）时才成立；禁止把策略注释拉伸成豁免。triage footer 同步提醒。
- **成本纪律硬格式**：首步为单个 skill load，**不做任何别的事**（禁止 Promise.all 夹 glob/pwsh/grep/read）；整文件按 ≤400 行切 2–3 块放同一 Promise.all 并行读，单次 inspect 文本 ≤~15k 字符；若结果被持久化/截断，把同一批改 ≤250 行在**一次调用**里重试，**禁止退化成每步一段的 200 行顺序读**；目标：triage + ledger 骨架 + 全部源码读完在 ≤~10 步；候选只留在 notes/scratch，DISPROVE 完成前不写 `ledger.findings`，禁止草稿 verify→删/重编号→再 verify。
- **严重度口径**：P0 = 正常输入/常规操作可达的数据丢失或确定性崩溃/不安全驱动；P1 = 正常使用会碰到的明确可达重大安全/功能失效；P2 = 次级/错误/边路径上的真实缺陷、健壮性/加固缺口、低危可观察不一致。仅 CPU fault 路径触发且由独立看门狗（IWDG）兜底的 HardFault/MemManage/BusFault/UsageFault/Error_Handler 默认 **P2**，除非审阅证明正常输入可达或复位前确定性安全失效；严重度跨轮保持稳定，除非可达性有新证据。
- **Mode-switch stale state**：若逐条追完所有离开路径证明其他模式总会先清/重写旧状态，则不立项，并在 checked-no-issue 写清所追路径（与 `solo_open_duty` 基准修订一致）。
- **基准修订**：docs/CHANGELOG.md、VERIFICATION.md 的“已知真 bug 基准”移除 `solo_open_duty` 不清旧 target/step，降级为“需先证明可达性的候选”，不得再因不报此项判漏报。
- 测试：review-skill.test 新增 20 条 v7.15 断言；`node --test --test-isolation=none test/` → **57/57**。
- 未改 persona（4,491）/focus.js/README/profile，未重启；**v7.15 效果待真实重跑验证**（重点看：非锁存 fault 单轮回 OK 不动是否恢复命中、I2C 误报是否仍能被反证、首步是否只加载技能、源码是否 2–3 批并行读完、prep 是否 ≤~10 步、ledger 是否一次定稿、verify 是否只跑一次、HardFault 是否回到 P2、总步数是否 ≤40）。

## 2026-12-18 V7.15 实测（session-81d8e8c9）+ v7.16：回退 v7.13 规则 + 大审查分治/独立反证 + 机械 ledger 校验

### V7.15 实测（workbuddy / deepseek-v4.1-flash / low，maxTokens 32768）
- 6.80 min（408.0 s）；37 步（首次 ≤40）；输出 81,867；input 101,971；cacheRead 2,340,608；总 2,524,446（较 v7.14 −25.8%，较 v7.13 −34.7%）；isError 0；skill 6 / glob 7 / pwsh 17 / read 38；8 个 >3k 输出步共 75,316（92.0%）。仍高于 v7.10 的 3.98 min / 35.7k 输出。
- 成本硬格式未执行：首步仍 `Promise.all([skill code-review, skill stm32-workflow, glob])` 输出 53,648 被截断，又分 3 次重读 code-review + 1 次 stm32；`main.c` 5 次 480 行顺序读（20–23k/次），prep 约 22 步；read 38。候选未提前入 ledger，终稿一次写入（#348）、verify 只跑一次（#365，4/4 pass exit0）。
- ledger 合规漏洞：磁盘 ledger 5,937 字节，triage 83 行 = 表头 `A=4 B=29 C=49` + 82 条，但 82 条全是 `A|name||` 空 disposition/空 reason；#348 写入脚本用 `parts.length===3` 判骨架行（实际 4 段），映射的 82 条理由一条未写回；报告却写 `A=4/4 B=29/29 C=49/49 dispositioned`、「全部处置理由已写入 ledger」—— 不实。guards 11 行与正文一致但含错误豁免。
- 正确性（4 条 P2 仅 1 条真）：P2-1「锁存后全零只应答不动作、其他轮继续旧命令」不成立（`fault_stop_all()` main.c:455-466 停全车清零，control_tick 每 fault tick 调用；零速确认是显式设计 main.c:1654-1659）；P2-2 HardFault/MemManage/BusFault/UsageFault/Error_Handler 未先停执行器成立（P2 合适）；P2-3「solo_open_duty 残留 target/step」不成立（离开 open-loop 的路径 `wheel_clear`/`wheel_reset`/`solo_speed`/`all_enable`/`spall` 均清或重写，v7.14 已判不可达）；P2-4「超速 PI 饱和积分反向制动」不成立（pid.c:59-61 同向饱和禁积分，负 duty 是双向环正常制动）。漏报：TX 绕过被 guard 表写成 "intentional separate channel"（实际同一 huart1 uart_write→HAL_UART_Transmit）；PWM 预装载仅在建议 #2 未编号；非锁存 fault 下单轮 duty/sp/step 回 OK 不动再次缺席；I2C/SysTick/uart_printf 误报未再出现（好）；真交叉编译 `arm-none-eabi-gcc -Wall -Wextra` 报告通过（未独立重跑）。
- 结论：规则越叠越多后模型在反证/接受设计/触发列表间摇摆（v7.13 最稳：4 条全有效；v7.14 漏 1 真；v7.15 3 条假 P2 + 丢 2 真 + 空处置虚报）。决定回退 v7.14/v7.15 叠加规则到 v7.13 基线，转向「分治 + 独立反证 + 机械校验」。

### v7.16 改动（SKILL.md 回退到 v7.13 基线 + 大审查 divide-and-verify + check-ledger.mjs）
- **回退**：SKILL.md 恢复为 v7.13 内容（commit 2438936 快照）后只做 v7.16 增量；移除了 v7.14 的触发列表长段/成本纪律长段、v7.15 的 accepted-design 强措辞/成本硬格式/严重度大段/基准硬修订；保留 v7.12/v7.13 稳定规则（固定路径、ledger 落盘、coverage summary、Guard 表进正文、稳定 id、verify-quotes 边界、反证与 off-by-one witness、A 组规则、四类 sweep）。保留 `focus.js` rc.4 工具 deny 与 `triage.mjs` E. Mode-switch cleanup clues（新增 E 行说明；footer 回到 v7.13 风格）。
- **按规模路由**：≤~8 文件单模块走 fast path（单 Agent）；≥~12 文件或 ≥6 独立模块强制 divide-and-verify（即使未显式要求 deep）；9–11 文件视是否单模块决定。
- **divide-and-verify 四阶段**：Stage 0 主线程只做 triage+ledger 骨架、按模块/风险切 2–3 个窄域、写清文件/行范围，不深读不预判；Stage 1 用一步并行 spawn AT MOST 2-3 只读 hunter subagent，每域一个窄清单，HARD output cap：仅一个 JSON 数组、无散文、≤5–6 条候选（file/line/quote/claim/trigger/consequence/severity/confidence），只读自己的范围、返回 [] 不凑数；Stage 2 每条候选交给新上下文的独立只读 verifier/skeptic（非提出它的 hunter），拿到候选+相关文件/行范围，任务是逐行追踪触发路径与所有 stop/clean/guard/anti-windup 被调函数，返回 `{verdict:'CONFIRMED'|'REFUTED', reason, corrected_quote, corrected_line}`；每个 verifier 最多 2 条相关候选、≤~6 次工具调用、不得跳过任何编号 finding 的验证；Stage 3 主线程只把 CONFIRMED 写成编号 finding（REFUTED 进 checked-no-issue，UNVERIFIED 进 suggestions 不编号；无存活则如实说），合并去重、分配稳定 id、写 ledger、跑机械门禁，自身推理保持短；跨模块候选也须过 verifier。
- **check-ledger.mjs（新增，零依赖）**：`node ./skills/code-review/check-ledger.mjs <ledger.json>` 校验 findings/triage/guards 结构：triage = `A=<n> B=<n> C=<n>` 表头 + 恰好 A+B+C 条 `group|name|disposition|reason`（4 段、name/disposition/reason 非空、disposition 为 checked-no-issue 或已存在 `finding:<id>` 且计数一致）；findings id 唯一且匹配 `P<数字>-<数字>`、file/line/quote/claim/severity 齐全合法；triage 与 guards 中引用的 finding id 必须存在；通过输出 `ledger: OK (findings N, triage M, guards K)` exit 0，否则列出错误 exit 1。SKILL 要求在 verify-quotes 之前先跑它；对 v7.15 实盘 ledger 实测输出 `ledger: FAIL (164 errors)` exit 1（82 条空 disposition + 82 条空 reason），能拦住该轮「空处置却报全覆盖」。README 功能说明已同步（不写内部日志）。
- 测试：review-skill.test 恢复 v7.13 全部断言 + 新增 32 条 v7.16 分治/反证/路由/check-ledger 断言，并断言 v7.14/v7.15 长规则确已回退；新增 check-ledger.test 5 个用例（有效通过/空处置与空理由/计数与悬空引用/重复 id 与缺字段/畸形行与 BOM）；`node --test --test-isolation=none test/` → **62/62**。
- 未改 persona/profile/其它预设，未重启；**v7.16 效果待真实重跑验证**（重点看：大审查是否真的分治并行、每条候选是否独立反证、是否只报 CONFIRMED、TX 绕过/预装载/非锁存单轮回 OK 是否恢复命中、check-ledger 是否拦住空处置、主+子 agent 的总 token 与墙钟）。

### v7.16 修复（skill frontmatter 回归，session-637eb902 重跑无效）
- **根因**：v7.16 提交 dc3ca7b 的 `skills/code-review/SKILL.md` 在未加引号的 YAML description 纯量里写了 `divide-and-verify: 2-3 narrow ...`，`: ` 被 YAML 当作映射键，js-yaml 报 `bad indentation of a mapping entry (3:376)`；技能加载器拒绝整份 SKILL.md，`code-review` 从会话技能目录消失。
- **重跑现场**：session-637eb902 的 available_skills 仅 13 个、无 `code-review`；模型 A#328 推理自述 “There's no code-review skill in available skills list… We loaded stm32-workflow”。全程工具只有 skill:1（stm32-workflow）/ glob 8 / pwsh 13 / read 28 / grep 13，无 subagent、无 triage.mjs、无 check-ledger.mjs、无 verify-quotes.mjs；`.review-scratch/ledger.json` 仍是上一轮旧文件（12-18 12:31，5,937 字节）。divide-and-verify 完全未被检验。
- **重跑表现（无技能，仅通用审计）**：27 步 / 11.95 min（716.8 s）/ 输出 98,247 / input 136,109 / cacheRead 2,729,472 / 总 2,963,828；7 个大推理步共 87,297（88.9%）；main.c 400 行分块读 7 次；可见报告 7,215 字，按「高/中」列建议、无 P0/P1/P2、无 ledger/coverage/Guard 表/verify。命中：PWM 预装载（高，机理描述正确）、reset 命令未先 all_stop、Error_Handler/HardFault 未停电机且 IWDG 启动晚、`mpu6050_last_*` 4 声明无定义、enc_total 有符号溢出 UB、g_fault_all_stopped 只写不读、`_write` 依赖未定义 `__io_putchar`；新发现 pause/resume 后首拍 RPM 尖峰（`control_loop_resume` 不重同步 `enc_last`，已核成立）、SWD telemetry 先 `seq++` 后写字段的撕裂风险（代码顺序属实）、PID anti-windup 未计 `max_duty_slew` 限幅等。漏：TX 绕过（uart_write 0 次）、非锁存 fault 下单轮 duty/sp/step 回 OK 却被 fault_stop_all 全停、solo_open_duty、四类 sweep/Guard 表/引文校验。抽查未见明显编造的高/中项。
- **修复**：description 改为合法 YAML 纯量 `use divide-and-verify - 2-3 narrow ...`，语义不变；js-yaml 实测 `YAML OK name=code-review descLen=562 keys=name,description`。`test/review-skill.test.mjs` 新增零依赖 `parseSkillFrontmatter()`（只接受 `key: value` 平面标量；拒绝未加引号标量中的 `: ` 或 ` #`、重复 key、未闭合引号）与 1 个回归测试（旧版 `divide-and-verify: 2-3` 写法必须抛错；带引号的 `"x: y"` 允许）；`node --test --test-isolation=none test/` → **63/63**。
- 未改 persona/profile/其它预设/README，未重启；**v7.16 真实效果仍需重跑验证**：重跑前先确认新会话 available_skills 中出现 `code-review`（否则仍是技能未加载，不是工作流效果）；之后重点看 hunter/verifier 是否真实发生、CONFIRMED-only、check-ledger/verify-quotes 实跑、TX 绕过/预装载/非锁存单轮回 OK 命中与主+子 agent 总 token/墙钟。

## 2026-12-18 V7.16 有效重跑（session-dc0f2fd2）+ v7.17

### V7.16 有效重跑评估（workbuddy / deepseek-v4.1-flash / low，maxTokens 32768）
- 有效性/技能：可用技能目录 14 项含 `code-review`（seq 13）；首步 dispatch seq 19/21 加载 `code-review`，返回 26,123 字符 v7.16 指令且 tool/result seq 25 完整包含 Routing by size / 9–11 files / divide-and-verify / check-ledger / verify-quotes。
- 成本：3.75 min（225.265 s）/ 29 步 / 输出 37,190 / input 111,588 / cacheRead 2,259,584 / 总 2,408,362；5 个 >3k 输出步（step 21/23/25/26/29）合计 30,901（83.1%）；工具派发 skill 2 / glob 9 / pwsh 10 / read 33 / write 1，错误 0。四版对照：v7.13 43 步/7.30 min/输出 78,839/总 3,864,504；v7.15 37 步/6.80 min/输出 81,867/总 2,524,446；无效重跑 27 步/11.95 min/输出 98,247/总 2,963,828；本次墙钟较 v7.15 −44.8%、输出 −54.6%、总 −4.6%，总较 v7.13 −37.7%、较无效重跑 −18.7%。历史三组均由原始 zstd 日志复算。
- 机械链：triage 实跑扫描 18 文件（Src 9 + Inc 9；A=4 B=29 C=49；dispatch seq 78/81）；磁盘 ledger 14,674 字节（18:00:17），triage 83 行 = 表头 + 82 条，81 checked-no-issue + 1 finding:P2-3，guards 12；check-ledger 原会话实跑 exit 0 `ledger: OK (findings 3, triage 82, guards 12)`（seq 277/278，本次在磁盘上重跑一致）；verify-quotes 实跑 exit 0 `summary: 3 pass, 0 fail, 3 total`；报告 A#301 含 coverage summary、12 行 Guard 表、稳定 id 与 mechanical 数值，均与 ledger 一致。
- **divide-and-verify 未执行**：全程 subagent/subagent_fork 0 次；无 hunter（0）、无 verifier（0）、无子会话。相关会话仅 17:54 的 Deep PTC 早试 `session-a2640134…` 与本会话结束后的 seeded 副本 `session-a356a50e…`（两者 delegationDepth=0，后者助手内容哈希与主会话相同）。主线程自行读 18 个 Core 文件（9 .c + 9 .h）+ mx_check 的 syscalls.c/sysmem.c；Startup 从未读取。截图范围含 Core/Inc 文件夹、10 个 .c 与 Startup；triage files scanned: 18，已超过 ≥12 文件强制分治门槛且跨 ≥6 模块，但 step 9 A#95 推理写 “<=~12 files, fast path says one agent”，只数 10 个 .c；报告称“小规模审查（10 个文件），快速路径单代理”，范围表述失实。v7.16 的分治、独立反证、CONFIRMED-only 在真实会话中仍未验证。
- 正确性：P1-1 stm32f1xx_it.c:5-8 四个 bare `while(1)`（真；PWM 持续到 IWDG≈2.5 s；严重度比 v7.13/v7.15 口径偏重一档）；P2-2 motor.c:81-97 换向预装载（真；HAL_TIM_PWM_ConfigChannel 4244/4261/4278/4295 置 OC1PE–OC4PE；TIM8 20 kHz；≤50 µs 反向脉冲推演成立）；P2-3 main.c:1323 telemetry_task 直写 uart_write（真；g_tel_hz 默认 20、周期 50 ms、超时 100 ms、uart_printf:347-350 才退避；报告的“约 2/3 时间阻塞”偏轻，超时返回后 g_ms 已前进 100 ms，下一轮立即再次发送）。3 条编号全部为真、0 假报。
- 漏报/降级：别轮未锁存 fault 时对健康轮发单轮 sp/duty/step 仍回 OK（main.c:1738/1862/1892），下一 10 ms tick 的 any-fault 预扫描（main.c:967-979）置 g_enabled=0 后 fault_stop_all 清目标（1101-1123, 455-467）→ 轮子不动。step 23 A#241 已完整识别并引用 skill 规则，却把 main.c:1101-1107 的 hold-stop 注释当 accepted design，仅留建议 2；按 v7.13 P2-4 基准属真 P2 漏报。Error_Handler（main.c:2125）调用点仅 MX_* init（2026-2122，早于 motor_init:2185 启 PWM）与未编译 assert_failed（USE_FULL_ASSERT 在 hal_conf.h:158 被注释），不单独编号合理；mpu6050_last_* 仅 mpu6050.h:31-34 声明、Core 内无定义/调用，A 组作契约建议正确。旧基准 PID/NaN/运行中 dir/encdir/cpr/syscalls-sysmem 未链接仍未展开（与 v7.13/v7.15 同类，非本轮新增回归）。

### v7.17 改动与验证
- 改动：SKILL 全范围路由计数、triage skeleton 自动写入 `files_scanned` 并增补 route/scope/hunter/verifier 字段、check-ledger 机械门禁、accepted-design 反例（hold-stop 注释不豁免 OK-but-no-op）、Fault-handler severity anchor（独立看门狗兜底默认 P2）、报告 route/scope 与全文件表要求；README 仅同步对外功能说明。
- 单测：`node --test --test-isolation=none test/` → **68/68**（原 63 + check-ledger 新增/扩展 5 个；triage 骨架断言更新；review-skill 新增 v7.17 断言；`check-ledger.test.mjs` 10 个用例、`triage.test.mjs` 8 个用例）。
- 真实 ledger 副本端到端（不修改原 `.review-scratch/ledger.json`）：1 旧 v7.16 ledger 缺字段 → FAIL 7 errors；2 加 route fast + 18/20/20/files modules 7 → FAIL 1 error（route fast is NOT allowed for this scope）；3 改 divide 但空 hunters/verifiers → FAIL 5 errors（含 2-3 hunters got 0、verifier record、三条 finding 缺 CONFIRMED）；4 divide 2 hunters 但 P1-1 标 REFUTED → FAIL 4 errors（P1-1 还附 REFUTED record 不得编号）；5 加 2 hunters + P1-1/P2-2/P2-3 CONFIRMED + C1 REFUTED → OK exit 0 `ledger: OK (findings 3, triage 82, guards 12)`；6 fallback 无 reason → FAIL；7 fallback 带 reason → OK exit 0。
- 未验证/限制：未改 persona/profile/其它预设，未重启 DSH；**未推送 GitHub（本地工作树修改，用户自行更新远端）**；v7.17 的实际模型重跑效果（是否真正触发 divide、hunter/verifier 是否真实、成本、召回是否恢复）尚未验证；check-ledger 只能校验台账字段一致性，不能证明字段自报的 files_requested/modules 或 verifier 身份真实存在，仍需结合会话工具日志审计。

## 2026-12-18 v7.18：上游契约快照/漂移测试、Persona 对齐、focus fail-open

### 上游事实来源（DSH 0.3.0-rc.4）
- 本机 `D:/deepseek/resources/app.asar` 内 `dsh/node_modules/@deepseek-ai/dsh-web-app/package.json` version `0.3.0-rc.4`；从中按 asar 头（headerPickleSize=readUInt32LE(4)，header string len=readUInt32LE(12)，dataBase=8+headerPickleSize，JSON 从 offset 16 开始）按字节提取：
  - `dsh/node_modules/@deepseek-ai/dsh-web-app/presets/ptc.patch.yml` → `test/fixtures/upstream/ptc.patch.yml` 7,306 B，sha256 `79beac32279a727eb87dff00d0711b0ab993bd2ce079a93c503144692b28f92a`（与 deep-ptc-mode compatibility.json 记录的 rc.3 快照哈希相同 → 该文件 rc.4 未变）。
  - `dsh/node_modules/@deepseek-ai/dsh-base/cordis.patch.yml` → `test/fixtures/upstream/base.cordis.patch.yml` 22,803 B，sha256 `846fdee7e4847b661d906fdd6fc08c0d267bdade2826da06679a91c91ad7e3fb`。
- 官方工具/段落扫描：遍历 app.asar 内 `@deepseek-ai/*` 包的 `lib/index.js` 与 `src/**/*.ts`（3,820 个候选文件，跳过无 size/offset 的链接条目），抓 `defineTool/tools.register({name...})` 并补充 `todo_write`（常量 TODO_WRITE_TOOL_NAME）、`exit_plan_mode`（EXIT_PLAN_MODE 常量）与 ptc 配置 toolName `subagent`/`subagent_fork` → 60 个已知官方工具。扫描 `systemPrompt.section/context` 得 19 个官方 prompt 段名 + 7 个 context 名。
- 观察面：从 `session-3d8e0590-6e3c-428e-a832-2c773bd58d17` 的 `system/message` 中 `interface ToolArgsMap` 段提取实际 Coding SDK 工具 keys（该会话 system prompt 31,609 字符，ToolArgsMap 起始 offset 8,945）→ 25 个 observedVisibleTools。
- surface.json（sha256 `b67e71e0251f2111018e6574b97b45a3e3526f7b9e449ab06a941a734e43e8c3`）分类结果：官方工具 60 = available 22 / not-mounted 30 / denied 8；官方段落 19 = hidden 3（context:file-reference、timeline:planning、ui:deliverable-file-references）/ visible 16；runtime/plugin 段落 4（computer-use:dsh-cua、agent-team-playbook:instructions@100、app:web-surface、harness:source）；残留 visible∩DENY = [`cua_run_code`]。另外 stm32_wave/stm32_wave_action 出现在 observedVisibleTools 但不在 DENY（第三方 stm32 插件工具），与官方工具分类无关，作为已知 P1 工具策略线索。

### 验证结果
- `npm run check:upstream`：exit 0；stdout `upstream contract: OK (verifiedUpstream 0.3.0-rc.4; patch modules 21/111; official tools 60; visible tools 25; official sections 19; hidden 7)`；同 stdout WARN `residual visible-but-denied tool: "cua_run_code" still appears in the observed Coding SDK; the static deny mask did not hide it (known v7.18 drift; candidate for the P1 tool-policy work)`。
- `npm test`（= `node --test --test-isolation=none test/`）：**79/79 pass**。新增 `test/upstream-contract.test.mjs` 8 个用例：当前仓 OK 且三份 fixture 哈希匹配、失效官方模块 FAIL、base 哈希漂移 FAIL、未分类官方工具 FAIL、DENY 移除 plugin_market 漂移 FAIL、未知隐藏段/取消隐藏 timeline:planning FAIL、surface 未分类官方段落 FAIL、observedVisibleTools 新增残留 ui_card WARN、verifiedUpstream 不一致 FAIL、模块解析只接受 `@deepseek-ai/*`。
- `test/focus.test.mjs` 15 个用例全部通过（原 12 + fail-open 3）：assemble 遇 `sections:null` 回退原 assembly 且 WARN 一次；agent/request 读取 maxTokens 抛错回退原 callConfig；进度事件/context 读取失败不抛且后续 5 步提醒仍正常；宿主 next 拒绝时原样抛且不计入自有降级 WARN。旧断言还验证健康路径过滤/封顶/提醒不变、persona 预算 4484≤4500、persona 数值与 focus 默认/yml 三方一致。
- `package.json` 校验合法；`npm run check:upstream` 可从仓库根运行且零第三方依赖。

### 未验证/限制
- 本轮只做了静态契约与单元验证：未重启 DSH、未在新 Coding 会话中真实运行改动后的 persona/focus（fail-open 正常路径单测保持原行为）；P1 动态派生 Coding preset 与工具 allowlist/动态策略未实施，因此 `cua_run_code` 残留可见及 stm32_wave/wave_action 不在 DENY 的现状未被修复，仅由检查器告警/记录。
- 上游契约是随包静态快照；`check:upstream` 默认只校验随包快照与当前代码清单的一致性，不会自动读取升级后的 DSH app.asar。DSH 升级后需重新提取/扫描官方声明与 surface.json、更新 compatibility.json 哈希并核对分类，再跑 check:upstream 与全量测试。
- 仅本地修改；未提交、未推送、未调用 GitHub（远端仍 3581c57）。

## 2026-12-18 v7.19（P1）验证记录

### 实现核对
- 正向工具策略：`tool-policy.js` ALLOW_TOOLS 26（含平台二选一 bash/pwsh）、HIDDEN_PER_AGENT_TOOLS=['cua_run_code']、LEGACY_DENY_TOOLS 仅回退（补 stm32_wave/stm32_wave_action）；`focus.js` allow→失败退回 deny、始终注册只放行 ALLOW+run_code 的执行 guard。
- 过滤 PTC root：`tool-registry.js` 重写 `PtcToolRegistry.bindings` 按允许清单过滤，SDK 与运行期程序绑定同源；官方模块无 PtcToolRegistry 时退回官方 apply；`installFilteredRegistry` 可单测。
- 动态派生：`preset-derive.js` 纯函数（不修改输入）从官方 fixture 派生：排除 9 项、替换 persona/skill-filesystem/tool-result-pruner/tool-subagent-control/tool-registry、追加 coding-focus；真实官方 fixture 派生结果与 presets/coding-static.json 深比较相等。`preset-runtime.js` 后台首次发布、resolve 前 5s 上限检查（无轮询）、volatile-update、静态回退、首次注册失败回退静态、更新失败保留 last-good、dispose 还原。`index.js` 仅在可选 `ctx.inject(['agentPresets'])` 子上下文启动发布器；root apply 不等待发布。
- 快照/契约：surface.json observed 28（补 list_agents/exit_worktree/job_list）、knownOfficialTools 61（补 cua_run_code）、分类 allowed26/filtered34/hidden-per-agent1、knownLegacyLeaks 3、knownResidualVisibleTools=[]、expectedVisibleToolsWindows=25；compatibility.json mode=derived 并记录 staticCoding sha256；upstream-contract.js 改正向检查。

### 验证命令与结果
- `cd coding-token; npm test --silent` → **tests 95, pass 95, fail 0**。
- `npm run check:upstream --silent` → `upstream contract: OK (verifiedUpstream 0.3.0-rc.4; static modules 19/111; official tools 61; allow 26; hidden 1; expected visible (win) 25; official sections 19; hidden 7)` exit 0，**0 条 WARN**（v7.18 的 cua_run_code 残留 WARN 已清除）。
- 真实 YAML 冒烟：用 profile 的 js-yaml 调 `parsePresetPatch(readFileSync('test/fixtures/upstream/ptc.patch.yml'),'ptc',yaml)` → `parsed official ptc top rows 24`，`deriveCodingPreset(upstream, staticSnapshot)` → `derived coding top rows 18 equal static? true`，report replaced `persona,skill-filesystem,tool-result-pruner,tool-subagent-control,tool-registry-ptc`、added `coding-focus`、excluded 9；缺声明抛 `preset declaration "ptc" not found`。
- 测试用例覆盖（新增/迁移 27；含 plugin.test 动态注入接线 1 例）：`preset-derive.test.mjs` 6、`preset-runtime.test.mjs` 6、`tool-registry.test.mjs` 5、`upstream-contract.test.mjs` 7、focus 新增 allow 拒绝回退/guard 断言等、plugin/review-skill 迁移。

### 未验证/限制
- **未重启 DSH、未修改 profile/preset 运行副本/配置、未提交/未推送 GitHub（本地工作树修改，用户自行更新远端）**。
- 运行时装载路径（DSH loader 对根插件动态注册、peerDependencies 路由 `@deepseek-ai/dsh-tool-registry-ptc`/`web-app`、宿主 app.asar 内 js-yaml 的 createRequire 解析、真实 Coding 会话的 SDK 不再出现 cua_run_code）无法在常驻进程内验证，仅由单元、模拟 registry、真实 YAML 解析与接口对照支撑；必须在用户更新并重启后以真实会话确认工具清单/动态派生日志/回退。
- 正向允许清单意味着上游新增官方工具默认隐藏，需人工评审后加入 ALLOW_TOOLS；`check:upstream` 只校验基线/策略/快照一致，不保证运行期时序（如 allow 因挂载时序被拒→legacy deny，此时执行 guard 与 PTC root 过滤仍是正向兜底）。
## 2026-12-18 v7.20 验证记录

### 实现核对
- corrected-candidate 强制复验：SKILL Stage 3 规定原候选 REFUTED/UNVERIFIED 且带 P0–P2 `corrected_claim` 时，修正版作为新候选由不同 verifier 以 `follows=<原候选标签>` 复验；仅 CONFIRMED 编号，二次 REFUTED/UNVERIFIED 且无剩余 P0–P2 缺陷可关闭，不得把 corrected P2 直接降级为建议。`check-ledger.mjs` 机械校验 corrected 字段成对、P0–P2 必有跟进、跟进 verifier 不同、CONFIRMED 为编号 finding、`follows` 悬空/成环报错。
- 文件计数与量化纪律：`triage.mjs` 骨架新增 `files_unread: []`；`check-ledger` 要求 `files_read + files_unread.length == files_requested` 且每项 `{file, reason}` 非空；SKILL 规定 `files_read` 只计主线程+子代理实际 read 覆盖的请求文件、报告文件表去重数等于 `files_read`、未读（如 `main_v1.c`）不计已读；定量结论按触发状态实际动力学推导（PID 从 reset 起按 `Ki x error` 积分），limiter 仅作上界。
- hunter 预算与透明度：SKILL 规定约 180 s 返回 JSON、最多约 30 s 宽限后 `interrupt_agent` 换窄分区、目标 <=~8 步 / <=~20k 输出 tokens；协调者不深读/不重推 hunter 范围、不轮询（宽超时 `wait_agent`）；报告披露被中断/替换子代理与 follows 链结果。
- preset-runtime 成功日志：logger 增 `info`（try/catch）；成功/回退/last-good 输出 `Coding preset published (source=...; note)`，含 upstreamRows/derivedRows/replaced/excluded，回退含 reason，last-good 含 kept previous 摘要。

### 验证命令与结果
- `npm test --silent` → **tests 100, pass 100, fail 0**（check-ledger + triage 23/23、preset-runtime 5/5、review-skill 7/7 均含在内）。
- `npm run check:upstream --silent` → `upstream contract: OK (verifiedUpstream 0.3.0-rc.4; static modules 19/111; official tools 61; allow 26; hidden 1; expected visible (win) 25; official sections 19; hidden 7)` exit 0，**0 条 WARN**。
- `git -c core.whitespace=cr-at-eol diff --check` → exit 0。
- 正/负例覆盖：check-ledger 测试含 corrected P2 缺 follow-up、同 verifier 自证、CONFIRMED 未用编号 finding、follows 悬空/成环等负例与合规 follows 链正例；files_unread 缺字段、空 file/reason、计数不等负例与计数相等正例。

### 未验证/限制
- **未重启 DSH、未修改 profile/运行副本/配置、未提交/未推送 GitHub（HEAD=origin/main=3581c57，用户自行更新远端）**。
- 机械校验只保证 ledger 字段一致，不能证明 verifier 真实独立、corrected 结论正确或文件确实被 read 覆盖；hunter 预算、协调者纪律、量化推导与报告披露属技能文本约定，非运行时强制。
- v7.20 实际模型会话效果（corrected 复验被遵循、hunter 预算生效、成本回落、source 日志真实输出）需用户更新并重启后重跑新会话才能验证；当前未重启 DSH，无法在真实宿主验证。
## 2026-12-18 v7.21 验证记录

### 依据与实现核对
- 依据 session-abc533e9 的原始 557 事件/14 个子代理日志：真实分治、corrected P2 链、20/20 文件覆盖与量化推导已成立；残留问题为 17 次 wait 后 17 次 list_agents（14 次非超时）、hunter-a1/a2 约 240 s 才 interrupt、报告仅称“两名 main.c hunter”且缺 counts/follows 披露、台账把 hunter-a/a1/a2 合并为一条。
- SKILL：hunter 每次 spawn（含替换）独立 `warn_at=spawn+180 s`/`stop_at=spawn+210 s`；wrap-up 后 wait timeout ≤ 剩余宽限，到 stop_at 立即 interrupt；`wait_agent timedOut:false` 后禁止 `list_agents`，仅超时或 interrupt/replacement 前可调用；`hunters` 为 per-spawn 对象 `{name, scope, status, replaced_by?}`，新增 `hunters_spawned`/`hunters_completed`/`hunters_interrupted`/`verifiers_spawned`；Final report 第 5 项必须打印 `subagents:` 披露行及 corrected follows 结果。
- check-ledger：hunter 对象/唯一 name/scope/status、replaced_by 必须是更靠后的已存在条目、completed 不得带 replaced_by、四项计数与数组/状态/distinct verifier 身份数一致、divide 需 2–3 个根 hunter、fast/fallback 四项计数为 0；旧字符串/合并 hunter 台账被拒绝。
- triage 骨架新增四项计数占位；review-skill / check-ledger / triage 测试同步更新。

### 验证命令与结果
- `npm test --silent` → **tests 102, pass 102, fail 0**（新增 check-ledger 2 个 v7.21 用例及 review-skill/triage 断言）。
- `npm run check:upstream --silent` → `upstream contract: OK (verifiedUpstream 0.3.0-rc.4; static modules 19/111; official tools 61; allow 26; hidden 1; expected visible (win) 25; official sections 19; hidden 7)` exit 0，**0 条 WARN**。
- `git -c core.whitespace=cr-at-eol diff --check` → exit 0。
- 旧版 v7.20 工作区 ledger（`.review-scratch/ledger.json`）用新 check-ledger 实测 `ledger: FAIL (8 errors)`：3 条合并 hunter 字符串、4 项计数缺失、根 hunter 0；确认旧格式被拒绝而非静默通过（未修改该旧台账）。

### 未验证/限制
- 未重启 DSH、未修改 profile/运行副本/配置、未提交/未推送 GitHub（HEAD=origin/main=3581c57）。
- check-ledger 只能校验台账自报对象/计数一致，不能证明 wait/list 行为、子代理真实运行或报告是否真的打印披露行；这些仍属技能文本约定。
- v7.21 真实会话效果（不重复 list_agents、替换 hunter 在 210 s 内 interrupt、完整披露行）需用户更新并重启后重跑新会话验证。
## 2026-12-18 v7.22 验证记录

### 依据与实现核对
- 依据 session-b96c16f3：v7.21 的 wait/list（8 waits/1 list_agents，仅超时后调用）、per-spawn 对象与四项计数、subagents 披露行、corrected P2 链（verifier-1→verifier-3）均生效；残留为范围缩成 10 个 Src .c（漏折叠 Inc/Startup，triage A=0）与 hunter-a 约 230 s 才返回（超 210 s 硬截止约 20 s，因 wrap-up 后用固定 wait_agent(30000)）。
- SKILL 新增 Scope enumeration：请求文件夹树/截图须递归枚举全部文件（headers/sources/startup），`files_requested` 为完整计数而非 triage 扫描数或展开的 .c；triage 必须传入全部请求的源码与头文件目录（示例 `build/Core/Inc build/Core/Src`）；`files_scanned` 可小于 `files_requested`；旧文件保留请求范围并写入 `files_unread`。
- SKILL hunter 预算：wrap-up 后 `remaining = stop_at - now`，`wait_agent({timeout_ms: remaining})`；wait 返回后立即核对墙钟，仍在跑且 `now >= stop_at` 立即 interrupt 且不再开新 wait；记录 v7.21 的 230 s/210 s 反例。
- 报告第 3 项加 Scope sanity check（Inc/header 或 Startup 存在而 files_requested==files_scanned==.c 数且 A=0 时报错重枚举）；第 7 项明确折叠 Inc/Startup 也要列进文件表。
- review-skill.test.mjs 新增 v7.22 断言；interrupted 的 replaced_by 文案与 v7.21 check-ledger 一致（被替换时必须列出，lead 接管时可省略）。

### 验证命令与结果
- `npm test --silent` → **tests 102, pass 102, fail 0**（review-skill 新增 v7.22 断言）。
- `npm run check:upstream --silent` → `upstream contract: OK (verifiedUpstream 0.3.0-rc.4; static modules 19/111; official tools 61; allow 26; hidden 1; expected visible (win) 25; official sections 19; hidden 7)` exit 0，**0 条 WARN**。
- `git -c core.whitespace=cr-at-eol diff --check` → exit 0。

### 未验证/限制
- 未重启 DSH、未修改 profile/运行副本/配置、未提交/未推送 GitHub（HEAD=origin/main=3581c57）。
- 范围枚举/210 s 截止仍属技能文本约定，check-ledger 只能校验台账自报字段，无法自动知道截图里被折叠的目录是否属于请求范围。
- v7.22 真实会话效果（Core 全树 20 文件、Inc+Src triage 出 A 类、hunter 在 210 s 内 interrupt）需用户更新并重启后重跑新会话验证。
## 2026-12-18 v7.23 验证记录

### 实现核对（八项建议）
- 建议1：SKILL Stage2 verifier JSON 增 mechanism/reachability/severity + 『Split mechanism from severity』规则；check-ledger 校验三维枚举/格式、机制 CONFIRMED+verdict REFUTED 无 corrected_claim 报错、机制 CONFIRMED 缺 severity 报错。
- 建议2：SKILL 『State-transition table (mandatory)』+ 报告要求；review-skill 断言列名与『按最终效果判定』。
- 建议3：check-ledger 要求 review_id 非空、generated_at 非空（若存在）；triage 骨架加 review_id/generated_at 并在 --ledger 时生成唯一 id；SKILL 禁止复用他轮记录。
- 建议4：check-ledger files 覆盖清单校验（枚举/计数/complete 覆盖 1..total_lines/partial 须有 ranges/unread 不得有 ranges/去重）；triage enumerateScope 物理行枚举排除 .git，--scope CLI。
- 建议5：SKILL wait 尊重宿主最小超时，remaining 不足时到 stop_at 立即 interrupt，不补齐超时。
- 建议6：sweeps 块移入 references/embedded.md；review-skill 读 SKILL+references 合并，既有 ~150 断言全保留。
- 建议7：stats.js aggregateTeamUsage/costPerFinding/formatTeamSummary 纯函数；代码注释标注 live 接线依赖宿主子会话用量。
- 建议8：test/review-eval.test.mjs 固定夹具+答案键（test/ 内，非审查目录），7 维机械门禁。

### 验证命令与结果
- `npm test --silent` → **tests 115, pass 115, fail 0**（新增 check-ledger 3 / triage 1 / stats 5 / review-eval 4）。
- `npm run check:upstream --silent` → `upstream contract: OK (verifiedUpstream 0.3.0-rc.4; static modules 19/111; official tools 61; allow 26; hidden 1; expected visible (win) 25; official sections 19; hidden 7)` exit 0，**0 WARN**。
- `git -c core.whitespace=cr-at-eol diff --check` → exit 0；HEAD=origin/main=3581c57。
- review-eval 答案键场景：good 通过；覆盖虚报/覆盖计数不符/严重度降级丢机制/修正 P2 无复验/空 review_id/编号无 CONFIRMED 均拒绝；真实引文通过、伪造与非缺陷引文拒绝。

### 未验证/限制
- 未重启 DSH、未改 profile/运行副本/配置、未提交/未推送 GitHub（HEAD=origin/main=3581c57）。
- 三维结论/状态表/范围枚举/等待边界仍属技能文本约定，check-ledger 只校验台账自报字段；评测夹具验证的是机械门禁，模型推理召回需 live 会话。
- 团队 Token 聚合为纯函数，跨会话采集子代理用量依赖宿主接口，未提供时只能统计可观测部分（不虚构）。
- v7.23 真实会话效果需用户更新并重启后重跑新会话验证。
## 2026-12-18 v7.24 验证记录

### 实现核对（对应 session-e9fa0f1d 暴露的缺口）
- 严重度锚点：check-ledger 在 verifier 校验中对 `reachability == 'FAULT_ONLY'` 且 `severity` 为 P0/P1 的记录要求非空 `escalation_evidence`，缺则报错提示 CPU-fault+IWDG 默认 P2；`UNREACHABLE` 的 P0/P1 报错；SKILL verifier JSON 增加 `escalation_evidence?` 与『Anchor is mechanical (v7.24)』规则。
- 状态转换表：check-ledger 校验 `state_transitions` 为数组、每行五列 `{initial,operation,immediate,next,final}` 均非空；divide 路由要求至少 1 行；triage 骨架新增 `state_transitions: []`；SKILL 要求填 ledger 并在报告第 4 项打印。
- hunter 截止保持：SKILL 增加『A wait_agent return caused by ONE hunter finishing does NOT reset or extend any other hunter's clock』及 v7.23 的 ~250 s 反例，要求逐个发 wrap-up、下一次 wait 取最小剩余截止。
- 披露与接管：check-ledger 要求 interrupted 且无 replaced_by 的 hunter 有非空 `taken_over_by`（completed 不得有）；SKILL 披露行要求列出每个 interrupted hunter（替换名或 lead-takeover）。
- 并发预检：SKILL 要求批量 spawn verifier 前检查 active-child limit；失败启动不计入 verifiers_spawned/records，等槽位释放重试。

### 验证命令与结果
- `npm test --silent` → **tests 118, pass 118, fail 0**（新增 check-ledger v7.24 三组用例；triage 骨架键、review-eval 场景与 baseLedger 同步）。
- `npm run check:upstream --silent` → `upstream contract: OK (verifiedUpstream 0.3.0-rc.4; static modules 19/111; official tools 61; allow 26; hidden 1; expected visible (win) 25; official sections 19; hidden 7)` exit 0，**0 条 WARN**。
- `git -c core.whitespace=cr-at-eol diff --check` → exit 0；HEAD=origin/main=3581c57。
- 旧 session-e9fa0f1d 的 v7.23 ledger 用新 check-ledger 实测 **FAIL (3 errors)**：缺 `state_transitions`、`hunter-a2` interrupted 无 `taken_over_by`、`verifiers[0]`(P1-1) FAULT_ONLY 定 P1 无 `escalation_evidence`——三项与审查结论一一对应，确认新锚点/状态表/接管规则能抓住上轮问题；旧台账未修改。

### 未验证/限制
- 未重启 DSH、未改 profile/运行副本/配置、未提交/未推送 GitHub（HEAD=origin/main=3581c57）。
- check-ledger 只能校验台账自报的 `escalation_evidence`/`state_transitions`/`taken_over_by` 字段与计数，不能判断证据是否真实充分、报告是否实际打印表格或披露名单是否与台账一致；这些仍属技能文本约定。
- v7.24 真实会话效果（HardFault 稳定 P2 或附证据、state_transitions 产出、原 hunter 210 s 内中断、披露列全、并发预检）需用户更新并重启后重跑新会话验证。
## 2026-12-18 v7.25 验证记录

### 实现核对（对应 57f12ec6 成本问题与路线图 v7.25）
- 技能精简：`SKILL.md` 45,597→32,348 字符（−29.1%），新增 `references/ledger.md`、`high-yield.md`、`evidence.md`、`report.md`（与既有 `embedded.md` 共 5 份），核心保留指针与关键流程；review-skill 读合并内容并断言 core≤34,000 字符。
- 一次性/按需加载：SKILL 顶部 Loading discipline 要求每审查只加载一次 code-review、不重复 skill 调用/段落；references 仅在各自场景读一次。
- verifier 预算：SKILL 规定首轮≤8 候选、每 verifier≤2 个相关候选、总 verifier 会话≤12（含 corrected/设计复核），低危候选转未验证建议；check-ledger 校验 `verifiers_spawned≤12` 且每 verifier 身份记录≤2。
- wait/list 例外：SKILL 允许批量启动前一次 `list_agents` 统计空闲 active-child 槽位，与 v7.24 并发预检条款对齐。
- hunter 预算：~6 步/12k output tokens，临近上限立即返回最佳候选；180 s/210 s 截止保留。
- 模型/团队统计：报告写明实际 provider/model/reasoningEffort；ledger 可选 `model`/`reasoning` 非空校验；README 明确 `aggregateTeamUsage` 仅聚合已采集状态、live 依赖宿主子会话接口。

### 验证命令与结果
- `npm test --silent` → **tests 120, pass 120, fail 0**（v7.24 基线 118 + check-ledger 2 新用例；review-skill/triage/stats/review-eval 更新断言）。
- `npm run check:upstream --silent` → `upstream contract: OK (verifiedUpstream 0.3.0-rc.4; static modules 19/111; official tools 61; allow 26; hidden 1; expected visible (win) 25; official sections 19; hidden 7)` exit 0，**0 条 WARN**。
- `git -c core.whitespace=cr-at-eol diff --check` → exit 0；HEAD=origin/main=3581c57。
- 旧 v7.24 的 57f 台账用新 check-ledger 实测 FAIL (1 error)：verifiers_spawned (18) 超 v7.25 预算 12；旧台账未修改。

### 未验证/限制
- 未重启 DSH、未改 profile/运行副本/配置、未提交/未推送 GitHub（HEAD=origin/main=3581c57）。
- 精简/按需加载、一次性加载、verifier 预算、hunter 预算与模型披露仍属技能文本约定；check-ledger 只能校验自报字段（verifier/spawn 计数、model/reasoning 非空），不能证明模型真的只加载一次或没有再读参考。
- 57f 与之前对比受模型切换（workbuddy deepseek-v4.1-flash → deepseek-account deepseek-flash low）影响；v7.25 真实效果需在固定模型/推理档下重跑对照验证。
## 2026-12-18 v7.26 验证记录

### 实现核对（对应 579136f0 审查建议）
- 模型/推理档：check-ledger 要求可选 `model` 匹配 `provider/model`，`reasoning` 只能是 off|minimal|low|medium|high|max|unspecified（拒绝 `default`）；SKILL 要求抄录实际 model/selection 值。
- 严重度锚点：任何 P0/P1 无 `escalation_evidence` 均报错（含 NORMAL_INPUT）；divide.md 增加 reset 短窗口默认 P2、seq 默认 P3 建议、yaw-hold 设计接受需文档明确等稳定锚点。
- corrected 链：原 corrected P3 被 follow-up CONFIRMED 升为 P0-P2 时必须带 `escalation_evidence`，check-ledger 独立校验该情形（不依赖 P0-P2 强制复验路径）。
- 技能瘦身：新增 references/divide.md（11,466 字符），SKILL.md 32,348→23,704 字符（较 v7.25 −26.7%；较 v7.24 45,597 累计 −48.0%）；review-skill 断言 core≤26k 且 references/divide.md 存在并被引用。

### 验证命令与结果
- `npm test --silent` → **tests 123, pass 123, fail 0**（v7.25 基线 120 + check-ledger 3 新用例）。
- `npm run check:upstream --silent` → `upstream contract: OK (verifiedUpstream 0.3.0-rc.4; static modules 19/111; official tools 61; allow 26; hidden 1; expected visible (win) 25; official sections 19; hidden 7)` exit 0，**0 条 WARN**。
- `git -c core.whitespace=cr-at-eol diff --check` → exit 0；HEAD=origin/main=3581c57。
- 旧 579 台账（round-20261218-2255）用新 check-ledger 实测 **FAIL (2 errors)**：reasoning 写 default（实际 max）、follow-up P2-1 升级 corrected P3 却无 escalation_evidence；未修改旧台账。

### 未验证/限制与外部插件评估
- 未重启 DSH、未改 profile/运行副本/配置、未提交/未推送 GitHub（HEAD=origin/main=3581c57）。
- 模型/推理档字段、P0/P1 证据仍为台账自报；check-ledger 无法验证 reasoning 是否与宿主实际选择一致（除非模型如实抄录），divide 参考是否只读一次也只能靠报告/日志人工核验。
- 外部插件 dsh-agent-team-playbook v1.52.6 兼容性（只读核对，未改其文件/配置）：技术上无硬冲突——它是 profile 根插件（cordis.patch insert 一行，注册 `/atp` 命令、可选 web API/dshGo、可选 system/user prompt 注入与 refresh 提醒），不改 Coding 预设/tool allowlist/`/tokens`/slot；当前工作区配置 active=true、injectMode=system、injectContent=core、injectMaxBytes=65536、applyToSubagents=true、applyToTeam=true，AGENTS.playbook.md 29,467 字节会注入主会话及子代理 system prompt；软冲突为上下文/Token 开销、playbook 任务卡/docs/workflow 落盘与 code-review 只读/紧凑报告纪律的注意力竞争；建议若要长期与 Coding 并用，可将 injectContent 改 summary 或 applyToSubagents 关闭（需用户自行在面板调整，本轮未改）。
- v7.26 真实效果需固定模型/推理档重跑新会话验证。
## 2026-12-18 v7.27 验证记录

### 实现核对
- `team-usage.js`：父日志 zstd/plain 双路解析、lead usage 折叠（含 credits）、catalog childId 枚举、interrupt_agent 中断集合、projcache→log-fold→missing 三级来源、role 推断、复用 stats.js 聚合；CLI 参数与环境变量 roots 覆盖。
- `/tokens team`：index.js handler rawInput 含 team 时同步收集并 renderTeamReport；无 team 行为不变；headless 无 commands 时不注册（既有测试覆盖）。
- check-ledger：team_usage 逐桶算术、totalTokens/interruptedTokens 一致、divide 下 spawn 身份覆盖（subagents 或 missing）。
- SKILL Stage 3、references/report.md 第 5 项、references/ledger.md schema 均要求团队总账行与 team_usage 字段；missing 不计零。

### 验证命令与结果
- 真实会话 `session-6ab378f3`：收集器 lead 桶与投影逐字一致（132,426/98,481/9,034,368/0/0），11 子代理全计入（7 hunter 2.8M + 4 verifier 639k），interrupted 4 个标记正确，团队 13M、浪费 1.5M；credits lead 25.66、children n/a（projcache 无 credits，如实标注 complete=false）。
- `npm test --silent` → **tests 129, pass 129, fail 0**（新增 team-usage 3、check-ledger 2、plugin 1、review-skill 断言）。
- `npm run check:upstream --silent` → OK exit 0、0 WARN；`git diff --check` exit 0；HEAD=origin/main=3581c57。

### 未验证/限制
- 面板投影仍只本会话；团队总账为按需采集（命令/脚本/ledger），非实时推送。
- 投影缓存可能滞后运行中子会话；子会话 credits 不可得时 childrenTotal=null 且 complete=false，不做估算。
- 模型是否在真实审查中执行 team-usage.js 并写 team_usage，需新会话验证。
## 2026-12-19 v7.28 验证记录

### 实现核对
- 新 `skills/team-coding/SKILL.md`：frontmatter 合规；写代码触发判据（≥2 独立写范围、单文件小改不用、不要凑成员）、Lead brief（目标/非目标/验收/互斥写范围/禁止 commit push/预算）、2-3 implementer、自包含 prompt、交付格式（完成/改动/证据/风险未覆盖/建议）、两次失败上报、Lead 审实际 diff/跑构建测试/整合、replacement handoff、最终报告、可用 code-review 复核。Coding 预设 skill-filesystem 指向 dsh-coding-token/package.json 的 `skills` 目录，新目录自动可发现。
- `references/divide.md` 增 v7.28 段：自包含 brief（含 non-goals/验收/证据门槛）、hunter 行段互斥、replacement cost rule（<~300 行或单函数/单问题 → Lead takeover + taken_over_by，不硬补）、replacement brief 带上一轮剩余/排除点、two-strike → UNVERIFIED/[]。SKILL 加 brief 指针；旧断言仍过。
- team-usage：elapsedSec 由子会话日志最后事件时间 − childCreatedAt 计算（缺日志 null）；timing 汇总；report 增加一行 timing；check-ledger 校验 elapsedSec 非负或 null。

### 验证命令与结果
- `npm test --silent` → **tests 131, pass 131, fail 0**（review-skill +2 测试、team-usage elapsed 断言、check-ledger 覆盖）。
- `npm run check:upstream --silent` → OK exit 0、**0 WARN**；`git diff --check` exit 0；HEAD=origin/main=2fb9b33（用户提交），本轮未提交未推送。
- 真实 6ab378f3 收集器：14 子代理全 projcache、elapsedSec 全有、timing 正常输出（含 interrupted 1.8M、average1064.7s/slowest hunter-b3197.1s — 墙钟含等待/续用）。

### 未验证/限制
- team-coding 是技能文本约定；模型是否在真实改代码任务中按判据启用并发子代理、是否真自读 diff/跑测试，需新会话验证；无机械门禁强制。
- elapsedSec 为墙钟跨度（childCreatedAt→last event），包含等待/空闲/子会话续用，不等于纯执行时间。
- 未新增实现任务的 ledger/mechanic 校验（保持轻量）；如有需要可作为后续。

## 2026-12-19 v7.29 验证记录

### 实现核对
- SKILL/divide：全量 divide 总预算（lead ≤~30 步、团队 ≤~3M）、hunter 120/150 s、≤~4 步/≤~8k、wait_agent ≤120000 ms、错误/超时按 spawn 重算检查点、到 stop_at 立即 interrupt；未到预算/截止不补 hunter。
- fix-verify / diff review：git diff/git status 或备份/哈希比对列变更文件与 hunk；`files_requested` 与 triage 只含变更文件；默认单 Agent fast path，不派 3 hunter、不重读全部约 20 个未变文件；diff 很大或独立模块才 divide；修复轮默认审变更 hunk。
- 只读 code-review 禁止加载 `stm32-workflow`，改用 `references/embedded.md`；team-usage 作为 check-ledger/verify-quotes 后的最后收集，最终快照写入报告与 ledger team_usage；ledger/report/divide 参考同步。
- team-usage.js：elapsedSec 只取 assistant/message、step/end、turn/end 的时间，忽略 plugin:*；新增夹具含回合结束后迟到的 plugin 事件。

### 验证命令与结果
- `npm test --silent` → **tests 133, pass 133, fail 0**（v7.28 基线 131 + review-skill v7.29 1 + team-usage plugin 过滤 1）。
- `npm run check:upstream --silent` → `upstream contract: OK (verifiedUpstream 0.3.0-rc.4; static modules 19/111; official tools 61; allow 26; hidden 1; expected visible (win) 25; official sections 19; hidden 7)` exit 0、**0 WARN**。
- `git diff --check` → exit 0；仓库既有 `docs/CHANGELOG.md` 使用 CRLF，新增 `.gitattributes` 仅对该文件设置 `whitespace=cr-at-eol`（保留 56 行新增/0 删除的最小 diff，避免 CR 尾随误报）。
- 真实会话 session-99852950 的 team-usage 复验（只核 elapsed）：hunter-a 340.4 s、hunter-b 340.5 s（过滤前 1079.1 s）、hunter-c 250 s、verifier-1 66.3 s；timing total 997.2 s、average 249.3 s、slowest hunter-b 340.5 s。
- 未重启 DSH、未改 profile/运行副本/配置、未提交/未推送（HEAD=origin/main=2fb9b33，用户自行提交的 v7.27；v7.27–v7.29 本地改动未提交）。

### 未验证/限制
- 全量总预算、fix-verify 路由、禁加载 `stm32-workflow`、team-usage 最终收集顺序均为技能文本约定，check-ledger 无法证明模型真的照做；需固定模型在新会话复测。
- team-usage 的 elapsedSec 是执行事件的墙钟跨度（仍含等待/空闲），不是纯推理耗时；当前会话后续续用后的总账约 10.1M，与任务依据的 8.48M 原快照区分记录。

## 2026-12-19 v7.30 验证记录

### 实现核对
- code-review frontmatter description（catalog 加载前可见）明确：纯只读 review 不加载 stm32-workflow，STM32 检查用 references/embedded.md，并保留 stm32-workflow 给 build/flash；stm32-workflow 文件/触发范围未改。
- SKILL 加载纪律增加 prune 后不重载（用已写的 compact checklist），并保留所有 on-demand reference；核心字符 25,999（≤26k）。
- team-usage.js：`reviewBudgetGate(usage)` 默认 `FULL_REVIEW_BUDGET={leadSteps:30,teamTokens:3000000}`，>= 门槛 STOP，缺少 lead.calls/team.totalTokens 也 STOP；CLI `--gate` 输出小 JSON，STOP exit 3。
- divide.md Stage budget gate：第一波 hunter 返回后与任何 verifier/replacement 批次前运行 gate；STOP 后不再 spawn/wait，仅已有 CONFIRMED 编号并报告未覆盖。team-coding 与 code-review Stage3 增修复回合最终 team-usage 和 changed-hunk fix-verify 要求。

### 验证命令与结果
- `npm test --silent` → **tests 136, pass 136, fail 0**（v7.30 review-skill +1、team-usage +2）。
- `npm run check:upstream --silent` → OK exit 0、**0 WARN**。
- 真实 session-e8bfaaea 的 `node team-usage.js --session ... --gate` → `decision: STOP`，`leadSteps: 74`，`teamTokens: 10564610`，reasons 两条，exit code 3；fixture 为 CONTINUE exit 0。
- `git diff --check` → exit 0（CRLF 的 docs/CHANGELOG.md 由既有 .gitattributes whitespace=cr-at-eol 规则处理）。
- 未改 stm32-workflow、profile、运行副本、DSH 配置，未重启 DSH；未改固件工程、既有会话或台账；未提交/推送。

### 未验证/限制
- 新 catalog description 能否阻止模型在加载 code-review 前/同时选择 stm32-workflow、模型是否会在阶段门真正调用 `--gate` 并遵守 STOP，需新会话实测。
- gate 尚无宿主侧自动强制；只有 CLI 返回值与技能文字约定。修复后 diff 复核与最终快照也需真实的新会话验证。

## 2026-12-19 v7.31 验证记录

### 实现核对
- `focus.js` 新增 `installReviewBudgetGuard(ctx, deps, warnOnce)`：独立 `session/event` listener 按 session WeakMap 跟踪 reviewActive/steps/pruneNotice；turn/start 重置，assistant/message +1 步并清除一次性 prune 提示；检测到 code-review skill（tool/ptc-dispatch 或直接 tool-call）时 capture team-usage baseline。
- 新 `ctx.tools.guard` 在 reviewActive 且 30 步或 review 以来团队 token >=3,000,000 时，对 subagent/subagent_fork/wait_agent 返回 STOP 字符串；interrupt_agent 与其他工具不受影响。token 采集失败用步数兜底，guard 自身异常 fail-open 且 warnOnce。
- `coding:review-prune-notice` context（order 124）在 prune 后的下一次请求返回“Do NOT reload … compact checklist/ledger”；assistant/message 后清空。
- `test/focus.test.mjs`：原 guard 数 1→2、listener 数 1→2，progressReminder 关闭后仍保留 1 个 budget listener；新增 3 个 v7.31 场景测试。

### 验证命令与结果
- `npm test --silent` → **tests 139, pass 139, fail 0**（v7.30 136 + focus v7.31 3）。
- `npm run check:upstream --silent` → OK exit 0、**0 WARN**。
- `git diff --check` → exit 0。
- 历史回放（用 focus.apply + 实际 session event 流，未调用模型）：允许 7 个 step≤24 调用（hunter×3、wait×4）；拒绝 4 个 step45–47 调用（seq503/505 verifier ×2、seq513/523 wait ×2），interrupt_agent 未被拦。

### 未验证/限制
- 尚未在真实活跃 Coding 会话里验证 guard（当前 DSH 仍运行加载前版本，需重启/新会话）；历史回放仅为事件序列推演。
- team usage 增量依赖 session.id → team-usage 的本地日志读取；读不到时只按步数硬拦，3M token 条件不能生效。guard 是同步文件读取，尚未测极端大日志下的延迟。

## 2026-12-19 v7.32–v7.34 验证记录

### 实现核对
- work-state.js：纯 fold（applyWorkEvent）、parseWorkStateMarker、mergeSemantic、invalidateFile、recordRead、renderWorkState（≤1500 字符）、workStateView、phaseOutputTarget；JSON-safe，无关事件返回同引用。
- index.js：注册 codingWorkState 投影（stateVersion 1，assertWorkState 校验）+ 宿主级 coding:work-state context（ctx.get('systemPrompt') 可选，headless 跳过）；renderWorkState 非 active 返回 ''。
- check-ledger.mjs：ROUTES 增 single；single 分支允许任意规模、禁 hunters/verifiers、spawn 计数=0，通用 triage/coverage/findings/guards 门禁仍适用。
- team-usage.js：collectTeamUsageCached（TTL Map 缓存，>64 逐出最旧）+ clearTeamUsageCache；focus.js 默认采集改用缓存（deps seam 仍可覆盖）。
- skills/code-implement/SKILL.md：7 阶段工作流 + 单 Agent 默认 + team-coding 判据 + 修后重收用量；frontmatter 合规。
- references/work-state.md、references/handoff.md：工作状态与交接指引。

### 验证命令与结果
- `npm test --silent` → **tests 161, pass 161, fail 0**。
- `npm run check:upstream --silent` → OK exit 0、**0 WARN**。
- `git diff --check` → exit 0。
- 压缩回放一致性：codingWorkState checkpoint+suffix replay === full replay（plugin.test）；eval L1 跨 turn/压缩保留 goal/constraints。
- single 路由：20 文件单 Agent + 完整门禁 checkLedger ok=true（eval C1 + check-ledger.test）。

### 未验证/限制
- 全部为离线确定性测试；未做真实模型新会话重跑。20 文件/25 步/2M、修改/15 步/1M 是实测目标而非已达成结果。
- work-state 语义字段需模型主动发标记块；未验证模型在真实长任务中的遵守率。
- 缓存 TTL 内总数略滞后；超大日志同步读取延迟未实测。

## 2026-12-19 v7.35 验证记录

### 实现核对
- index.js: inject 加 systemPrompt；apply 用 ctx.systemPrompt ?? ctx.get('systemPrompt') 注册 coding:work-state context。plugin 测试断言 inject 与 active 后 context 渲染 `[coding work-state] phase=review`。
- work-state.js: PTC skill dispatch 同步 phase；recordRead 以 (offset,limit) 计算 start/end、按范围重叠判 duplicateReads，写入后旧 range 失效；work-state.test 覆盖分块读/重叠读。
- focus.js: 累加本轮 lead tokens；SINGLE_REVIEW_BUDGET 25/2M；context `coding:single-review-budget`；guard 到阈值拒绝 read/grep/glob/read_image，write/pwsh/interrupt 放行。
- SKILL: 内联 ```work-state``` JSON 示例、team token mandatory for divide and single、single 修后重收；code-implement 加 fix-verify 路径与 Snapshot BEFORE editing 规则。

### 验证命令与结果
- `npm test --silent` → **tests 168, pass 168, fail 0**。
- `npm run check:upstream --silent` → OK exit 0、**0 WARN**。
- `git diff --check` → exit 0。

### 未验证/限制
- 新会话真实模型实测尚未做：systemPrompt 注入是否生效、single 预算门实际收敛、模型是否照内联语法发 work-state marker，需下一轮确认。

## 2026-12-19 v7.36 验证记录

### 实现核对
- focus.js state 增加 edited/teamUsageCollected/teamUsagePending/fixVerifyPending/wrapAtStep；session/event 用 toolCallsOf 识别 pwsh 的 team-usage 命令、write/edit/apply_patch 与 skill code-review；turn/end 置 pending。
- 新 context：`coding:team-usage-required`(order126) 与 `coding:fix-verify-required`(order127)，调用/加载对应动作后为空。
- SINGLE_REVIEW_BUDGET 增 wrapUpSteps=3；guard 在 25 步/2M 后：exploration 拒、write/pwsh 限 3 步；超过 25+3 步后除 interrupt_agent 外全拒；context 显示 used/remaining/exhausted。

### 验证命令与结果
- `npm test --silent` → **tests 170, pass 170, fail 0**。
- `npm run check:upstream --silent` → OK exit 0、**0 WARN**。
- `git diff --check` → exit 0。
- focus.test：25 步 exploration 拒、+3 步 write 可、第29步除 interrupt 全拒；缺 team-usage → pending context → 执行后清；edit turn → fix-verify context → 加载 code-review 后清。

### 未验证
- 均为离线单测；需真实新会话证实 context 会改变模型行为（上轮 team-usage 0 次正是文字不够）。

## 2026-12-19 v7.37 验证记录

### 实现核对
- work-state.js `assistantReasoning()`；applyWorkEvent 先 parse visible text 再 fallback reasoning（text 优先）。
- focus.js 新增 visibleTextOf / isScratchReviewPath / isSourceEditCall；gate 标志 + gatesPending；三个新 context（review-gates-required order128、team-tokens-line-required order129）；fixVerifyPending 在 source edit 事件立即置位；team-usage 命令置 teamTokensReportPending。

### 验证命令与结果
- `npm test --silent` → **tests 174, pass 174, fail 0**。
- `npm run check:upstream --silent` → OK exit 0、**0 WARN**。
- `git diff --check` → exit 0。
- focus.test：缺三 gate→列出→逐个运行→清；scratch write 不触发 fix-verify，source edit 立即触发、加载 code-review 清；team-usage→提示 team tokens→报告文本后清。
- work-state.test：reasoning marker 被解析；visible text marker 优先。

### 未验证
- 真实新会话仍未跑；v7.37 四项都是离线可测的状态机/解析变化，需要下一轮确认模型是否真的补齐 gates 与报告 team-tokens 行。

## 2026-12-19 v7.38 验证记录

### 实现核对
- focus.js：scriptTextOf/isScriptTool/resultTextOf/codingSkillOf/isDiffReviewCall/missingObligations；state 增 implementActive、fixVerifyEvidence、gateLedgerCmd/gateLedgerPassed、gateQuotesCmd/gateQuotesPassed、eventSeq；guard 按回合类型选 SINGLE_REVIEW_BUDGET/IMPLEMENT_BUDGET，义务未完成时同时拒 spawn/wait；新 context coding:implement-budget(130)；review-gates-required 文案要求通过输出。
- team-usage.js：新增 IMPLEMENT_BUDGET（15 步 / 1.5M / wrapUpSteps 3）。

### 验证命令与结果
- `npm test --silent` → **tests 177, pass 177, fail 0**。
- `npm run check:upstream --silent` → OK exit 0、**0 WARN**。
- `git diff --check` → exit 0。
- focus.test（29）：run_code 内脚本被识别；implement 14 步放行、15 步拦探索、+3 步后全拒（interrupt 除外）；编辑后立即提示 fix-verify，加载 skill 不清除、git diff 才清除、再编辑重新置位；门禁需 `ledger: OK` / `summary: N pass, 0 fail` 才清除，FAIL 或有 fail 不清除；收尾期义务未完成时拒绝 spawn/wait 并在耗尽消息中列出。

### 未验证/限制
- 无真实新会话验证；tool guard 不能阻止回合结束，只能限制收尾窗口并要求披露。
- 结果判定依赖 tool/result 文本与 eventSeq 顺序，存在读取脚本源码造成误判的残余风险。

## 2026-12-19 v7.39 验证记录

### 实现核对
- focus.js：删除 isCodeReviewSkillEvent（0 引用）；新增 INVOCATION_HEAD/invokesScript；isDiffReviewCall 限定 isScriptTool 且 git diff 边界不含引号；四个脚本检测改用 invokesScript；ledger 通过正则收紧为 `ledger: OK (findings <数字>`。

### 验证命令与结果
- 回归测试先失败后通过：修复前 `tests 32 / pass 29 / fail 3`（v7.39 三条），修复后 `tests 32 / pass 32`。
- `npm test --silent` → **tests 180, pass 180, fail 0**。
- `npm run check:upstream --silent` → OK exit 0、**0 WARN**。
- `git diff --check` → exit 0。
- 覆盖：apply_patch 正文含 git diff/check-ledger.mjs 不清除 fix-verify；读到含 `ledger: OK (findings ${...})` 的源码不算通过；Select-String/Get-Content 提及脚本不算执行，node/npx 调用才算。

### 未验证/限制
- 无真实新会话验证；`pnpm exec` 等调用形状未覆盖。

## 2026-12-19 v7.40 验证记录

### 实现核对
- tool-policy.js：ALLOW_TOOLS 含 sessions_list/read/search（29 项，无重复）；LEGACY_DENY_TOOLS 不含三者（66 项），仍含 session_send_message。
- focus.test：deny 断言列表移除 sessions_read；长度断言 29；新增三者在白名单/不在拒绝列表、session_send_message 仍拒。
- surface.json / compatibility.json 未改。

### 验证命令与结果
- `node --test test/focus.test.mjs` → 32/32。
- `npm run check:upstream --silent` → `upstream contract: OK (verifiedUpstream 0.3.0-rc.4; ... allow 29; hidden 1; expected visible (win) 25; ...)`，0 WARN。
- `npm test --silent` 全量通过；`git diff --check` → exit 0。

### 未验证/限制
- 未在真实 Coding 会话中确认三工具可见；契约不覆盖这三个工具的可见性。

## 2026-12-21 v7.41 验证记录（fix/ptc-registry-fail-closed 合入 + 阻塞项修复）

### 审查证据
- 远程分支固定点 9a902a86…、12 文件 +425/−75、20 commits；`git apply --check` 在本地 main(fe0eba4) 干净应用。
- 修复前在内存中应用分支 diff 实测：`renderWorkState` 输出 1500 字符且以 `…` 结尾，`UNTRUSTED_WORK_STATE_JSON` 后 `JSON.parse` 报 `Unterminated string in JSON at position 1265`；handoff 经 mergeSemantic 后仅剩 summary/files/invariants。

### 修复内容核对
- work-state.js：renderWorkState 对结构化 reported 逐项缩减而非 clip JSON；handoff 渲染与归一化保留 findings/files/locations/invariants/checks/risks；未知名仍丢弃。
- team-usage.js：parseEvents 仅 tailing fragment 无换行时忽略解析失败，完整坏行仍抛出。
- package.json test 脚本为 `node --test --test-isolation=none`；.github/workflows/test.yml node-version 24。README 与脚本一致。

### 验证命令与结果
- `npm test --silent` → **tests 196, pass 195, fail 0, skipped 1**（skip：symlink creation not permitted in this environment，Windows 沙箱 EPERM）。
- `npm run check:upstream --silent` → OK exit 0、0 WARN。
- `git diff --check` → exit 0。

### 未验证/限制
- 未在 GitHub Actions 跑 workflow（未推送）。
- 本地 Git 仍无 fix/ptc-registry-fail-closed ref；工作树为 main + 分支 diff + 修复（未 commit）。

- CI 首轮（93f78e8，run 50721224277）在 Node 24 的 “Run test suite” 失败：`ERR_UNSUPPORTED_DIR_IMPORT` — `test/` 目录参数在 Node 24 不被接受；改 `node --test --test-isolation=none`（默认发现）后本地 196（195 pass / 1 skip）通过，已重推。

## 2026-12-23 v7.42 验证记录（残差式 work-state 修正）

### 依据
- 读取 session-e07d792e-1805-4674-b15f-1b07f766809a 的原始日志（zstd 解压）：68 次 runtime-context 快照、67 次含 coding:work-state，平均约 2564 字符；work-state 文本变化 30 次，其中 17 次只是计数器 +1（14 次 stagnation、3 次 duplicateReads）。
- DSH 把所有 systemPrompt.context 拼成一个快照，任一文本变化都会整段重发；这些 +1 会白白重发整个快照。

### 变更核对
- work-state.js 新增 residualBucket；stagnation / duplicateReads 行改成分桶下界文案（≥4/≥8…；≥1/≥2/≥4…）；其它字段未动。

### 验证命令与结果
- `npm test --silent` → **tests 199, pass 198, fail 0, skipped 1**（skip：symlink creation not permitted in this environment，Windows 沙箱 EPERM）。
- `npm run check:upstream --silent` → OK exit 0、0 WARN。
- `git diff --check` → exit 0。
- 重放：按新分桶规则替换旧快照中的计数后，work-state 文本变化 30 → 15 次，重发快照字符 56,648 → 30,447（−26,201，−46.3%）。

### 未验证/限制
- 重放是文本级模拟（用 residualBucket 处理旧快照文本），不是新会话的端到端实测。
- 未重启 DSH、未 commit/push。

## 2026-12-23 v7.43 验证记录（内置 grill-me 任务卡式技能）

### 依据
- 用户截图：grill-me（仅用户 · A relentless interview to sharpen a plan or design.）；原文件 `~/.dsh/skills/grill-me/SKILL.md` frontmatter 含 `disable-model-invocation: true`，正文指向 grilling。
- 真实 Coding 会话 session-e07d792e 的 skill-catalog：含 grilling，不含 grill-me（仅用户技能不进模型目录）。
- DSH `ask_user_question` 参数：questions[{id, question, header, options[{label, description}], multi_select?}]；Coding 预设 allow 名单含 ask_user_question，禁 task/ui_card。

### 变更核对
- 新增 `skills/grill-me/SKILL.md`（仅用户；任务卡格式；ask_user_question 发卡）与 `test/grill-me.test.mjs`（2 条）。
- 预设 `skill-filesystem.customSkillDirs` 已包含 dsh-coding-token/skills，package.json files 已含 skills，无需改配置。

### 验证命令与结果
- `node --test --test-isolation=none test/grill-me.test.mjs` → 2 pass。
- `npm test --silent` → tests 201, pass 200, fail 0, skipped 1（skip：symlink 环境）。
- `npm run check:upstream --silent` → OK exit 0、0 WARN。
- `git diff --check` → exit 0。

### 未验证/限制
- 未重启 DSH，未在真实 Coding 会话里点选 grill-me 验证任务卡渲染与回答流。

## 2026-12-23 v7.44 验证记录（预算门 context 文案冻结）

### 依据
- session a5a9f675（Coding，v7.35 时代日志）：31 张 runtime-context 快照，30 次变化；5 张带 `coding:single-review-budget`，文案分别含 lead steps 25/26/27/28/29（后两张含 team tokens）——5 张的差异只有这些实时数字。
- v7.36 的 single-review 文案还带 `(N left)` 倒计时（`focus.js` 旧代码）。

### 变更核对
- focus.js 新增 budgetLimitLabels；`coding:single-review-budget`、`coding:implement-budget` 的 reasons 用阈值标签，去掉 (N left)；guard 文案未动。

### 验证命令与结果
- `node --test --test-isolation=none test/focus.test.mjs` → 37 pass。
- `npm test --silent` → tests 203, pass 202, fail 0, skipped 1（skip：symlink 环境）。
- `npm run check:upstream --silent` → OK exit 0、0 WARN。
- `git diff --check` → exit 0。
- 重放：把 5 张预算文案按阈值标签归一化后，快照变化 30→27；被消掉的快照 seq 294/306/334，共 5,393 字符。

### 未验证/限制
- 文本级重放估算，不是新会话端到端实测。

## 2026-12-23 v7.45 验证记录（审查质量缺口修复）

### 依据
- f9959fd5（26 步）与 b6c59d5f（29 步）的 work-state updates 均为 0；b6c59d5f 称 syscalls.c/sysmem.c 参与编译但 Makefile C_SOURCES 没有它们（mtime 12-19 未变）；25 步预算门在门禁前触发，需 wrap-up 补跑。

### 变更核对
- triage.mjs：findMakefile/parseCSources/buildCoverage；analyze 返回 buildCoverage；formatReport section F。
- SKILL.md：F 处置 + work-state 强制（mandatory from v7.45）；SKILL 长度 26644 ≤ 27000（cap 26k→27k）。
- focus.js：SINGLE_REVIEW_WARN_STEPS=20，20–24 步 warning，25 步 reached；warning 文案固定。

### 验证命令与结果
- `node --test --test-isolation=none test/triage.test.mjs` → 12 pass；`test/focus.test.mjs` → 38 pass；`test/review-skill.test.mjs` → 14 pass。
- `npm test --silent` → tests 208, pass 207, fail 0, skipped 1（skip：symlink 环境）。
- `npm run check:upstream --silent` → OK exit 0、0 WARN。
- `git diff --check` → exit 0。
- motor_control 试跑 triage → buildCoverage `{ makefile: 'motor_control/Makefile', listed: 19, notBuilt: ['Src/main_v1.c','Src/syscalls.c','Src/sysmem.c'] }`。

### 未验证/限制
- 未重启 DSH；模型行为（20 步提前收尾、写 work-state）需新会话实测。

## 2026-12-23 v7.46 验证记录（prune 死锁修复）

### 依据
- session-14a17163：step1 `inspect(s.content)` 42,122 字符 → seq26 prune 10,015 token；step2 reasoning 说 “I haven't written anything”；之后无 triage/门禁、work-state 0。

### 变更核对
- PRUNE_RELOAD_NOTICE 两分支（已写 checklist→不重载；未写→重载一次并立刻写 checklist）；work-state pruned 行同样两分支；SKILL loading discipline 加“加载后先写 checklist”。

### 验证命令与结果
- `node --test --test-isolation=none test/focus.test.mjs test/review-skill.test.mjs` → 53 pass。
- `npm test --silent` → tests 209, pass 208, fail 0, skipped 1。
- `npm run check:upstream --silent` → OK exit 0。
- `git diff --check` → exit 0；SKILL 长度 26836 ≤ 27000。

### 未验证/限制
- 未重启 DSH；模型行为需新会话实测。

## 2026-12-23 v7.47 验证记录（缓存导向：reasoning 纪律 + 不整段 inspect）

### 依据
- session-14a17163 未命中 117,904：冷启动 11,383、前轮输出 25,695、新工具结果 80,826。step21 reasoning 48,124 字符→14,706 输出→step22 15,931 新输入。

### 变更核对
- persona（coding-static.json）加 “Never draft the final report inside reasoning”；SKILL 加 **Reasoning/output hygiene (v7.47)** 与不整段 inspect 规则；compatibility staticCoding 哈希同步；上限 persona 4700、SKILL 28000 测试同步。

### 验证命令与结果
- `node --test --test-isolation=none test/review-skill.test.mjs` → 15 pass；`test/focus.test.mjs` → 39 pass。
- `npm test --silent` → tests 210, pass 209, fail 0, skipped 1。
- `npm run check:upstream --silent` → OK exit 0。
- `git diff --check` → exit 0。

### 未验证/限制
- prompt 级改动未在真实新会话量测缓存命中变化。

## 2026-12-23 v7.48 验证记录（结果卡式结论排版）

### 依据
- 用户要求把 session-98739e10 的结论排版改成 Deep PTC 式；Coding 无 ui_card，改用 Markdown 结果卡。

### 验证命令与结果
- `node --test --test-isolation=none test/review-skill.test.mjs` → 16 pass（含 v7.48 新用例）。
- `npm test --silent` → tests 211, pass 210, fail 0, skipped 1。
- `npm run check:upstream --silent` → OK exit 0；`git diff --check` → exit 0。

### 未验证/限制
- 未重启 DSH；新格式需新会话实测。

## 2026-12-23 v7.49 验证记录（P1/P2/P3 修复）

### 验证命令与结果
- `node --test --test-isolation=none test/focus.test.mjs` → 41 pass（含 v7.49 2 条：output-bloat 触发/清除/非 review；token 75% 预警冻结 → 2M reached）。
- `node --test --test-isolation=none test/triage.test.mjs` → 13 pass（含 v7.49 --makefile 用例）。
- `npm test --silent` → tests 216, pass 215, fail 0, skipped 1。
- `npm run check:upstream --silent` → OK exit 0；`git diff --check` → exit 0。

### 未验证/限制
- 未重启 DSH；新机械提醒在真实会话中的效果未验。

## 2026-12-23 v7.50 验证记录（team-usage single 路由 + implement uncached 预算）

### 验证命令与结果
- `node --test --test-isolation=none test/focus.test.mjs` → 42 pass（含 v7.50 implement uncached 用例）。
- `node --test --test-isolation=none test/team-usage.test.mjs` → 13 tests（12 pass / 1 skip）。
- `npm test --silent` → tests 217, pass 216, fail 0, skipped 1。
- `npm run check:upstream --silent` → OK exit 0；`git diff --check` → exit 0。
- 数据核对：e3896d91 turn2 cacheRead 1,930,752，uncached=input 28,517 + output 7,221 = 35,738。

### 未验证/限制
- 未重启 DSH，未在真实会话验 `--workspace --recent` 是否选到正确 single session。

## 2026-12-23 v7.51 验证记录（work-state 缺失提醒 + apply_patch 单行 hunk 规则）

### 验证命令与结果
- `node --test --test-isolation=none test/focus.test.mjs` → 44 pass（含 2 条 v7.51：缺失提醒出现/消失、marker text/reasoning/非法；hunk 提示一次性）。
- `node --test --test-isolation=none test/review-skill.test.mjs` → 19 pass（含 SKILL 单行 hunk 断言）。
- `npm test --silent` → tests 220, pass 219, fail 0, skipped 1。
- `npm run check:upstream --silent` → OK exit 0；`git diff --check` → exit 0。
- 固件只读证据（未重编）：rebuild.log `compile_failures=0` / `LINK_EXIT=0`；`001.map` 含 `Reset_Handler`、`startup.o`、`syscalls.o`、`sysmem.o`；`motor_control/Makefile` 的 OBJECTS 含 `ASM_SOURCES`。
- 事件重放（非新模型回合）：e3896d91 的 `work-state-missing` 在 turn1 seq61、turn2 seq402 出现；seq507 FS_PATCH_MISMATCH 后 `patch-hunk-mismatch` 出现。turn3 没重载 skill，per-turn 范围不触发；旧模型在提醒持续时仍未写 block，行为是否纠正未验。

### 未验证/限制
- 未重启 DSH；新 context 在真实会话的效果未验。
- 未重新编译/烧录；固件仅核对既有日志与 makefile。

## 2026-12-23 v7.52 验证记录（跨 turn work-state + 快照/fix-verify 硬门 + skill/build/usage 六项）

### 验证命令与结果
- `node --test --test-isolation=none test/focus.test.mjs` → 49 pass（含 5 条 v7.52：跨 turn work-state、快照 guard 与放行、turn-stopping steer 与 cap、skill 重载许可、build exit 与 team-usage stale）。
- `node --test --test-isolation=none test/review-skill.test.mjs` → 20 pass（SKILL 长度 ≤28000 实测 27853）。
- `npm test --silent` → tests 226, pass 225, fail 0, skipped 1。
- `npm run check:upstream --silent` → OK exit 0；`git diff --check` → exit 0。
- 端到端状态机模拟（guard 在 dispatch 前调用）：6/6 步骤符合预期（未快照删除拒、快照后放行、缺验证收尾 steer、补齐后放行）。
- 既有回归：v7.50 / v7.51 测试全部保留未改，0 放宽。

### 未验证/限制
- 未重启 DSH；guard / turn-stopping steer 在真实 Coding 会话中的触发未实测。
- `motor_control` 构建脚本未修改（未动固件，未烧录）。

## 2026-12-23 v7.53 验证记录（v7.52 门误伤根因修复）

### 验证命令与结果
- focus.test → 53 pass；work-state.test → 24 pass；review-skill.test → 21 pass。
- `npm test --silent` → tests 232, pass 231, fail 0, skipped 1（exit 0）。
- `npm run check:upstream --silent` → OK exit 0；`git diff --check` → exit 0。
- `session-cb8bdc8c` 历史事件回放（只读、非新模型回合）：
  - 原 5 个 steer 点 [387, 582, 600, 817, 834] 下新钩子决策依次为 [false, true(仅 diff review), false, true(仅 diff review), false]。
  - 整场 `buildExitNonZero` 变化次数 = 0。
  - work-state 投影 `updates=4`、`facts=3`（原代码为 0）。
- 临时文件 `.review-skill.md`：删除前确认与当前 SKILL 正文前 27,453 字符 100% 相同，已删除，`Test-Path` = False。

### 未验证/限制
- 未重启 DSH；自定义 `source.kind='coding-focus'` 的 steer 在真实会话中的落盘、标题忽略与 UI 紧凑行未实测。
- 固件目录 `motor_control` / `D:\ST32_MX\000` 源码均未改动。

## 2026-12-23 v7.54 验证记录（账本归属绑定与 SKILL 防误报）

### 验证命令与结果
- focus.test → 56 pass；check-ledger.test → 32 pass；review-skill.test → 22 pass。
- `npm test --silent` → tests 237, pass 236, fail 0, skipped 1（exit 0）。
- `npm run check:upstream --silent` → OK exit 0；`git diff --check` → exit 0（修复了 evidence.md 末尾空行后复跑归零）。
- `SKILL.md` 文件总长 27,991 ≤ 28,000（未改长度断言）。

### 未验证/限制
- 未重启 DSH；新绑定与参考读取规则未在真实会话实测。
- 路径比较为字符串规范化，未做 realpath。

## 2026-12-23 v7.55 验证记录（防纯进度文字结束未完成审查）

### 验证命令与结果
- focus.test → 58 pass（新增 v7.55 两条）。
- `npm test --silent` → tests 239, pass 238, fail 0, skipped 1（exit 0）。
- `npm run check:upstream --silent` → OK exit 0；`git diff --check` → exit 0。
- `.review-skill.md`：删除前与当前 SKILL 正文前 27,528 字符 100% 相同，删除后 `Test-Path` = False。

### 未验证/限制
- 未重启 DSH；提醒措辞与 turn-stopping 兜底未在真实会话实测。

## 2026-12-27 DSH 0.4.0-rc.1 适配验证记录

### 验证命令与结果
- `npm run check:upstream` → OK exit 0：verifiedUpstream 0.4.0-rc.1；static modules 20/114；official tools 72；allow 29；hidden 1；expected visible (win) 25；official sections 19；hidden 7。
- `npm test`（`node --test --test-isolation=none`）→ tests 252, pass 251, fail 0, skipped 1。
- `plugin_manager list_bundles`：`@local/dsh-coding-token` 的 `error.code=incompatible-version` 消失，`rows=[{rowId:'coding-token', moduleName:'dsh-coding-token'}]`。
- `plugin_manager set_bundle(enabled:true)` → `changed:false, application:'restart-required', restartReason:'unmanaged-plugin'`。
- 官方包版本：`@deepseek-ai/dsh` / `dsh-web-app` / `dsh-tool-registry-ptc` = 0.4.0-rc.1；插件 `engines.dsh` = `^0.4.0-rc.1`。

### 未验证/限制
- 未重启用户正在运行的 DSH 主进程，因此新版本插件在当前进程内尚未激活；需用户重启后确认 Coding 会话与界面开关。
- 隔离虚拟 DSH 启动受沙箱限制（`mkdtemp` 到用户家目录 `.dsh-virtual` 被拒），未完成独立实例实测。
