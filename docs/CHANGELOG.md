# 开发与验证记录（CHANGELOG）

## 2026-12-27 v0.3.1（DSH 0.4.0-rc.1 适配）

- `package.json` `engines.dsh` 从 `^0.3.0-rc.2` 升到 `^0.4.0-rc.1`，`peerDependencies` 同步到 `>=0.4.0-rc.1`；修复 0.4.0-rc.1 下 bundle 报 `incompatible-version`（`rows: []`）被整体跳过的问题。
- 上游契约快照刷新到 0.4.0-rc.1：`test/fixtures/upstream/ptc.patch.yml`、`base.cordis.patch.yml`、`surface.json`、`ptc-preset.json` 与 `compatibility.json`（`verifiedUpstream` 0.4.0-rc.1、`observedOn` 2026-12-27、四份 sha256）。
- 官方工具面变化：新增 `session_search` / `session_event_search` / `session_event_trace` / `session_event_read` / `session_trace`、`terminal_*`（6 个）、`change_host`；移除 `ralph`；`todo_write` / `exit_plan_mode` / `list_host` / `cua_run_code` 仍存在。新增工具按正向白名单默认 filtered。
- 官方 ptc 预设变化：新增 `progress-updates` 行；`delegation` 分组与 `workflow-ptc` / `tool-workflow` 行移除，subagent 行移到顶层。`presets/coding-static.json` 按新官方声明重新派生（24 行，继承 `progress-updates`）。
- 官方 prompt 段落：新增 `behavior:progress-updates`，移除 `tool:ralph`；context：`tool-exec-host:current` → `exec-host-policy:current`，新增 `session-environment:other-directories`。
- 客户端 `ctx.inject(['remote', 'remote.commands'])` 迁移到 `['remote', 'remote:commands']`（0.4.0 起关联服务键名用 `:`；旧写法仅过渡兼容）。
- 已核对 0.4.0-rc.1 升级指南：`agent/request-finish`、`agentCarrier`、`agentLoop.create`、`timer`、`llm/types` 等变化本插件均未使用；`conversation.session.panel.section` 等客户端槽位名未变。
- 验证：`npm run check:upstream` OK（verifiedUpstream 0.4.0-rc.1；官方工具 72、段落 19、hidden 7）；`npm test` 252 项 251 过 0 失败 1 跳过；`list_bundles` 中 bundle 不再报 `incompatible-version` 且出现 `coding-token` 行。
- 包版本从 `0.3.0` 升到 `0.3.1`；发布说明见 `docs/RELEASE_NOTES_v0.3.1.md`；Release 资产 `dsh-coding-token-0.3.1.tgz`；`docs/CATALOG_ENTRY_proposed.yml` 的 tarball 指向 `releases/latest/download/dsh-coding-token-0.3.1.tgz`。

## 2026-12-24 v0.3.0（循环检测 loop-check）

- 新增 `loop-check.js`：确定性的循环检测状态机（相同调用重复 / 同文件行区间重叠重读 / 相同错误签名重复 / A-B-A 交替），窗口内有编辑即不触发，命中时向会话上下文注入一行固定事实提示；不打断、不评分、不引入任何模型或权重文件。
- 新增 `loop-check-state.js`：进程内 per-session 显式覆盖表（未操作时跟随预设默认；`/loop-check off` / 面板开关写入显式关闭，`on` 写入显式开启；不写入预设、配置或会话日志）。
- `index.js` 新增 `/loop-check` 命令（`status|on|off|toggle`）；`client.js` 在 Token usage 面板底部新增「循环提醒 loop-check」开关按钮（仅 Coding 预设会话显示，深浅主题均可读）。
- **默认开启**：`presets/coding-static.json` 的 `coding-focus` 行显式 `loopCheck: true`，动态派生预设同样带出；每个会话仍可单独关闭/再开启，显式覆盖优先于预设默认。
- 包版本从 `0.2.0` 升到 `0.3.0`；发布说明见 `docs/RELEASE_NOTES_v0.3.0.md`。
- 实测：受控集 23,660 窗口 0 误报；真实 303 会话仅 27% 会触发、均值 0.48 次/会话；触发点后 86% 的情况下模型确实没有继续改代码。


> 本文件保留 `dsh-coding-token` 自 v2 起的开发日志、版本改动与验证记录，供维护与评测参考；面向使用者的说明见 [README](../README.md)。

## 2026-12-16 优化（v2）

依据 875ace6b 的用量分析，Coding 预设做了三件事（都只在 coding 预设 scope 生效，不影响其它预设）：

1. **工具可见性收窄**（`focus.js`）：`ctx.tools.restrict({ deny })` 屏蔽 65 个宿主级工具（stm32_*、cg/stg/lingshu、timeline_*、cua、serial_*、ui_card、sessions_*、history_* 等）；预设自带 22 个 coding 工具不受影响。PTC SDK 从 140,955 字符（35.2k token）降到 28,307 字符（真实 profile 实测）。
2. **宿主大段提示置空**（`focus.js`）：在 preset scope 用空文本覆盖 `agent-team-playbook`、`timeline:planning`、`ui:deliverable-file-references`、`app:web-surface`、`context:file-reference`、`harness:source`；`computer-use:dsh-cua` 在 per-agent scope 注册（更近，覆盖不掉），改为 `system-prompt/assemble` 事件里过滤。
3. **Persona 输出预算**：单步 1–2k 输出 token、结论先行、推理从简、禁止复述旧步骤、工具参数用 diff/路径+行号、长文写文件只回摘要。

实测（真实 profile，重启前冒烟会话 42868ab6）：systemTokens 44,731 → 12,437（−72%），tools:sdk 140,955 → 28,307 字符，宿主工具从 SDK 消失，模型正常回复 OK。隔离虚拟 DSH 亦验证：standard 会话仍看到探针工具和 cua/timeline 段，coding 看不到。重启 DSH 后（冒烟会话 20472758）：cua 段过滤生效，systemTokens **8,199**（较原 −82%），inputTokens 9,730，模型正常回 OK；`cua_run_code` 属 per-agent 工具仍留在 SDK。

## 2026-12-16 再优化（v3，按两会话对比结论）

对比 80d48804（deep-ptc）与 64df67b3（coding，MiniMax-M3.1-Flash/max）后发现：Coding 单次调用更省（systemTokens 63,925→9,763、每响应 total −40.8%），但响应数 73 vs 22 使总 token 达 1.97 倍、耗时约 1.8 倍；`1-2k` 输出预算只是软约束（30/73 步 >2k、最大 12,601，90% 输出是 reasoning）；还派出了一个无果的后台子 agent。据此做 v3：

1. **硬输出上限**（`focus.js`）：新增 `agent/request` 监听，对 Coding 预设发出的每个模型请求把 `maxTokens` 钳制到 `maxOutputTokens`（`coding-focus` 配置项，默认 16,384；低于上限的原值保留、缺失则补上限）。不改 provider/model/reasoningEffort。DSH 对命中上限的响应给出合法结束 `max-tokens`，不会无限生成。参照观测：两会话单步最大 13,097 与 12,601 token，16,384 不会截断当时任何正常步骤，但把默认 128,000 的极端上限压到 1/8。
2. **Persona 范围阀门**：先答问题；一旦能得到可靠结论就停下，不再扩边。全量重编/链接、穷举扫描、生成/删除产物、长验证链等都是 opt-in——除非用户明确要求，否则先说明要做什么、为什么或直接询问；可把额外验证作为下一步选项提出；优先做一次定向检查，不重复已回答问题的命令。
3. **子 agent 纪律**（v3；v4 已按用户要求放宽为按需派发，见下节）：仅对真正广而独立的工作才派子 agent（小审查不要派）；派了要追踪到完成再给最终答复；失败/被停止时要说明未覆盖部分（或就地快速补查），不留悬空的后台子 agent。
4. **工具调用稳健性**：传齐必填参数、保证生成代码语法有效；工具报错先读错误信息修正，不盲目重试。
5. **结构化评审保留并明确**：结论先行 → 按严重度列 finding（path:line、证据、具体修法）→ 优先处理顺序 → 值得保留的优点 → 未验证项；不要长论文。
6. **打开 `interrupt_agent`**：移除 `tool-subagent-control` 的 `interrupt: false`，Coding 可以主动停掉失控/无果的子 agent。

测试：`node --test --test-isolation=none test/` 30/30 通过（新增 agent/request 上限与配置回退用例）。虚拟 DSH 实测：Coding 会话的 request/header `config.maxTokens=16384`（默认 128000）、persona 含 Scope gate、SDK 出现 `interrupt_agent` 且无 stm32_/cua 段、模型正常回 OK；干净环境 systemTokens 7,722（v2 为 7,381，因 persona 变长约 +341）。**真实 profile 的 v3 需重启 DSH 后生效**（热重载返回 restart-required/unmanaged-plugin）。

## 2026-12-16 v4：按需派发子 agent

按用户要求放宽子 agent 政策（v3 的「Subagents are opt-in / 小审查不要派」已移除）。新的 persona 段落：

- **Delegate on demand**：`subagent` / `subagent_fork` 可按需使用——独立的并行调查、大范围检索/审查、可拆分的子任务都可以派，不需要每次等用户发话；给每个子 agent 紧凑 brief 与明确交付物，主线程同时做不重叠的工作。
- **Close the loop**：每个子 agent 都要追踪（`list_agents` / `wait_agent`）到完成再给最终答复，并核验关键结果；失败/被停止时说明未覆盖部分，必要时就地快速补查；跑偏的 child 可用 `interrupt_agent` 停止。

其余 v3 改动（硬输出上限 16,384、Scope gate、工具错误处理、结构化评审、开启 interrupt_agent）保留。测试 30/30。

虚拟 DSH 实测：Coding 描述含「按需子 agent」；新 Coding 会话 persona 含 Delegate on demand / without waiting for the user to ask / Close the loop，SDK 同时有 `subagent`、`subagent_fork`、`interrupt_agent`，maxTokens 仍为 16384，模型正常回 OK；systemTokens 7,795。**真实 profile 的 v4 需重启 DSH 后生效**。

## 2026-12-16 v5：借鉴 pstack/skills（poteto/plugins）

研究了 https://github.com/poteto/plugins/tree/main/pstack/skills —— 34 个技能：`poteto-mode` 主入口（15 个 playbook + 内联原则索引）、一组 `principle-*`（Laziness、Guard the Context Window、Prove It Works、Never Block on the Human、Fix Root Causes、Sequence Work into Verifiable Units、Boundary Discipline 等）、以及 `how`/`why`/`architect`/`arena`/`interrogate`/`tdd`/`unslop`/`show-me-your-work`/`reflect` 等。

**采纳进 Coding 预设的内容**（写入 persona 的 Principles + Working method）：
- Guard the context window → 选择性阅读；大块读取、大范围检索、独立模块/独立审查都尽量并行交给子 agent（`subagent`/`subagent_fork`，不用等用户发话），主线程只留带证据的摘要；追踪子 agent 到完成，**核验其真实产物而不是自述**；失败要说清未覆盖部分或用 `interrupt_agent` 停掉。
- Prove it works → 验证真实产物（跑测试、读实际值、走真实路径），不用代理指标或「能编译」代替；明确区分已验证与推断。
- Laziness protocol → 删除优先、最小 diff、层级扁平、不做投机抽象、不给症状加 guard；不必要不改无关代码，产生的临时文件要清理。
- Fix root causes → 先复现，追到根因，检查同类模式后修在根因处。
- Sequence work into verifiable units → 多步改动拆成每步有检查的小单元，过了检查再推进。
- Never block on the human + Autonomy → 可逆工作（读、改代码、在 workspace 临时目录跑测试/构建）直接做，不请示；只对不可逆/对外动作（删用户数据、force-push、发消息）暂停确认。回答所问，能得到可靠结论就收尾；优先用能证明结论的最小检查，全量重编/链接只在确实需要或用户要求时做并说明。
- Show me your work（轻量版） → 多步任务每 4–6 次工具调用或阶段完成时给一句用户语言的进度；约 10 次工具调用仍无结果先报中期发现与剩余工作。
- 保留结构化评审（Investigation playbook）：结论先行 → 按严重度列 finding（path:line、证据、具体修法）→ 优先级/值得保留的优点 → 未验证项。
- 上调硬上限 16,384 → **32,768**（`focus.js` 默认 + `coding-focus` config）：上一轮 875884a8 用 MiniMax-M3.1-Flash/max 连续两次把 16,384 全花在 reasoning 上并被 `max-tokens` 截断（浪费 32,768 output、要两次「继续」+换模型）。32,768 是默认 128,000 的 1/4，给长推理留余量；persona 也明确被截断时从断点继续。

**没有照搬的部分及原因**：`poteto-mode` 的 `/` 路由与 15 个 playbook 原文（DSH 没有对应 slash-playbook 机制，全文放进常驻 persona 太贵）；多模型编排 `/arena` `/interrogate` `/setup-pstack` 与模型角色映射（依赖 Cursor 的模型配置，超出本 bundle）；`/why` 的 MCP/issue tracker 集成、`/automate-me` `/reflect` 的 Cursor transcript 挖掘；`/show-me-your-work` 的 TSV 决策日志文件（先用轻量内联进度，若长自主任务需要再考虑落盘）；`typescript-best-practices`（语言特定）；全部 34 个技能目录（会让 skill catalog 变大、违背省 token 目标）。

测试：`node --test --test-isolation=none test/` 30/30 通过（focus 测试更新为 pstack 原则关键词、32,768 上限与配置断言）。

虚拟 DSH 实测：Coding 描述为 pstack 风格新版；新 Coding 会话 persona 3,894 字符命中全部新原则与 32,768 说明；request header `config.maxTokens=32768`（v4 为 16384）；SDK 仍含 subagent / subagent_fork / interrupt_agent，无 cua/stm32；模型正常回 OK；systemTokens 7,923（v4 7,795，+128）。**真实 profile 的 v5 需重启 DSH 后生效**。

## 2026-12-16 v6：运行时进度提醒

v5 的 persona 已要求「每 4–6 次工具调用给一句进度」，但实测两个 Coding 会话（b45c5c0a 19 响应、6b85d7d4 39 响应）仍是全程零进度、最后才给一条完整答复（后者静默约 14 分钟）；同期 deep-ptc 会话（6b1c50e8）却有 13 条进度。deep-ptc 的做法是运行时的 `lib/context/progress.mjs`：监听 `session/event`，统计连续无可见文本的工具步，达到阈值后通过动态 runtime context 给模型一句提醒。v6 在 `focus.js` 里做了独立、同思路的轻量实现（只在 Coding 预设 scope 生效）：

- 监听 `session/event`：`turn/start`/`turn/end` 清空状态；`assistant/message` 含非空 `text` 块 → `{ silent: 0, spoke: true }`；否则只含 `tool-call` 块 → `silent = min(quietSteps, silent + 1)`（纯 reasoning 消息不计数）。
- 注册 `systemPrompt.context({ name: 'coding:progress-reminder', order: 123, text })`：当该会话 `silent >= quietSteps` 时返回一句提醒，否则返回空字符串（不进入上下文）。两种措辞：本轮还没说过话 → 提示先告诉用户在做什么/为什么；本轮已说过话 → 提示连续 N 个工具步没有可见文本，下一次工具调用前先说发现了什么/接下来做什么。均要求「用用户语言一句话、简短」并「尊重用户明确的安静请求」。
- 阈值默认 **5**；`coding-focus` 配置支持 `progressEverySteps: <正整数>` 与 `progressReminder: false`（关闭提醒，不注册监听/上下文）。
- persona 同步加了一句：运行时在 5 个静默工具步后的提醒是发送一行进度更新的信号，并尊重明确的安静要求。

测试：`node --test --test-isolation=none test/` → **34/34**（新增 4 个进度提醒用例：阈值触发、说话后的措辞与重置、turn 边界/空文本忽略、阈值可配与关闭）。

虚拟 DSH 实测：把副本阈值调成 1 后，首个仅工具调用的 assistant 消息之后，日志中自动出现一条带『You started this turn with 1 tool steps and no visible text…』的 runtime-context 用户消息（注入 1 次），模型继续执行未被打断；无工具 Coding 会话正常完成回 OK。测试中模型读取文件那步因虚拟环境已知的 windows-acl 沙箱限制失败（非提醒导致）。**真实 profile 的 v6 需重启 DSH 后生效**（v5 仍在当前进程里）。

## 2026-12-17 v7：禁止以通过换正确（反暗伤护栏）

针对「agent 为了让代码跑起来而把 bug 藏起来、留下暗伤」的担忧，persona 新增三组护栏（纯文本、零代码，focus.js 运行参数未动）：

1. **No silent success（负面清单 + 例外申报）**：禁止「以通过换正确」——吞异常/空 catch、删除或放宽断言、跳过测试、桩/no-op 路径、静默降级、用 sleep/重试/调超时掩盖症状。确需保留的 catch 必须申报三要素：捕什么、为何不能上抛、失败后的行为。修的是行为，不是让报错消失。
2. **红→绿协议（并入 Prove it works）**：修 bug 必须先有一个在旧代码上失败、在新代码上通过的检查，并两者都展示；新写的测试做一次反向自检——把实现故意改错，测试必须变红，否则它什么也证明不了。
3. **三行交代（并入 Report facts）**：交付固定三行——改了什么 / 没改什么 / 已知风险与未验证项。让「隐藏」必须靠主动隐瞒才能做到，成本翻转。

其余段落做无损精简，去缩进正文 4,014 → **3,997 字符（回到 ≤4,000 预算）**，既有断言短语全部保留；preset 描述加「红绿验证反暗伤」。

测试：`node --test --test-isolation=none test/` → **34/34**（focus 的 manifest/persona 用例新增 12 条护栏断言：四类禁令 + 掩盖症状 + 申报三要素 + 红绿两条 + 三行交代；长度断言改为对去缩进正文判 ≤4,000）。

本轮为纯 persona/文档/测试改动，无运行时行为变化，未做虚拟 DSH 冒烟；护栏的实际约束效果需在真实 Coding 会话观察。**真实 profile 的 v7 需重启 DSH 后生效**。

## 2026-12-17 v7.1：评审结论前逐条回读源码（修误报）

依据 0d3248d8（Coding）对 STM32 固件的评审：它把 `motor_coast()` 误报为「未复位 `dir_state`」，而 `motor.c:108` 明确写着 `dir_state[index] = MOTOR_STATE_COAST;`（文件 12-02 后未改）。这是「精简/少读一遍」倾向下的误读。

- persona 的 Code review 条款改为：结论先行 → **verify each cited definition/line against source before reporting**（上报前对源码逐条核实引用处，不把误读当缺陷）→ 按严重度 finding → 优先级/优点/未验证项；其余段落无损精简，去缩进正文 3,997 → **3,999 字符（≤4,000）**，既有断言短语全部保留。
- focus.test 的 manifest/persona 用例新增对该条款的断言；`node --test --test-isolation=none test/` → **43/43**。
- 仍为纯文本改动，未在真实会话验证效果；真实 profile 需重启 DSH 后生效。

## 2026-12-17 v7.2：审阅协议（更少重推演、更深交付）

依据同一天三会话对比（同一张 STM32 固件截图、同一模型 deepseek-v4.1-flash/high）：
- 实际任务时长（turn/start→turn/end）：Deep PTC **14.1 min** / Coding **22.9 min** / PTC 26.6 min；最终报告 9,861 / 3,881 / 6,975 字；总 token 5.82M / 2.01M / 6.33M。
- Coding 的 22.9 分钟里模型生成占 21.5 分钟、工具仅 1.3 分钟；时间集中在 7 个重步（s18/20/21/22/24/26/27，各 156–215 秒、单步 21k–30k 输出 token、推理 65k–95k 字符），且多步反复 re-derive 全量证据（s22 开头「Let me consolidate…」）。原因：长推演由模型自身与 provider 的 reasoning effort 决定，persona 的「Reasoning terse」约束不够。
- 深度短板：报告只列 7 条 finding、缺逐文件结论与触发路径/后果结构（Deep PTC 有 19 文件逐文件表 + 6 项待实测清单）。

改动（persona 的 Code review 条款扩为审阅协议，其余不变）：
- 提速：先规划文件清单 → 分大批量并行读 → 边读边记 findings ledger（path:line / 问题 / 证据 / 置信度）→ 不再重复推演已定论的点 → 只做一次综合解析再写报告 → 每步 deliberation 从简。
- 提深：每个被请求的文件都有一行结论；每条 finding 给 path:line、触发路径、后果、具体修法、static-vs-needs-runtime-test；核对已有 review/fix 文档，已修复项不重复上报；保留结论先行、严重度排序、优点与未验证项。
- persona 去缩进正文 3,999 → **4,431 字符**；内部上限 4,000→4,500（+432 字符 ≈110 tokens/请求，预期省下至少一个重推演重步）。focus.test 新增 8 条审阅协议断言，长度断言改 ≤4500；`node --test --test-isolation=none test/` → **43/43**。
- 未改：focus.js、maxOutputTokens（32,768）、reasoningEffort（provider 侧不透明值，不猜改）、其它预设/profile。
- 验证方法：真实 profile 重启后，用同一张截图任务重跑 Coding，对比 turn 墙钟、重步数与输出 token、报告覆盖（逐文件结论条数）、以及误报数。**本轮只有文案/断言验证，真实提速与提深未实测**。

## 2026-12-17 V7.2 真实会话验证（session-e4d44096）

重启后用同一 STM32 固件审查任务重跑 Coding（v7.2 已生效，system prompt 含 findings ledger 协议）：

| 指标 | 旧 Coding (0d3248d8) | V7.2 (e4d44096) | Deep PTC (ddbcfb69) |
|---|---|---|---|
| 实际任务时长 (turn/start→end) | 22.9 min | **8.7 min** | 14.1 min |
| 模型生成 / 工具 | 21.5 / 1.3 min | 7.0 / 1.7 min | 12.9 / 0.7 min |
| 步数 | 27 | 37 | 39 |
| 输出 tokens | 173,011 | **103,536 (−40%)** | 194,300 |
| 总 token (入+缓+出) | 2.01M | 2.50M (+25%) | 5.82M |
| 工具错误 | 0 | 0 | 2/1 |
| 编号 finding | ~7 | **14 (P0/P1/P2)** | 6 优先项+逐文件表 |

- 提速 62%（2.6×），比 Deep PTC 快 38%；7 个重步各从 156–215s 降到 42–71s、单步输出 21k–30k→10k–18k，重步总时长 20.2→6.2 min。
- 深度：14 条 finding（旧版 motor_coast 误报未再现）；抽查核实 #1 PWM 预装载、#2 非锁存 fault 静默拦单轮命令（新发现，main.c:967-979 属实）、#3 HardFault 保持输出、#11 main_v1.c/目录差异、#12 双构建产物、#13 每 tick 12 次 lroundf、#14 iwdg_init 在启动打印后——均成立，未见误报。
- 保留：本轮截图字节 72,776 vs 上轮 58,914（sha256 不同），但 motor_control/Core 与 build/Core 的 main.c/motor.c SHA-256 一致，评审对象实质相同；重步生成速率 ~140→~226 token/s 含 provider 波动，不能全归 prompt；总 token +25% 因步数 27→37、缓存读增多。
- 仍不足：逐文件结论表只部分做到（有文件清点+4 条「已核对无问题」，无 19 文件逐行表）→ v7.3 补硬要求。

## 2026-12-17 v7.3：逐文件结论表硬要求 + 强合批

- persona Code review：「Every requested file gets a one-line verdict」→「**End with a file-to-verdict table covering every requested file**」（硬性输出逐文件结论表）；「read files in large parallel batches」→「**batch reads and checks into few large run_code calls**」（压步数/总 token）。
- 正文 4,431→**4,470 字符（≤4,500）**；focus.test 同步更新这两条断言，其余保留；`node --test --test-isolation=none test/` → **43/43**。
- 未改 focus.js/profile；v7.3 效果未重跑实测，需重启后再跑同一任务对比逐文件表覆盖与步数/总 token。

## 2026-12-17 v7.4 + 独立 code-review skill（准确率修复 + 机制化）

依据审查会话 seq984/993：v7.3 的三条 P0 误报不是没读到源码（正确代码就在上下文、模型中途还推对了），而是长推理后在最终写作阶段凭记忆写反；v7.2→v7.3 的时长差主要是 provider 吞吐波动（约 245 vs 135 tok/s），不是 persona。单靠 prompt 不够（v7.3 已有 verify 句仍失败）。

- **persona v7.4**：删除有害的 `never re-derive settled points`（与终审回读冲突）；Code review 段精简为准确率核心——每条 finding 需 path:line+逐字原文引用+证据、引不出不得列；「无问题」合法、禁为填表编造；编译/链接结论需真实输出；只编号确认项、自推翻项进简短清单；终审前对每条 P0/P1 回读引用行并尝试证伪；full audit 指向 code-review skill。正文 4470→**4430（≤4500）**。
- **独立 skill** `skills/code-review/SKILL.md`：四段工作流（确定性准备→并行分模块只读子 agent→主线合并+跨模块审查→P0/P1 独立 skeptic 证伪复核）+ findings ledger 落文件 + 深度检查清单 + 统一输出 schema + 证据硬规则。经 customSkillDirs（resolve bundle package.json，已实测可解析）接入 Coding 预设，仅 Coding 加载。
- **quote 机械校验** `skills/code-review/verify-quotes.mjs`：核对每条 finding 的 quote 是否逐字存在于 file:line 附近（导出 checkFindings 纯函数 + CLI；有 fail 即 exit 1）。skill 指示用它把关。
- 测试：focus.test persona 断言改 v7.4（含「不再含 never re-derive」负向断言）；新增 review-skill.test.mjs 5 项（skill frontmatter/工作流要素、customSkillDirs 接线、quote 真/假/错行/缺失）。`node --test --test-isolation=none test/` → **48/48**。
- 未改 focus.js 行为/maxTokens/reasoningEffort/其它预设/profile；未重启宿主。
- **未验证**：skill 实际被加载、并行/skeptic/quote 机制对准确率与速度的真实效果，需重启后重跑同一任务（建议同题 3 次、建 ground-truth：已知真 bug + 已知陷阱，看 P0/P1 误报数与召回率，而非报告字数）。

## 2026-12-17 子 agent 委派改硬默认（自动派）

现象：旧 Coding/v7.2/v7.3 甚至 Deep PTC 四个会话 subagent 调用均为 0——「按需派」没生效。核实：subagent/subagent_fork 工具可用（未被 focus.js deny、预设已配 spawn/fork），根因是 persona 委派措辞为许可式/条件式（For X, delegate…），模型默认自己串行。

改动：persona 委派改硬默认——Delegate by DEFAULT, not on request: >=3 files, a broad search, independent modules, or a full audit -> split into parallel subagents (subagent / subagent_fork) first; do not read it all yourself in the main thread。保留 tight brief/追踪到完成/核验产物/interrupt_agent。正文 4430→4483（≤4500）。focus.test 委派断言同步更新+新增硬默认/触发断言；48/48。

权衡与限制：并行子 agent 可能增总 token，换墙钟时间与深度（各子 agent 上下文小、更专注）。委派是模型决策，无机械强制手段，本次为 prompt 硬化；实际是否自动派需重启后真实会话验证（看 subagent 调用数）。未改 focus.js deny/subagent 配置/profile，未重启宿主。

## 2026-12-17 v7.5：提速——条件委派 + 封顶 + 主线不重复深读

依据 session-28418611（v7.4 自动委派首跑）：主线约 76 tok/s、5 子 agent 输出合计 628k、主线等待时重复深读（cache 2.84M→5.40M）、单账号吞吐被 6 路摊薄（聚合约 575，仅单流 2.3 倍）。对 10 文件审查，串行 v7.2（8.7min）反而比并行快。结论：过度委派 + 开放式子 agent 输出 + 主线重复劳动 = 慢且贵。

- persona v7.5 委派：Delegate only when it pays——只在 >=12 文件或 >=6 模块的大且可并行任务才派；最多 2-3 个子 agent、每个输出封顶为 JSON findings（无长文）；较小任务主线自己做不派；不重读子 agent 范围、等待时只 merge/plan 不深读、批读、不反复轮询。正文 4483→4490（≤4500）。
- code-review skill：Stage1 先判规模（<=~10 文件主线做不派；大审查最多 2-3 子 agent、硬输出上限 JSON findings ≤~12 条无长文）；Stage2 主线不重读子 agent 文件/不等待时深读 HAL/反汇编，只合并+跨模块+验证 P0/P1、不轮询；保留 skeptic 证伪与 quote 校验仅对 P0/P1。
- 测试：focus.test 委派断言改 v7.5；review-skill.test 新增 6 条提速守卫断言（小任务不派/最多2-3/JSON封顶/无长文/不重复深读/不轮询）。node --test → 48/48。
- 未改 focus.js 行为/subagent 预设配置/profile；未重启宿主。
- 未验证：提速效果需重启后重跑同一任务对比（墙钟/输出 token/总 token/误报）。预期：10 文件审查回到主线串行（约 v7.2 量级），大任务才少量并行。

## 2026-12-17 v7.6：快且准——默认轻量快审 + 高命中清单，重型深审可选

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

## 2026-12-18 V7.16 有效重跑实测（session-dc0f2fd2）+ v7.17：路由/验证门禁与 accepted-design 复发修复

### V7.16 有效重跑实测（workbuddy / deepseek-v4.1-flash / low，maxTokens 32768）
- 有效性：hotfix 生效，可用技能 14 个含 `code-review`；第 1 步 `tools.skill(code-review)` 返回完整 26,123 字符 v7.16 指令（含 Routing by size / 9–11 files / divide-and-verify）。全程 28 次 run_code、55 次 PTC 派发（skill 2 / glob 9 / pwsh 10 / read 33 / write 1），tool/result 与 dispatch isError 均 0。
- 成本：3.75 min（225.265 s）/ 29 步 / 输出 37,190 / input 111,588 / cacheRead 2,259,584 / 总 2,408,362；5 个 >3k 输出步合计 30,901（83.1%）。对比 v7.13（43 步/7.30 min/输出 78,839/总 3,864,504）：墙钟 −48.6%、输出 −52.8%、总 −37.7%；对比 v7.15（37 步/6.80 min/输出 81,867/总 2,524,446）：墙钟 −44.8%、输出 −54.6%、总 −4.6%；对比无效重跑（27 步/11.95 min/输出 98,247/总 2,963,828）：总 −18.7%。三组历史数字均从原始 zstd 日志复算，与本文件/VERIFICATION 记录一致。
- 合规：triage.mjs 扫描 18 文件（A=4 B=29 C=49）并生成 skeleton；ledger 14,674 字节、82 条处置全非空（81 checked-no-issue + 1 finding:P2-3）、guards 12；check-ledger 实跑 `ledger: OK (findings 3, triage 82, guards 12)` exit 0；verify-quotes `3/3 pass` exit 0；报告含 coverage summary、12 行 Guard 表、稳定 id P1-1/P2-2/P2-3 且与 ledger 一致。
- **divide-and-verify 未执行**：subagent 调用 0、hunter 0、verifier 0，无子会话；主线程自行分 8 段读 main.c 并逐个读其余文件。用户截图范围是 Core/Inc 文件夹 + Core/Src 10 个 .c + Startup 文件夹；triage 输出 files scanned: 18，实际读 18 个 Core 文件 + mx_check 的 syscalls/sysmem。step 9 推理却写 “<=~12 files, fast path says one agent”，只数 10 个 .c；报告自称“小规模审查（10 个文件），快速路径单代理”，与自身 triage 的 18 文件矛盾，且从未读 Startup、文件表只列 10 个 .c。v7.16 的分治主假设仍未经真实会话检验。
- 正确性：3 条编号全为真、0 假报——P1-1 四个 fault handler 裸 while(1)（PWM 保持至 IWDG ≈2.5 s；严重度较 v7.13/v7.15 口径偏重一档）；P2-2 PWM 换向预装载（HAL OC1PE–OC4PE 置位、20 kHz、≤50 µs 反向脉冲）；P2-3 遥测直写 uart_write 绕过 TX stall 退避（默认 20 Hz；报告“主循环约 2/3 阻塞”偏轻，超时返回后 g_ms 已前进 100 ms，下一轮会立刻再发）。漏报 1 条真 P2：别轮未锁存 fault 时健康轮单轮 sp/duty/step 回 OK 但下一拍被 any-fault 门控压停；step 23 已识别却把 hold-stop 注释当 accepted design，降级为建议 2。Error_Handler 仅 init 路径（早于 motor_init 启 PWM、USE_FULL_ASSERT 注释）不单独编号合理；mpu6050_last_* 4 项仅 mpu6050.h:31-34 声明、无定义调用，作为契约建议正确。

### v7.17 改动（SKILL.md + triage.mjs + check-ledger.mjs + tests + README 功能说明）
- **路由绑定全范围并机械化**：SKILL 明确路由计数覆盖用户请求的全部文件（含头文件、启动/汇编、折叠文件夹），不得只数 .c；`triage.mjs --ledger` 骨架自动写入 `files_scanned`（= triage files scanned），新增占位 `route`/`files_requested`/`files_read`/`modules`/`hunters`/`verifiers`；`check-ledger.mjs` 校验这些字段：`files_scanned`/`files_requested`/`files_read` 最大者 ≥12 或 modules ≥6（或 9–11 文件且 modules >1）时禁止 `route:fast`；`divide` 必须有 2–3 个非空 `hunters`、至少一条 `verifiers`，每个编号 finding 必须有匹配的 `CONFIRMED` 记录（含非空 `verifier` 与 `reason`），REFUTED/UNVERIFIED 的候选不得编号；`fast`/`fallback` 必须无 hunters/verifiers；只有 subagent 能力不可用时允许 `route:fallback` 且必须给非空 `fallback_reason`（保留 README 既有回退出口）。
- **accepted-design 反例恢复（简短版）**：门控/重试策略注释只解释为什么停，不构成对单实例命令回 OK 却被下一拍静默撤销的认可；只有明确接受回显语义的注释/文档才算 accepted design。不再回退整套 v7.15 强措辞/长规则。
- **严重度稳定**：新增 Fault-handler severity anchor：仅 CPU fault 可达且由独立看门狗兜底的 HardFault/MemManage/BusFault/UsageFault 默认 P2；仅当证明正常输入路径可达或复位前确定性安全失效才升 P1。
- **报告完整性**：Final report 要求写明 ledger route/scope（files scanned/requested/read、modules、hunters/verifiers 或 fallback_reason）；文件到结论表覆盖请求范围内每个文件，含头文件与非 C 文件，不得只列 .c 或静默省略，未读文件要显式说明。
- 测试：`check-ledger.test.mjs` 重写/扩展到 10 个用例（fast 大范围/多模块/9–11 多模块拒绝、divide hunters 2–3 与空 verifiers 拒绝、finding 缺 CONFIRMED/REFUTED 编号/空 verifier/reason/坏 verdict 拒绝、纯 REFUTED 大审查通过、fallback 需理由且无假 hunters/verifiers、缺失/畸形 route/scope 字段拒绝，以及原 triage 处置/计数/悬空引用/字段校验）；`triage.test.mjs` 断言新骨架字段与 files_scanned 自动填充；`review-skill.test.mjs` 新增 v7.17 断言（全范围计数、路由/verifier 规则、accepted-design 反例、P2 锚点、全文件表、triage footer 路由提醒），并保留 v7.14/v7.15 长规则不得回归的断言；`node --test --test-isolation=none test/` → **68/68**。
- 真实 ledger 副本端到端：v7.16 旧 ledger 缺字段 FAIL（7 errors）；补 fast+18/20/20、modules 7 → FAIL（route fast 不允许）；divide 空 hunters/verifiers → FAIL（5 errors）；divide 但 P1-1 标 REFUTED → FAIL（4 errors）；补 2 hunters + 三条 CONFIRMED + 一条 REFUTED → OK exit 0；fallback 无 reason → FAIL；fallback 带 reason → OK exit 0。
- 未改 persona/profile/其它预设/README 内部记录（README 仅对外功能说明同步）；未重启 DSH；**本地修改，未推送 GitHub（用户自行更新远端）**；v7.17 实际重跑效果待验证（重点看：同题是否进入 divide、2–3 hunters 与独立 verifier 是否真发生、非锁存 fault 单轮回 OK 是否恢复编号、Startup/头文件是否进入文件表与范围计数、主+子 agent 总成本）。

## 2026-12-18 v7.18：借鉴 deep-ptc-mode 的上游契约漂移防护、Persona 对齐、focus fail-open

### 依据
- 只读调研 dsh-deep-ptc-mode v2.9.9（报告 docs/workflow/audit/dsh-deep-ptc-mode-borrow.md）：其 preset 运行时从官方 ptc/base 声明派生并继承上游改名/增删、快照回退、按签名重建/验证后替换、行级健康诊断/安全模式、可选层 fail-open、动态工具策略等。coding-token 现阶段刻意保持精简静态 preset，本轮只借低风险 P0：上游契约快照/漂移测试、Persona 单一事实源、focus fail-open；运行时动态派生与 allowlist 工具策略改写（P1）未做，待另行确认。
- 顺带发现真实漂移：1) cordis.patch.yml:44 persona 仍写 `no subagents <=~12 files`，与 SKILL v7.17 “≥~12 文件或 ≥6 模块 MUST divide” 冲突；2) v7.17 实测会话 session-3d8e0590 的 Coding SDK 实际可见 25 个工具，其中 `cua_run_code` 已在 DENY_TOOLS 却仍可见（per-agent 注册屏蔽不到），`stm32_wave`/`stm32_wave_action` 未在 DENY 却可见；两者记入观察基线/告警，静态名单未在本轮扩大改动（动态工具策略留 P1）。

### 改动
- `compatibility.json`：mode static、sources（官方 `@deepseek-ai/dsh-web-app/presets/ptc.patch.yml`、`@deepseek-ai/dsh-base/cordis.patch.yml`）、verifiedUpstream `0.3.0-rc.4`、observedOn `2026-12-18`、snapshots（ptc/base/surface 路径与 sha256）。
- `test/fixtures/upstream/ptc.patch.yml`（138 行，7,306 字节，sha256 `79beac32279a727eb87dff00d0711b0ab993bd2ce079a93c503144692b28f92a`；与 deep-ptc-mode 记录的 rc.3 快照哈希相同，说明 rc.4 该声明未变）与 `base.cordis.patch.yml`（22,803 字节，sha256 `846fdee7e4847b661d906fdd6fc08c0d267bdade2826da06679a91c91ad7e3fb`）由本机 DSH 0.3.0-rc.4 的 `app.asar` 按字节提取；`surface.json`（sha256 `b67e71e0251f2111018e6574b97b45a3e3526f7b9e449ab06a941a734e43e8c3`）记录 60 个已知官方工具分类（22 available / 30 not-mounted / 8 denied）、19 个官方 prompt 段落（3 hidden / 16 visible）、7 个官方 context 名、4 个 runtime/plugin 段落、observedVisibleTools 25、knownResidualVisibleTools [`cua_run_code`] 与来源说明（官方包源码扫描 + v7.17 会话 system/message 的 ToolArgsMap keys）。
- `upstream-contract.js`：零依赖校验模块 + CLI（`node upstream-contract.js` / `npm run check:upstream`）。校验快照 sha256、verifiedUpstream 与 surface 一致；coding-token 引用的 21 个官方模块都在 111 个上游模块中；60 个官方工具分类与当前 `DENY_TOOLS`/observedVisibleTools 推导一致；19 个官方段落分类与 `HIDE_SECTIONS` 一致，隐藏段落必须有官方或 runtime/plugin 已知来源；残留可见工具只 warn（`cua_run_code`）。未知官方工具/段落未分类、模块引用缺失、快照哈希/版本漂移、DENY/HIDE 与 fixture 不一致 → FAIL/exit 1。
- `focus.js` fail-open：新增 `createWarnOnce(ctx)`（优先 `ctx.logger.warn`，否则 `console.warn`，同一 label 只告警一次）。`system-prompt/assemble` 与 `agent/request` 先 `await next()` 在 guard 外（宿主错误原样抛出），只用 try/catch 包住自己的过滤/封顶转换并在失败时返回宿主原 assembly/callConfig；`session/event` 进度跟踪失败 warn 并忽略事件；`coding:progress-reminder` 的 text 失败返回空串（每请求永不抛）。
- Persona 对齐：cordis.patch.yml:44 的 `(fast default: one agent; no subagents <=~12 files; end with the guard-bypass pass)` 改为 `(skill owns routing/divide-and-verify rules; end with the guard-bypass pass)`；路由阈值只在 `skills/code-review/SKILL.md` 维护。persona 内容长度 4491→4484（仍在 4500 预算内）；focus.test 旧阈值断言改为“含 skill owns routing...，不含旧阈值/旧 fast default”。
- `package.json`：新增 scripts `test`（node --test --test-isolation=none test/）与 `check:upstream`（node upstream-contract.js）；`files` 增加 `upstream-contract.js`、`compatibility.json`；包版本仍 0.1.0（Coding 版本 v7.18 记录在文档）。README 仅同步对外功能/环境要求/测试覆盖/已知局限，不写内部实测记录。

### 验证
- `npm run check:upstream` → `upstream contract: OK (verifiedUpstream 0.3.0-rc.4; patch modules 21/111; official tools 60; visible tools 25; official sections 19; hidden 7)` exit 0；输出 1 条 WARN：`residual visible-but-denied tool: "cua_run_code" ... (known v7.18 drift; candidate for the P1 tool-policy work)`。
- `npm test` → **79/79 pass**（原 68 + `upstream-contract.test.mjs` 8 + focus fail-open 3）。上游契约负例覆盖：失效官方模块引用 FAIL、快照哈希漂移 FAIL、未分类官方工具/段落 FAIL、DENY 移除 `plugin_market` 处理漂移 FAIL、未知隐藏段落/取消隐藏 `timeline:planning` FAIL、新增残留可见 `ui_card` WARN、verifiedUpstream 不一致 FAIL、模块解析只认 `@deepseek-ai/*`。
- focus 正/负例：assemble 过滤 malformed sections 失败回退原 assembly 且只告警一次；agent/request cap 读取失败回退原 callConfig；进度事件 data/context 读取失败不抛且后续正常提醒仍工作；宿主 `next()` 抛错原样传播且不被当作自有降级；健康路径过滤/封顶/提醒保持不变。
- 未做/待验证：运行时动态派生 Coding preset、DENY_TOOLS→allowlist/动态工具策略改写均未实施；未重启 DSH、未开真实 Coding 会话重跑 persona/fail-open 改动；静态快照不会自动跟随未来 DSH 升级，升级后需重新核对并更新 compatibility fixtures；仅本地修改，未提交/未推送 GitHub（用户自行更新远端）。

## 2026-12-18 v7.19（P1-A 工具可见面正向策略 + P1-B 运行时动态派生 Coding preset）

### P1-A：工具可见面修复（残留泄漏清零）
- **正向允许清单** `tool-policy.js`：`ALLOW_TOOLS` 仅保留 Coding 需要的 26 个宿主工具（apply_patch、ask_user_question、bash/pwsh 平台适配、edit、enter/exit_worktree、glob、grep、interrupt_agent、job_kill/job_list/job_output、list_agents、list_subagent_models、present、read、read_image、send_message、skill、subagent、subagent_fork、wait_agent、web_fetch、web_search、write）；任何未来新增工具默认隐藏。`allowedToolsForPlatform()` 在 Windows 去掉 bash、其它平台去掉 pwsh。`HIDDEN_PER_AGENT_TOOLS=['cua_run_code']`。旧 `DENY_TOOLS`（67 项）保留为 `LEGACY_DENY_TOOLS` 仅当 allow 被宿主拒绝时的回退，并补上之前漏掉的 `stm32_wave`/`stm32_wave_action`。
- `focus.js`：`installToolPolicy()` 先 `restrict({allow: allowedToolsForPlatform()})`；若宿主拒绝（旧宿主/尚未注册的工具）则告警一次并退回 legacy deny。无论哪条路径都注册 `ctx.tools.guard`：只允许 `ALLOW_TOOLS` + `run_code`，`cua_run_code` 等直接注册在 agent scope 的工具执行时一律拒绝（restrict 看不到 own contributions，guard 是执行侧兜底）。
- **自定义过滤 PTC root** `tool-registry.js`（export `./tool-registry`，预设行 `tool-registry-ptc` 指向 `dsh-coding-token/tool-registry`）：用 `importHostModule('@deepseek-ai/dsh-tool-registry-ptc')` 取得官方 `PtcToolRegistry`，子类重写 `bindings(scope,toolStep)` 只保留 `allowedToolsForPlatform()` 中的定义 —— SDK 提示与运行时程序绑定均由该方法派生，因此 per-agent 注入的 `cua_run_code` 不再出现在 Coding SDK/`tools` 中；模块形状异常时退回官方 apply（告警）。`host-runtime.js` 负责宿主模块/`js-yaml` 解析（优先 `import.meta.resolve`，再以 `@deepseek-ai/dsh-web-app/package.json` 为锚做 createRequire，并逐级找 hoisted js-yaml）；package.json 新增 peerDependencies `@deepseek-ai/dsh-web-app`、`@deepseek-ai/dsh-tool-registry-ptc`（对齐 deep-ptc-mode 的 linked-install 宿主路由方式）。
- **基线/契约更新**：`surface.json` 修正 observedVisibleTools 为 v7.17 实测完整 **28** 个（补回之前正则漏掉的零参数 Record 工具 list_agents/exit_worktree/job_list）；knownOfficialTools 补入官方 `cua_run_code` 共 **61**；`officialToolsByHandling` 改为 allowed 26 / filtered 34 / hidden-per-agent 1；记录 knownLegacyLeaks=`cua_run_code, stm32_wave, stm32_wave_action`；`knownResidualVisibleTools=[]`；`expectedVisibleToolsWindows` 25 个。upstream-contract.js 重写为正向策略检查：静态回退引用的官方模块、allow∩hidden 冲突、官方工具分类漂移、历史泄漏重新放行、expected windows 漂移、官方段落/HIDE_SECTIONS 漂移、knownResidual 才 WARN。

### P1-B：运行时动态派生 Coding preset（借鉴 dsh-deep-ptc-mode 2.9.9）
- **拆分静态定义与 bundle 接线**：`cordis.patch.yml` 仅保留根插件 `coding-token` 行（不再静态挂 `preset-coding`，避免与动态注册 id 冲突）；旧静态预设（18 顶层行）存为 `presets/coding-static.json`，其中 `tool-registry-ptc` 行指向 `dsh-coding-token/tool-registry`。`package.json` exports 增 `./tool-registry`，files 增 `tool-policy.js`、`tool-registry.js`、`host-runtime.js`、`preset-derive.js`、`preset-runtime.js`、`presets`。
- **纯派生** `preset-derive.js`：`deriveCodingPreset(upstream, staticPreset)` 深拷贝官方插件行并按 id/模块名排除 Coding 有意不挂载的 9 项（tool-schedule、command-goal、tool-goal、planning、delegation/workflow-ptc、delegation/tool-workflow、tool-document、tool-plugin-manager、tool-plugin-market）；替换/合并自有配置——persona prefix（保留官方模块名）、skill-filesystem 追加 Coding 技能目录、compaction/tool-result-pruner 阈值 4096/2048/512、tool-subagent-control 去掉官方 interrupt:false、tool-registry 替换为自定义 root、追加 coding-focus；官方其它行（含后续新增、改名、配置变化）原样继承；关键自有行在官方缺失时自动补插；返回 `{preset, report{source,upstreamRows,derivedRows,replaced,added,excluded,skipped}}`。用真实 rc.4 官方 fixture 解析后派生，结果与 `presets/coding-static.json` **逐字节结构相等**（equal? true），验证规则与旧静态定义完全对齐。
- **发布器** `preset-runtime.js`：`startCodingPresetPublisher(ctx)` 由 `index.js` 通过可选 `ctx.inject(['agentPresets'], child)` 启动（不阻塞 Host boot、不修改 root apply 的必需 inject）。首次发布后台运行：`registry.readDocument('ptc')` → 解析（`!!js` 解析成 `{__jsExpr}` 供宿主求值）→ 派生 → `registry.register(definition)`，返回 disposer。`checkBeforeResolve` 包装 `registry.resolve`：解析 `coding`（或 defaultId=coding）前等待首次发布并检查声明签名，变化时先重建；上限 5000 ms（setTimeout.unref，无轮询），只影响 Coding。另监听 `loader/volatile-update` 触发同一检查。**回退与 last-good**：声明读不到/为空/解析失败/派生抛错 → 用静态快照发布（source `static-fallback`）；首次派生注册失败 → 回退静态；已有 last-good 时更新注册失败 → `publish()` 先恢复 lastGood（失败再 AggregateError），refresh 保留 last-good（source `last-good`）而非降级；dispose 还原 resolve、退订事件并 unregister。

### 测试与验证
- `npm test` → **95/95 pass**（v7.17 基线 68 + 新增/迁移 27）：新增 `preset-derive.test.mjs`（6 例：继承新增/改名/配置、自有行替换与排除、模块名排除、缺失自有行补插、malformed 拒绝）、`preset-runtime.test.mjs`（6 例：派生首次发布与 resolve 前刷新、声明缺失静态回退后恢复派生、首次注册失败回退静态/更新失败保留 last-good、dispose 与 volatile-update、checkBeforeResolve 超时/失败忽略/限定 id/还原）、`tool-registry.test.mjs`（5 例：元数据、绑定/SDK 过滤 cua_run_code+stm32_wave*+plugin_market、自定义清单、installFilteredRegistry 挂载与官方 fallback）；重写 upstream-contract.test 7 例；focus.test 迁移并新增 allow 拒绝→legacy deny 回退+guard；plugin.test/review-skill.test 改读静态 JSON 与根 patch。
- `npm run check:upstream` → `upstream contract: OK (verifiedUpstream 0.3.0-rc.4; static modules 19/111; official tools 61; allow 26; hidden 1; expected visible (win) 25; official sections 19; hidden 7)` exit 0，**无 WARN**。
- 真实 YAML 冒烟（用 profile js-yaml 注入实际 `parsePresetPatch`）：`ptc.patch.yml` 解析 24 顶层行/33 总行，`!!js` 保留为字符串 `__jsExpr`；派生结果 18 顶层行与静态快照完全相等；缺声明抛 `preset declaration "ptc" not found`。
- 未重启 DSH、未修改 profile/运行副本/配置、未提交/未推送（远端仍 3581c57，用户自行更新）。**运行效果待新会话验证**：重启/更新后需先在 Coding 会话确认可用工具清单只含期望 25 个（无 cua_run_code/stm32_wave*）、预设由动态派生（日志/source）且静态回退可工作；本轮只有单元/模拟 registry/真实 YAML 解析验证，不能在当前常驻进程中替代真实装载。
## 2026-12-18 v7.20（corrected 候选强制复验、文件计数与量化纪律、分治预算、发布 source 日志）

### 变更
- **corrected candidate 强制复验**（`skills/code-review/SKILL.md`、`check-ledger.mjs`）：verifier 对原候选判 REFUTED/UNVERIFIED 但给出 `corrected_claim` 且 `corrected_severity` 为 P0/P1/P2 时，修正版必须作为新候选交给**不同的**独立 verifier 复验（`follows=<原候选标签>`，记录 `corrected_claim`/`corrected_severity`）；只有复验 CONFIRMED 才以编号 finding id 收录，二次仍 REFUTED/UNVERIFIED 仅当无剩余 P0–P2 修正缺陷才可关闭（P3 可作建议）。`check-ledger` 校验 corrected 字段成对、P0–P2 必有跟进、跟进 verifier 必须不同、CONFIRMED 必须为编号 finding、`follows` 悬空/成环报错；既确认 finding 不得无新证据降级或移入建议。
- **文件计数与量化论证**：`triage.mjs` 骨架新增 `files_unread: []`；`check-ledger` 校验 `files_read + files_unread.length == files_requested`，每项须有非空 `file`/`reason`；`files_read` 只计主线程与子代理实际读取的请求文件，报告文件表去重数必须等于 `files_read`，未读文件（如未构建的 `main_v1.c`）不得计为已读。SKILL 规定速率/时间结论须按触发状态（含 reset/re-init）实际动力学推导，例如 `wheel_restart -> pid_reset` 后 PID 积分从 0 按 `Ki x error` 增长，slew/current/rate limit 只作上界、不得冒充实测增速。
- **成本收敛与透明度**：SKILL 给 hunter 设硬墙钟（约 180 s 返回 JSON，目标 <=~8 步 / <=~20k 输出 tokens）、最多约 30 s 宽限后 `interrupt_agent` 并换 1–2 个更窄分区，不再等 400–500 s；协调者等待期不深读/不重推 hunter 范围，不轮询（用宽超时 `wait_agent`，`list_agents` 仅在超时或中断/替换决策时用）；报告须披露被中断/替换的子代理数量及修正版 follows 链结果。
- **preset-runtime 成功 source 日志**（`preset-runtime.js`）：logger 增 `info`；成功/回退/last-good 统一输出 `coding-token: Coding preset published (source=live-official-ptc|static-fallback|last-good; note)`，含 upstreamRows/derivedRows/replaced/excluded 与回退/保留原因；未改既有回退、last-good、超时检查语义。
- **测试**：`check-ledger.test.mjs` 新增 corrected 链与 files_unread 正/负例；`triage.test.mjs` 断言骨架含 `files_unread: []`；`preset-runtime.test.mjs` 断言成功/刷新/static-fallback/注册失败回退/last-good 的 source 日志；`review-skill.test.mjs` 新增 v7.20 条款断言。

### 验证
- `npm test` → **100/100 pass**；`npm run check:upstream` → OK exit 0、0 WARN；`git -c core.whitespace=cr-at-eol diff --check` → exit 0。
- 未重启 DSH、未修改 profile/运行副本/配置、未提交/未推送（HEAD=origin/main=3581c57，用户自行更新远端）。
- **未验证/待新会话确认**：v7.20 在真实 Coding 会话中的效果（corrected 复验是否被遵循、hunter 预算是否生效、成本是否回落、source 日志实际输出）需用户更新并重启后重跑新会话验证；当前只有单元测试与本地产物证据。
## 2026-12-18 v7.21（协调者 wait/list 纪律、替换 hunter 硬宽限、per-spawn 台账计数与报告披露）

### 依据
- session-abc533e9（v7.20 后真实 divide-and-verify 重跑）确认 14 个真实子代理、corrected P2 复验链、20/20 文件实际读取与正确 PID 动力学，但仍暴露：1) 17 次 wait_agent 后有 17 次 list_agents，其中 14 次 wait 返回 `timedOut:false`（本不该再 list）；2) hunter-a 约 197 s 中断合规，但替换后的 hunter-a1/a2 约 240 s 才 interrupt（超过 180+30 s 约 30 s）；3) 最终报告写“两名 main.c hunter 超时中止”，实际 hunter-a/a1/a2 三名均被中断，且未写 hunter/verifier 总数与 corrected P0–P2 follows 链结果；4) 台账把 hunter-a/a1/a2 合并成一条字符串，check-ledger 无法发现少报中断数。

### 变更
- **SKILL：hunter 硬预算精确到时间戳**：每个 hunter（含每个替换 hunter）从各自 spawn 起算 `warn_at = spawn + 180 s`、`stop_at = spawn + 210 s`；warn_at 发一次 wrap-up，之后 wait 的 timeout 不得超过剩余宽限（≤30 s），到 stop_at 未完成立即 `interrupt_agent`；禁止提前 wrap-up 后继续拖过 stop（记录 240 s 反例）。
- **SKILL：wait/list 纪律**：`wait_agent` 返回 `timedOut:false` 就是完成/通知，处理它且随后不得调用 `list_agents`；`list_agents` 仅在 wait 超时或 interrupt/replacement 决策前允许（记录 17 wait/17 list、14 次非超时 wait 反例）。
- **SKILL：每次 spawn 单独记账**：`hunters` 每项为对象 `{name, scope, status: completed|interrupted, replaced_by?}`，一次实际 spawn 一条，禁止把 a/a1/a2 合并成一条；被替换者用 `replaced_by` 指向后面的替换条目；新增 `hunters_spawned`/`hunters_completed`/`hunters_interrupted` 与 `verifiers_spawned`（distinct verifier 身份数）。Stage 1/2/3 与 Final report 第 5 项要求打印 `subagents: hunters_spawned=... completed=... interrupted=... [name -> replaced_by]; verifiers_spawned=...; corrected P0-P2 follows: ...` 披露行，数字必须与 ledger 一致。
- **check-ledger v7.21**：校验 hunter 对象字段/唯一 name/scope/status、`replaced_by` 只能指向更靠后的已存在条目、completed 不得带非空 replaced_by；interrupted 允许无 replacement（由主线程接管）；校验四项计数与数组/状态/distinct verifier 身份数一致；divide 要求 2–3 个根 hunter（未被任何 replaced_by 指向的条目）；fast/fallback 的 hunters/verifiers 与四项计数必须为空/0。旧版（≤v7.20，hunters 为字符串/合并条目）台账被拒绝（当前工作区旧 v7.20 实盘 ledger 实测 FAIL 8 errors），是有意的 schema 升级。
- **triage.mjs 骨架**：新增 `hunters_spawned: 0, hunters_completed: 0, hunters_interrupted: 0, verifiers_spawned: 0` 占位并更新 CLI 提示。
- **测试**：`check-ledger.test.mjs` 新增 v7.21 per-spawn hunter 对象/替换链正负例与四项计数一致性负例；`review-skill.test.mjs` 新增 wait/list、210 s 截止、替换时钟、per-spawn 对象、披露行断言；`triage.test.mjs` 更新骨架 keys/counts 断言。

### 验证
- `npm test --silent` → **102/102 pass**；`npm run check:upstream --silent` → `upstream contract: OK ...` exit 0、**0 WARN**；`git -c core.whitespace=cr-at-eol diff --check` → exit 0。
- 旧工作区 v7.20 ledger 用新 check-ledger 实测 FAIL (8 errors)：3 条合并 hunter 字符串 + 缺四项计数 + 根 hunter 数 0，符合预期 schema 升级。
- 未重启 DSH、未修改 profile/运行副本/配置、未提交/未推送（HEAD=origin/main=3581c57，用户自行更新远端）。
- **未验证/待新会话确认**：v7.21 在真实 Coding 会话中的行为效果（是否不再冗余 list_agents、替换 hunter 是否在 spawn+210 s 内 interrupt、报告是否打印完整披露行）需用户更新并重启后重跑新会话验证；当前只有单测与本地产物证据。
## 2026-12-18 v7.22（完整范围枚举与 hunter 210 s 硬中断严格执行）

### 依据
- session-b96c16f3（v7.21 后真实重跑）验证 wait/list 纪律、per-spawn 对象与披露行、corrected P2 链均生效，但暴露：1) 同一张 Core 目录树截图（Inc/Startup 折叠、Src 展开 10 个 .c）被缩成只审 10 个 `build/Core/Src/*.c`，`files_requested/read=10/10`、triage 只扫 Src 得 A=0，漏掉头文件与启动文件（前两次同类会话按 20 文件处理）；2) hunter-a 在 wrap-up 后用了固定 `wait_agent(30000)`，到约 230 s 才返回 []，超过 spawn+210 s 硬截止约 20 s。

### 变更
- **SKILL Scope enumeration 新条款**：请求展示文件夹树/截图（含折叠子目录）或说读全部时，`files_requested` 必须是递归枚举的该文件夹全部文件（头文件、源码、启动/汇编），不得缩成展开的 `Src/*.c`，也不得等于 triage 扫描数；triage 必须传入全部请求的源码与头文件目录（示例 `triage.mjs build/Core/Inc build/Core/Src --ledger ...`），不得在请求含 `Inc` 时只跑 Src（否则 A 类头文件检查静默变为 A=0）；`files_scanned` 可小于 `files_requested`；有意不读的范围内旧文件保留在 `files_requested` 并写入 `files_unread`，不得缩小 `files_requested` 排除。
- **SKILL 210 s 硬截止精确执行**：wrap-up 后计算 `remaining = stop_at - now` 并 `wait_agent({timeout_ms: remaining})`（clamp 1..30000，剩余宽限而非固定 30 s）；wait 返回（无论 timedOut 真假）立即看墙钟，若 hunter 仍在跑且 `now >= stop_at` 立即 `interrupt_agent` 且不得再开新 wait；若尚未到 stop_at 只再等到 stop_at。记录 v7.21 反例（wrap-up ~188 s + wait 30000 让 hunter-a 到 ~230 s）。
- **SKILL Final report**：第 3 项增加 Scope sanity check（若请求树有 Inc/header 或 Startup 而 ledger 的 files_requested==files_scanned==.c 数且 triage A=0，必须停下重新枚举）；第 7 项明确折叠 Inc/Startup 仍算请求文件夹，文件表必须包含其头文件与启动/汇编。
- **一致性修正**：SKILL 中 interrupted hunter 的 `replaced_by` 改为“被替换时必须列出、由主线程接管时可省略”，与 v7.21 check-ledger 语义一致。
- **测试**：`review-skill.test.mjs` 增加 v7.22 断言（scope enumeration、Inc+Src triage 示例、files_scanned <= files_requested、不得缩 scope、remaining grace wait、now>=stop_at 立即 interrupt、230 s/210 s 反例、Scope sanity check、折叠目录仍请求）。

### 验证
- `npm test --silent` → **102/102 pass**；`npm run check:upstream --silent` → OK exit 0、**0 WARN**；`git -c core.whitespace=cr-at-eol diff --check` → exit 0。
- 未重启 DSH、未修改 profile/运行副本/配置、未提交/未推送（HEAD=origin/main=3581c57，用户自行更新远端）。
- **未验证/待新会话确认**：v7.22 在真实 Coding 会话中的效果（是否按 Core 全树计 20 个文件并让 triage 扫 Inc+Src、hunter 是否在 spawn+210 s 内被 interrupt）需用户更新并重启后重跑新会话验证；当前只有单测与本地产物证据。
## 2026-12-18 v7.23（按评估八项建议逐条加固 code-review）

### 依据
- 上一轮评估指出：v7.22 后最大问题是审查结论跨轮不稳定（同一工程 HardFault P1→P3、单轮 OK 不动作 P2→无问题），其次才是 Token/速度；并存在旧台账污染、范围缩水、等待边界、技能膨胀、父会话漏计子代理 Token、缺独立评测等结构性缺口。用户认可评估并要求逐条更改。

### 变更（八项建议 + README 清理）
- **建议1 结论稳定性**：verifier 结果拆 `mechanism`/`reachability`/`severity` 三维（SKILL Stage2 JSON + 规则）；check-ledger 校验三维字段，机制 CONFIRMED 不得因严重度分歧被整体 REFUTED（须 CONFIRM 或带 corrected_claim），机制 CONFIRMED 必须给 severity；严重度须引用稳定锚点（CPU-fault+IWDG 默认 P2）。
- **建议2 跨模块状态机**：SKILL 新增『State-transition table (mandatory)』——状态机/门控/故障审查强制 `initial state|operation|immediate reply|next tick|final effect` 表，按命令最终效果判定（回 OK 但下一拍被全停仍是缺陷），区分硬锁存/软故障；报告须打印。
- **建议3 防旧台账污染**：ledger 增 `review_id`（triage --ledger 生成唯一 id）与 `generated_at`；check-ledger 要求 review_id 非空；SKILL 禁止把他轮 ledger/verifiers/hunters 当本轮结果，建议按 `.review-scratch/<review_id>/` 命名空间。
- **建议4 文件覆盖清单化**：ledger 增 `files` 数组（每请求文件 `{file,total_lines,read_ranges,coverage=complete|partial|unread}`）；check-ledger 校验 complete+partial=files_read、unread=files_unread.length、总数=files_requested、complete 须覆盖 1..total_lines；triage 新增 `enumerateScope`（物理行计数、排除 .git/node_modules）与 `--scope` CLI。
- **建议5 hunter 等待边界**：SKILL 修正 wait——尊重宿主声明的最小超时，remaining 低于最小值时不发起超截止等待、到 stop_at 立即 interrupt，不再用 1..30000 clamp 补齐导致超时（修正 v7.22 与最小值的冲突）。
- **建议6 技能精简**：嵌入式『Mandatory source-class sweeps』块拆到 `skills/code-review/references/embedded.md`，SKILL 留指针；review-skill 测试改读 SKILL+references 合并内容，全部既有断言语义保留。
- **建议7 团队 Token 统计**：stats.js 新增纯函数 `aggregateTeamUsage`/`costPerFinding`/`formatTeamSummary`（主线程+hunters+verifiers 合计、按角色分解、中断浪费、每确认缺陷成本）；代码注释如实标注 live 接线依赖宿主暴露子会话用量，不虚构 API。
- **建议8 审查能力评测**：新增 `test/review-eval.test.mjs` 固定夹具+答案键（在 test/，非审查目录），覆盖范围枚举/召回/覆盖/严重度/复验/历史污染/误报 7 维机械门禁；如实标注模型推理召回需 live 会话。
- **README 清理**：移除『本轮只在本地修改且未重启 DSH…尚待新会话验证』等内部开发状态描述，改为对外功能/局限口径；补 v7.23 功能与团队统计局限；内部实测只留本三份文档。

### 验证
- `npm test --silent` → **115/115 pass**（v7.22 基线 102 + check-ledger 3 + triage 1 + stats 5 + review-eval 4）。
- `npm run check:upstream --silent` → `upstream contract: OK ...` exit 0、**0 WARN**；`git -c core.whitespace=cr-at-eol diff --check` → exit 0。
- 未重启 DSH、未改 profile/运行副本/配置、未提交/未推送（HEAD=origin/main=3581c57，用户自行更新远端）。
- **未验证/待新会话确认**：v7.23 的模型行为效果（三维结论是否稳定、状态表是否产出、范围是否全树、等待是否守最小超时、团队统计 live 接线）需用户更新并重启后重跑新会话验证；当前只有单测/评测夹具与本地产物证据。
## 2026-12-18 v7.24（严重度锚点机械化、状态转换表入台账、hunter 截止保持、披露完整与并发预检）

### 依据
- session-e9fa0f1d（v7.23 真实重跑）验证真实 16 子代理、20 文件完整覆盖、review_id、三维 verifier 字段与披露行生效，发现数 5→8；但暴露：1) `P1-1` 的 v-c1 为 `reachability=FAULT_ONLY`、severity=P1，违背 CPU-fault+IWDG 默认 P2 锚点（HardFault 历史 P2→P3→P1 漂移）；2) 报告未输出状态转换表；3) 原 hunter-a/b 被 hunter-c 消息提前唤醒 wait 后未重算截止、无 wrap-up，约 250 s 才 interrupt；4) 披露行 interrupted=3 但漏列被主线程接管的 hunter-a2；5) 一次 verifier 批量启动撞并发上限 8。

### 变更
- **严重度锚点机械化（check-ledger + SKILL）**：verifier 记录 `reachability=FAULT_ONLY` 且 severity 为 P0/P1 时必须带非空 `escalation_evidence`（已证明的正常输入路径或复位前确定性安全失效），否则报错并提示默认 P2；`UNREACHABLE` 不得编号 P0/P1；verifier JSON 增加 `escalation_evidence?`。
- **状态转换表入台账**：ledger 新增 `state_transitions` 数组，每行 `{initial, operation, immediate, next, final}` 五个非空字符串；`divide` 必须至少 1 行，`fast/fallback` 允许空数组；triage 骨架加 `state_transitions: []`；check-ledger 校验；SKILL 要求把表填进 ledger 并在报告第 4 项打印渲染表（v7.23 失败：只写规则未产出）。
- **hunter 截止保持**：SKILL 明确 wait_agent 被某一个 hunter 完成消息提前唤醒时不得重置/延长其余 hunter 的 warn_at/stop_at；立即重算仍在跑的 hunter 截止并逐个在各自 warn_at 发 wrap-up，下一次 wait timeout 取所有运行 hunter 的最小剩余截止；记录 v7.23 反例（hunter-c 在 ~117 s 唤醒 wait，lead 再等 120 s，未给 hunter-a/b 发 wrap-up，约 250 s 才 interrupt）。
- **披露与接管完整**：interrupted 且无 `replaced_by` 的 hunter 必须写非空 `taken_over_by`（如 lead）；completed 不得带 `replaced_by`/`taken_over_by`；SKILL 披露行要求括号内列出每个 interrupted hunter（`name -> replacement names` 或 `name -> lead-takeover`），不得 interrupted=3 只列 2 个。
- **并发预检**：SKILL Stage2 要求批量启动 verifier 前先查宿主 active-child limit（如 8）并按空槽分批；`subagent limit reached` 的失败启动不计入 `verifiers_spawned`/records，等槽位释放后重试。
- **测试**：check-ledger 新增 v7.24 严重度锚点/state_transitions/taken_over_by 正负例；triage 骨架键更新含 state_transitions；review-skill 新增 v7.24 断言；review-eval 增加 FAULT_ONLY P1 无证据、缺 state_transitions 标签场景并补全 baseLedger 的 state_transitions。

### 验证
- `npm test --silent` → **118/118 pass**（v7.23 基线 115 + check-ledger 3 新用例；triage/review-eval 夹具同步）。
- `npm run check:upstream --silent` → `upstream contract: OK ...` exit 0、**0 WARN**；`git -c core.whitespace=cr-at-eol diff --check` → exit 0。
- 未重启 DSH、未改 profile/运行副本/配置、未提交/未推送（HEAD=origin/main=3581c57，用户自行更新远端）。
- **未验证/待新会话确认**：v7.24 的真实模型效果（FAULT_ONLY 是否被锚定在 P2 或给出 escalation_evidence、state_transitions 是否写入并打印、原 hunter 是否在 210 s 内 interrupt、披露名单是否列全、并发是否预检）需用户更新并重启后重跑新会话验证。
## 2026-12-18 v7.25（技能精简/按需加载、一次性加载纪律、成本控制与模型披露）

### 依据
- session-57f12ec6（v7.24 + deepseek-account/deepseek-flash low）审查质量最好（11 findings、0 P1、状态迁移表与 corrected follows 披露完整），但成本显著上升：70 步、21 子代理（其中 18 verifiers）、主线程总 token 6.46M（e9fa 2.86M）、每 finding 587k（e9fa 358k）；skill 工具在同 2 秒内被调用 4 次（2 技能各两次）；hunter-a 在 ~149 s ran out of room；一次 list_agents 发生于非超时通知后/批量启动前（与 wait/list 条款存在张力）；对比还受模型切换混杂。

### 变更
- **技能正文精简（v7.25）**：`SKILL.md` 45,597 → 32,348 字符（−29.1%）；把台账细节/身份/覆盖清单与门禁命令拆到 `references/ledger.md`（8,000 字符）、高产出清单到 `references/high-yield.md`（2,117）、嵌入式/寄存器/严重度/量化硬规则到 `references/evidence.md`（2,667）、最终报告模板到 `references/report.md`（5,417）；`references/embedded.md`（2,760）保留。核心保留路由、预算、按需读取指针；review-skill 断言改读 SKILL+references 合并内容并新增 core≤34k 断言。
- **一次性/按需加载纪律**：SKILL 顶部新增强制条款——同一审查只加载一次 `code-review`，不得重复调用 `skill` 或重读同一段落/参考（记录 v7.24 4 次 skill/2 s 反例）；五份 references 各按场景读一次并在核心列出指针。
- **verifier 预算机械化**：SKILL 规定首轮最多验证 8 个候选、同文件/同机制候选每 verifier 最多打包 2 个、全审查 verifier 会话总数≤12（含 corrected follow-up 与设计复核），低危 P3/设计复核项转未验证建议不 spawn；check-ledger 机械限制每 verifier 身份≤2 条记录、`verifiers_spawned`≤12。
- **wait/list 例外**：SKILL 允许在批量启动 verifier/hunter 前使用一次 `list_agents` 统计空闲 active-child 槽位（容量预检），消除与 v7.24 并发预检规则的措辞张力。
- **hunter 输出预算收紧**：~8 步/20k → **~6 步/12k output tokens**，并在临近上限时立即停止阅读返回最佳候选（记录 v7.24 hunter-a ~149 s ran out of room 反例）；180 s/210 s 硬截止不变。
- **模型/推理档披露与团队统计说明**：SKILL 要求报告写明实际 `provider/model` 与 `reasoningEffort`，模型/推理档变化时须注明、不得把质量/成本差异全归因于流程版本；ledger 增可选 `model`/`reasoning` 字段（若提供须非空，check-ledger 校验）；README 明确 `aggregateTeamUsage` 用于合并已采集的主线程+子代理状态，live 采集仍依赖宿主接口，不虚构 API。
- **测试**：check-ledger 新增 v7.25 verifier 预算（>12 拒绝、同 verifier 3 条拒绝、2 条允许）与 `model`/`reasoning` 校验用例；review-skill 新增 core≤34k、五份 references 指针、加载一次、预算/容量预检例外/hunter 预算/模型披露断言；review-eval 增加 verifier 超预算场景。

### 验证
- `npm test --silent` → **120/120 pass**；`npm run check:upstream --silent` → OK exit 0、**0 WARN**；`git -c core.whitespace=cr-at-eol diff --check` → exit 0。
- 旧 v7.24 的 57f 台账（18 verifiers）用新 check-ledger 实测 **FAIL (1 error)**：`verifiers_spawned (18) exceeds the v7.25 budget of 12 verifier sessions`——符合预期 schema 升级；旧台账未修改。
- 未重启 DSH、未改 profile/运行副本/配置、未提交/未推送（HEAD=origin/main=3581c57，用户自行更新远端）。
- **未验证/待新会话确认**：v7.25 的真实模型效果（一次加载后是否减少重复 skill 读取、18→≤12 verifiers 是否降低 token/finding 而不丢关键发现、hunter 是否不再 ran out of room、list_agents 容量预检是否被接受、是否如实写 model/reasoning）需同模型对照重跑新会话验证。
## 2026-12-18 v7.26（推理档如实披露、任意 P0/P1 升级证据、P3→P2 升级证据、技能再瘦身）

### 依据
- session-cd761504（deepseek-flash low）：同一 reset 从 57f P2-7 升为 P1-1（NORMAL_INPUT，无新增事实），推理档正确记为 low；`reasoning` 字段 v7.25 尚允许任意非空串。
- session-579136f0（workbuddy/deepseek-v4.1-flash）：实际 reasoningEffort=max，但 ledger/报告写 default；verifier-2 对 `cand-fault-handlers` 判 REFUTED+corrected P3，verifier-6 自愿 follow-up 确认 CONFIRMED P2-1 却无 escalation_evidence；12 findings 最多但 yaw-hold 从 57f/cd 的 P2 变为设计接受、seq 从 P3 编号降为未验证建议；SKILL 仍调用 4 次（host prune 12,487 权重载）。

### 变更
- **模型/推理档如实披露（check-ledger + SKILL）**：`model` 若提供必须为 `provider/model`（拒绝裸 `deepseek-flash`）；`reasoning` 若提供必须为实际档位 `off|minimal|low|medium|high|max|unspecified`，拒绝 `default` 占位；报告/SKILL 要求从实际 model/selection 抄录 provider/model 与 reasoningEffort，未暴露才写 `unspecified`。
- **任意 P0/P1 升级证据**：check-ledger 将 FAULT_ONLY 的 escalation_evidence 要求推广到所有 reachability——任何 P0/P1（含 NORMAL_INPUT）无 `escalation_evidence` 均报错；SKILL 增加稳定 NORMAL_INPUT 锚点：reset/stop 类仅约 20 ms 驱动窗口后复位默认 P2（无新证据不得升 P1）、latent telemetry seq 撕裂默认 P3 建议、yaw-hold deadband 只有注释/文档明确声明才按设计接受且既有 finding 无新可达性证据保持原严重度。
- **corrected P3→P2 升级证据**：原 verifier REFUTED + corrected_severity=P3、follow-up CONFIRMED 为 P0-P2 时，check-ledger 要求 follow-up 非空 `escalation_evidence`（否则报错）；SKILL divide 参考明确 P3 默认建议、升级需说明理由。
- **技能再瘦身**：将 hunter budget/wait 纪律、verifier 提示与三维字段、状态表、corrected 链等 divide 细则移入 `references/divide.md`（11,466 字符），SKILL.md 32,348 → 23,704 字符（较 v7.24 45,597 累计 −48.0%，较 v7.25 −26.7%）；核心保留阶段指针与 check-ledger 已强制的预算摘要；review-skill 断言 core≤26k 并新增 v7.26 断言。
- **测试**：check-ledger 新增 v7.26 模型/推理档、NORMAL_INPUT P1 证据、P3→P2 follow-up 证据 3 组用例；review-skill v7.24/v7.25 断言适配 divide.md 拆分并增加 v7.26 锚点断言。

### 验证
- `npm test --silent` → **123/123 pass**；`npm run check:upstream --silent` → OK exit 0、**0 WARN**；`git -c core.whitespace=cr-at-eol diff --check` → exit 0。
- 旧 579 台账用新 check-ledger 实测 **FAIL (2 errors)**：`reasoning=default` 占位、P2-1 跟随 corrected P3 却无 escalation_evidence——与审查结论一致；旧台账未修改。
- 未重启 DSH、未改 profile/运行副本/配置、未提交/未推送（HEAD=origin/main=3581c57，用户自行更新远端）。
- **未验证/待新会话确认**：v7.26 真实效果（正确写 max 等推理档与 provider、NORMAL_INPUT P2 不再无证据升 P1、yaw-hold/seq 跨轮稳定、P3→P2 升级有据、divide 参考只读一次、skill 调用减少）需固定模型重跑新会话验证。
## 2026-12-18 v7.27（子代理 Token 纳入总账：team-usage 收集器、/tokens team、ledger team_usage 机检）

### 依据
- 多轮真实审查（57f/cd/579/6ab）的父会话 token 统计均不含子代理：6ab 审查回合父会话 3.08M，但 11 个子代理另耗约 3.7M（团队合计 13M 中 lead 9.3M/两回合）；面板与 /tokens 只显示本会话，成本低估约 30–50%。v7.23 已有纯聚合函数但缺采集接线。

### 变更
- **新增 `team-usage.js`（包根，零依赖，CLI+库两用，package.json 增 `./team-usage` export 与 files 项）**：`collectTeamUsage({sessionId|workspace+recentMinutes, roots})` 解析父会话日志（zstd 魔数自动解压，否则 utf8；容忍坏行）取 lead 用量（assistant/message usage 折叠，含 workbuddyCredits）与 `subagent/catalog` 的 childId/name；`interrupt_agent` 参数（`{agent}`）标记中断；每个子代理优先读投影缓存 `codingTokens` 行（source=projcache），缺失回退折叠子会话日志（source=log-fold），再缺失进 `missing`（不计零）；role 按 hunter/verifier 前缀；复用 `stats.js aggregateTeamUsage/costPerFinding/formatTeamSummary` 输出团队合计、分角色、中断浪费、每确认缺陷成本；`renderTeamReport` 生成人读报告；roots 可用 `CODING_TOKEN_SESSIONS_ROOT`/`CODING_TOKEN_PROJCACHE_ROOT` 环境变量覆盖（测试用）。CLI：`--session <id> | --workspace <dir> --recent <min>`、`--json`、`--findings <n>`。
- **`/tokens team` 命令模式**：index.js handler 识别 rawInput 含 team 时同步跑收集器返回团队报告（可带 `findings=N` 算每缺陷成本）；失败返回可读错误不抛；无 team 时行为不变。面板投影仍只折本会话（宿主无子会话用量事件，不虚构）。
- **ledger `team_usage` 机检（check-ledger）**：可选对象 `{lead, subagents[], totals, totalTokens, interruptedTokens, missing[], source}`；校验四桶非负整数、totals==lead+Σsubagents（逐桶）、totalTokens==桶和、interruptedTokens==中断子代理桶和、subagents 名字唯一；divide 路由下每个 spawn 的 hunter/verifier 身份必须出现在 subagents 或 missing，否则报错。
- **SKILL/references**：Stage 3 要求 divide 审查在终报前跑 `team-usage.js`、`--json` 写入 ledger `team_usage`、报告第 5 项打印团队总账行（total=lead+subagents、中断浪费、每确认缺陷成本、missing 名单）；report.md 增团队行模板；ledger.md 增 team_usage schema 与 missing 不计零规则。
- **测试**：新增 `test/team-usage.test.mjs`（夹具：projcache 子+仅日志子+缺失子+中断标记+credits；findRecentSession 选择最新匹配会话；CLI 用文件 fd stdio 避开沙箱管道）；check-ledger 增 team_usage 算术/覆盖正负例；plugin.test 增 `/tokens team` 夹具用例；review-skill 增 SKILL/report/ledger 团队总账断言。

### 验证
- 真实数据：`node coding-token/team-usage.js --session session-6ab378f3-...` 输出 lead 132,426/98,481/9,034,368（与投影逐字一致）、11 子代理全部 projcache 源、4 个 interrupted 标记正确、团队合计 13M（lead 9.3M + 子代理 3.7M）、中断浪费 1.5M、credits lead 25.66（children n/a 如实标注）。
- `npm test --silent` → **129/129 pass**；`npm run check:upstream --silent` → OK exit 0、0 WARN；`git -c core.whitespace=cr-at-eol diff --check` → exit 0。
- 未重启 DSH、未改 profile/运行副本/配置、未提交/未推送（HEAD=origin/main=3581c57，用户自行更新远端）。
- **未验证/待新会话确认**：Coding 会话内模型是否真在 Stage 3 跑 team-usage.js 并写入 team_usage/打印团队行，需新会话验证；投影缓存滞后与 children credits 缺失为已知限制。
## 2026-12-19 v7.28（把 playbook 的子代理协作纪律用于改代码：team-coding + 审查 brief/替换判据 + 子代理时间账）

### 依据
- 用户要求“不只审查，之后还得改代码”。playbook 06-协作细则的优点：组队判据（每加成员须压缩真实等待/返工）、任务书（目标/验收/非目标）、写范围互斥/共享文件一人主笔、队友交付格式（完成/改动/证据/风险建议）、接手三件套、两次失败上报、按成员记时间账。Coding 之前只有只读 code-review 的 hunter/verifier，缺少实现任务的团队规则和 per-subagent 墙钟。

### 变更
- **新增 `skills/team-coding/SKILL.md`（Coding 预设 skill 目录自动发现）**：用于改代码而非只读审查。触发：≥2 个独立写范围/大任务且并行压缩关键路径；单文件小改/接口未定/共享文件瓶颈不要用；每加一个 implementer 必须省真实时间。Lead 先写 brief（目标/非目标/验收命令/互斥写范围/共享文件 Lead-only/禁止 commit push、不改 DSH 配置/预算约 8-10 分钟）；最多 2-3 个 implementer 并行；每个 prompt 自包含；实现者只改自己范围，按「完成/改动/证据/风险未覆盖/建议下一步」交付，同一阻塞两次失败即停止报告；Lead 必须自己读实际 diff、跑构建/测试验证、整合并负责最终报告，不能只信摘要；replacement/handoff 必带已试/已改/剩余/阻塞；随后可用 code-review 独立复核，/tokens team 看团队成本。
- **审查侧 v7.28（`references/divide.md` + SKILL 指针）**：hunter/verifier brief 必须包含 goal/scope/non-goals/acceptance/evidence bar/budget；hunter 行段尽量互斥避免重复读；**替换成本判据**（剩余 <~300 行或单函数/单个问题 → Lead 自己读并记 `taken_over_by`，不硬补 2-3 个 hunter）；**replacement brief** 必带上一轮返回/已排除/剩余区间；**两次追证不闭合** → UNVERIFIED/[] 写明缺什么证据，不猜；JSON schema 不变。
- **子代理时间账（team-usage.js）**：每个子代理加 `elapsedSec`（catalog childCreatedAt→子会话日志最后事件，缺子日志为 null），新增 `timing` 汇总（timed/untimed/totalSec/averageSec/slowest/interruptedSec）；报告打印总/平均/最慢/中断耗时；check-ledger 校验 elapsedSec 若出现必须为非负数或 null（墙钟跨度，含等待/空闲，不是纯执行时间）。
- **测试**：review-skill 新增 team-coding(9项)/divide v7.28 断言；team-usage 夹具加 childCreatedAt/time 并断言 elapsedSec/timing；check-ledger 接受 elapsedSec 数值/null；plugin /tokens team 仍通过。

### 验证
- `npm test --silent` → **131/131 pass**；`npm run check:upstream --silent` → OK exit 0、0 WARN；`git diff --check` → exit 0；HEAD=origin/main=2fb9b33（用户自行提交的 v7.27；本轮 v7.27/v7.28 本地改动未提交、未推送）。
- 真实 6ab378f3（当前已增长到 14 子代理）team-usage 运行成功：lead 24M、hunter 9 sessions 3.0M、verifier 4 639k，elapsedSec/timing 正常输出（slowest hunter-b 3197.1s，含等待/续用墙钟）。
- 未重启 DSH、未改 profile/运行副本/配置。
- **未验证/待新会话确认**：`team-coding` 是否在真实改代码任务中被模型按触发判据选中并执行；brief/replacement 判据是否降低无效替换；elapsedSec 墙钟可能包含等待/空闲。

## 2026-12-19 v7.29（全量审查降本、fix-verify/diff review、去冗余技能加载与时间账过滤）

### 依据
- 用户对 v7.28 审查与随后修复表示“还是太贵了”“查的时候成本也太高了”。该轮全量审查为 52 步、团队 8.48M tokens（lead 4.8M + hunters 3.5M），hunter-c 28 步 / 约 49k 输出 / 2.16M；hunter-b 的 elapsedSec 被 06:23:45 的 plugin:* 事件从 340.5 s 污染成 673.9 s；早期 7.35M 的 team-usage 快照比最终 8.48M 少 1.13M。

### 变更
- **全量审查总预算（SKILL.md + references/divide.md）**：divide 流程主线程目标 ≤~30 步、团队合计 ≤~3M tokens；写清到预算或截止只保留已确认结果、报告未覆盖，禁止为“多查一点”继续 wait/补 hunter。
- **hunter 硬预算收紧**：warn_at=spawn+120 s、stop_at=spawn+150 s（仍最多约 30 s grace），目标 ≤~4 assistant steps / ≤~8k output；替换 hunter 各自获得新的 120 s 时钟。`wait_agent` 单次 timeout ≤120000 ms；任何 wait 错误/超时都不是完成，必须按记录的 spawn 重算 120/150 s 检查点、不得重置；到 stop_at 立即 `interrupt_agent`，不得跨过 150 s 继续等。
- **fix-verify / diff review**：`SKILL.md` 新增修复复核模式——用 `git diff`/`git status` 或备份/哈希比对列变更文件与 hunk，`files_requested` 与 triage 只含变更文件（必要直接调用方作为只读上下文），默认单 Agent fast path，不派 3 个 hunter、不重读约 20 个未变文件；只有 diff 很大或跨独立模块才走 divide；修复轮之后默认只审变更 hunk，除非用户明确要求全树重审。
- **去冗余技能加载**：SKILL 明写纯只读 code-review 不加载 `stm32-workflow`，嵌入式检查用 `references/embedded.md`（避免多带约 23k 字符）；同步 `references/divide.md`、ledger/report 的最终 team-usage 收集顺序（在 `check-ledger.mjs` + `verify-quotes.mjs` 门禁后作为最后一次工具调用，最终快照用于报告与 ledger `team_usage`）。
- **子代理时间账修正**：`team-usage.js` 的 `elapsedSec` 只取执行事件（`assistant/message`、`step/end`、`turn/end`）的最后时间，忽略 `plugin:*` 等宿主簿记事件；新增回归测试覆盖回合结束后迟到的 plugin 事件。
- **测试与文档**：review-skill 更新为 120/150 s、4 步/8k、wait≤120000 ms 等新阈值，新增全量预算、diff 模式、禁用 `stm32-workflow`、最终 team-usage 顺序断言；team-usage 新增 plugin 过滤断言；README、CHANGELOG、VERIFICATION、MAINTENANCE 同步 v7.29；新增 `.gitattributes` 为既有 CRLF 的 `docs/CHANGELOG.md` 设置 `whitespace=cr-at-eol`（保留最小 diff，`git diff --check` 通过）。

### 验证
- `npm test --silent` → **133/133 pass**（v7.28 基线 131 + review-skill v7.29 1 + team-usage plugin 过滤 1）。
- `npm run check:upstream --silent` → `upstream contract: OK ...` exit 0、**0 WARN**；`git diff --check` → exit 0（仓库既有 `docs/CHANGELOG.md` 使用 CRLF；新增 `.gitattributes` 仅对该文件设置 `whitespace=cr-at-eol`，保留最小 diff 并避免 CR 尾随误报）。
- 真实会话 team-usage 复验：过滤后 hunter-a 340.4 s、hunter-b 340.5 s（过滤前 1079.1 s，恢复原 340.5 s）、hunter-c 250 s、verifier-1 66.3 s；timing total 997.2 s、average 249.3 s、slowest hunter-b 340.5 s。
- 未提交、未推送/同步 GitHub、未调用 GitHub API；未改 dsh-deep-ptc-mode/profile/运行副本/DSH 配置，未重启 DSH；未改固件工程、既有会话或台账。

### 未验证/待新会话确认
- 总预算、diff 模式路由、禁加载 `stm32-workflow`、最终 team-usage 顺序仍属技能文本约定；是否在真实 Coding 新会话中遵守，需用户更新并重启后重跑验证。
- team-usage 只修正 elapsedSec 的计数口径；当前会话结果因后续续用已增长到约 10.1M，8.48M 是任务依据中的原全量审查快照，两者不混作同一次截止数字。

## 2026-12-19 v7.30（执行加固：catalog 禁加载、阶段预算门、修复后收口）

### 依据
- 复盘 session-e8bfaaea-bac1-4530-bbc1-f1e93249b882 的 v7.29 实测：审查回合 46 步 / 5.57M（仍高于 30 步 / 3M，但比 v7.28 的 52 步 / 8.48M 下降 11.5% / 34.3%）；修复回合又 28 步 / 4.99M，最终 74 步 / 10.56M。5.4M 只是审查结束时快照。
- 该轮 review 阶段加载 stm32-workflow 两次、code-review 两次（seq 25 结果被 prune 后重载）；seq 556 才首次 team-usage，已 4.8M；6 个 hunter 无一同时满足 ≤4 步 / ≤8k / ≤150 s；修复回合未再收口 team-usage，也没走 code-review fix-verify。
- 用户补充“后面烧录要用到stm32”：保留 stm32-workflow 的完整能力及烧录/构建触发，不删除、不禁用、不缩小范围；仅让 code-review 的目录描述在加载前说明纯只读审查不加载它。

### 变更
- **catalog 层禁加载**：code-review frontmatter description 明写 For pure read-only reviews do NOT load stm32-workflow; use references/embedded.md for STM32 checks (keep stm32-workflow for build/flash), load this skill alone first. 加载前即可见；stm32-workflow 本身未改。
- **prune 不重载**：Loading discipline 增加“If a loaded skill/reference was pruned, do not reload it: use the compact checklist you already wrote”，并把 references 列表收敛为按需路径。
- **阶段预算门 + CLI**：team-usage.js 新增 `reviewBudgetGate(usage)` 与 `--gate`：`lead.calls >= 30` 或 `team.totalTokens >= 3000000` → STOP / exit 3，缺字段 fail-safe STOP；只有两项均未过线才 CONTINUE。divide.md 要求第一波 hunter 返回后、任何 verifier/replacement 批次前运行 `team-usage.js --session <id> --gate`（或 `--workspace . --recent 360 --gate`）；STOP 后不再 spawn/wait，只保留已 CONFIRMED 的结果并报告未覆盖。
- **修复回合收口**：`skills/team-coding/SKILL.md` 增 v7.30: close the edit round——最终快照必须从最后一次编辑与验证之后重新收集、不得复用旧快照；修复后走 code-review 的 fix-verify / diff review 只审变更 hunk，成功编译/测试不等于 review。code-review Stage 3 也写明后续编辑回合会使旧 snapshot 失效（5.4M vs 10.56M）。
- **测试与文档**：review-skill 增 catalog 描述/prune/gate/收口断言；team-usage 增 gate 边界（29/30、2,999,999/3,000,000、缺字段）与 `--gate` CLI 退出码 0/3 测试；README、CHANGELOG、VERIFICATION、MAINTENANCE 更新。

### 验证
- `npm test --silent` → **136/136 pass**（v7.29 133 + review-skill v7.30 1 + team-usage gate 边界/CLI 2）。
- `npm run check:upstream --silent` → OK exit 0、**0 WARN**；`git diff --check` → exit 0。
- 真实 session-e8bfaaea 的 `team-usage.js --session ... --gate` → decision STOP、leadSteps 74、teamTokens 10564610、两条 reasons、exit code 3；测试夹具 CONTINUE exit 0。
- 未提交、未推送/同步 GitHub、未调用 GitHub API；未改 stm32-workflow/profile/运行副本/DSH 配置，未重启 DSH；未改固件工程、既有会话或台账。

### 未验证/待新会话确认
- catalog description 是否真的阻止模型在加载前选择 stm32-workflow、模型是否在正确阶段调用 `--gate`、修复后是否自动走 diff 复核，均需新会话实测。
- 阶段门仍是模型须主动执行的技能约定；CLI 只提供可机读 STOP/exit 3，宿主没有自动在 30 步时强制拦截。

## 2026-12-19 v7.31（宿主执行前预算硬拦截 + prune 防重载 runtime context）

### 依据
- 复盘 session-680d37c4（v7.30 实测）：虽然 review 中不再加载 stm32-workflow，但 `--gate` 在所有 147 个 dispatch 中 0 次调用；review 54 步 / 6.44M（比 v7.29 46 步 / 5.57M 更贵），含修复回合总 74 步 / 11.00M。首次 verifier 在 assistant step 45 才发起，而 hunter 首波在 step 19 —— 30 步硬门本可挡住主要后续花费。
- `code-review` 仍被加载 3 次（seq19/32/42）；seq23/35 各 prune 12,487 tokens 后重新加载。v7.30 的 prune 文字提醒仍靠模型自觉，未生效。

### 变更
- **focus.js 执行前预算 guard（v7.31）**：通过 `session/event` 跟踪当前 turn 是否加载过 code-review、assistant/message 步数（turn/start 重置）；加载 review 时保存 `collectTeamUsage` 的团队总数基线，之后在 `ctx.tools.guard` 执行前检查 30 步 / 3M 增量。达到阈值时 `subagent`、`subagent_fork`、`wait_agent` 返回明确 `Coding review budget STOP (v7.31)` 拒绝，`interrupt_agent` 及收尾工具仍放行。团队 usage 不可得时仍按 30 步硬拦；非 review turn 不拦。
- **prune 防重载 context**：review 活跃期收到 `compaction/prune` 后，`coding:review-prune-notice` systemPrompt.context 在下一次请求注入短提示“不要重载 skill/reference，使用已有 compact checklist/ledger”；下一条 assistant/message 后清除，只提示一次。
- **测试**：focus.test 更新 guard/listener 数量断言，新增边界（review 前不拦、29/30 步、2,999,999/3,000,000 tokens、缺 usage 仍按步数拦、subagent/subagent_fork/wait 被拒而 interrupt 放行、prune 提示一次即清）；`npm test` 139/139。

### 验证
- `npm test --silent` → **139/139 pass**（v7.30 136 + focus v7.31 3）。
- `npm run check:upstream --silent` → OK exit 0、**0 WARN**；`git diff --check` → exit 0。
- 历史回放（focus.apply + 实际事件流，未调用模型）：允许 7 个 step≤24 调用（hunter×3、wait×4）；拒绝 4 个 step45–47 调用（seq503/505 verifier ×2、seq513/523 wait ×2）；interrupt_agent 未被拦。
- 未提交、未推送/同步 GitHub、未调用 GitHub API；未改 stm32-workflow/profile/运行副本/DSH 配置，未重启 DSH；未改固件工程、既有会话或台账。

### 未验证/待新会话确认
- guard 尚未在真实活跃 Coding 会话中运行（需重启/加载更新后的插件）；上文“历史回放”是事件计数推演，不是新模型实测。
- 团队 token 增量依赖 `session.id` 和本地 team-usage 文件读取；读取失败时回退为仅按 30 步拦截（warnOnce 记录）。

## 2026-12-19 v7.32–v7.34（提速降本、编码强化、长任务连续性）

### 依据
- 复盘 session-9cefb4b7：单 Agent 全树审查仅 18 步 / 1.27M（较基线 8.48M/52 步 −85%），未加载 stm32-workflow、无重复加载；但跳过了 triage/ledger/verify-quotes 与报告强制章节。结论：降本不能以绕过机械门禁为代价；且缺少贯穿长任务的工作状态/交接机制。

### 变更
- **v7.32 工作状态（work-state.js + codingWorkState 投影）**：纯 fold、JSON-safe、可压缩恢复（checkpoint+suffix=full replay）。机械信号（文件读取/重复读取/停滞/阶段）从事件自动折叠；语义字段（goal/constraints/facts/hypotheses/counterexamples/todos/handoff）由模型发出的 ```work-state``` 标记块提供。index.js 注册投影 + 宿主级 `coding:work-state` context（按 active 门控，非编码会话不注入）。编辑被引用文件→对应 fact 标 STALE；重复读未变更文件计数；停滞≥4 步提示换方法。
- **v7.32 审查→实现交接（references/handoff.md）**：审查后输出紧凑 handoff（summary/findings/files/locations/invariants/checks/risks），实现从 handoff 定位，重读将改源码+直接调用方，不重读全部未变文件。
- **v7.32 路由（G3）**：新增 `single` 路由——大审查单 Agent + 完整机械门禁（triage/coverage/findings/guards/quote），无子代理；check-ledger 接受 single（任意规模），fast 仍限小范围，divide 保留给独立模块/高风险跨模块。SKILL 路由改为单 Agent 默认、按风险/独立性选 divide。修复“便宜=跳过门禁”。
- **v7.33 code-implement 技能**：7 阶段（理解/定位/设计/实现/验证/diff 复核/交付），根因、接口与全部调用方、状态机前后迁移、复现用例、复用构建入口、真实 diff 复核、修后重收 team-usage；单 Agent 默认，team-coding 仅用于≥2 独立写范围。
- **v7.34 增量用量**：team-usage.js 增 `collectTeamUsageCached`（短 TTL 缓存，默认 1.5s），focus guard 默认改用缓存采集，避免每次 subagent/wait 都解压全量日志；ttl=0 强制新鲜。
- **v7.34 分阶段输出预算**：`phaseOutputTarget(phase)` 给出阶段输出目标（search/read 1k、implement/verify 4k、review 8k、design/analyze 16k），作为指引注入 work-state 渲染；硬上限仍 32768，保留复杂任务长思考空间，不做硬截断。
- **v7.34 固定评测（test/coding-eval.test.mjs）**：6 个确定性离线场景——长任务跨 turn/压缩保留目标与约束、编辑失效、交接携带、20 文件 single 路由过门禁、预算边界与 fail-safe、重复读取检测。

### 验证
- `npm test --silent` → **161/161 pass**（新增 work-state 11、coding-eval 6、code-implement 1、cache 1、phase 1、single 路由 1，及 plugin/check-ledger/review-skill 同步）。
- `npm run check:upstream --silent` → OK exit 0、0 WARN；`git diff --check` → exit 0。
- 未提交/推送/同步 GitHub、未调用 GitHub API；未改 stm32-workflow/profile/运行副本/DSH 配置，未重启 DSH；未改固件工程、既有会话或台账。

### 未验证/待新会话确认
- 20 文件审查 ≤25 步/≤2M、常规修改 ≤15 步/≤1M 为**实测目标**，需固定模型/推理档/源码快照的真实新会话对照；本轮只有离线确定性测试，未做真实模型重跑。
- work-state 语义字段依赖模型主动发出标记块；机械信号自动，但 goal/constraints/facts 的质量取决于模型遵守技能指引。
- 缓存 TTL 内团队总数可能略滞后（预算门为粗粒度，可接受）；超大日志下同步读取延迟仍未实测。

## 2026-12-19 v7.35（work-state 真注入、范围重复读、single 预算门、收口与先快照）

### 依据
- 复盘 session-556c4af9：single 路由 + triage/ledger/verify-quotes 跑通、P2-1 与修复成立；但 work-state 语义 updates=0、模型从未读 work-state.md/handoff.md、context 未出现在日志；duplicateReads=13 是 main.c 分块读误报；single 53 步/5.74M 无预算刹车；team-usage 0 次、无 fix-verify、修改前备份失败。

### 变更
- **work-state 注入修复**：`index.js` inject 增加 `systemPrompt` 并优先用 `ctx.systemPrompt`（原 `ctx.get('systemPrompt')` 在宿主层取不到，context 未注册）。`work-state.js` 在 PTC skill dispatch 下也设置 phase=review/implement（之前 phase 停留 idle）。
- **work-state 语法内联**：SKILL 内嵌 ```work-state``` JSON 示例（goal/phase/constraints/facts/todos），不再只指向 reference；仍保留 work-state.md/handoff.md 指针。
- **duplicateReads 行范围检测**：recordRead 记录 `{start,end}`（由 offset/limit），按范围重叠判重复；不相交分块读不算重复；文件被写后旧范围失效。
- **single 25 步/2M 预算门**：`SINGLE_REVIEW_BUDGET={leadSteps:25,teamTokens:2000000}`；focus 跟踪本轮 lead tokens；达阈值时 `coding:single-review-budget` context 强提示收口，并拒绝 `read/grep/glob/read_image`，`write/pwsh/interrupt_agent` 仍允许。
- **收口**：SKILL/report 的 team token line 由 “mandatory for divide” 扩为 “divide and single”，single 也要最终 team-usage（lead-only）且修后重收；code-implement 明确修后走 code-review fix-verify / diff review path；并新增“先快照后改”硬规则：备份失败就手工先拷贝，不能改完改名 post-*。

### 验证
- `npm test --silent` → **168/168 pass**（v7.34 161 + work-state 2 + focus 2 + review-skill 1 + plugin 2）。
- `npm run check:upstream --silent` → OK exit 0、0 WARN；`git diff --check` → exit 0。
- 新增：range-aware duplicate 测试、PTC phase 测试、work-state active context 渲染测试、inject systemPrompt 断言、single 25/2M 门与 context/放行测试。
- 未提交/推送/同步 GitHub、未调用 GitHub API；未改 stm32-workflow/profile/运行副本/DSH 配置，未重启 DSH；未改固件工程、既有会话或台账。

### 未验证
- 仍为离线确定性测试；需新会话实测确认 systemPrompt 注入后 work-state context 真出现在提示里、single 预算门实际收敛、模型按内联语法发 marker。

## 2026-12-19 v7.36（宿主强制收口 + 25+3 步收尾豁免）

### 依据
- 复盘 session-a5a9f675：v7.35 生效——work-state 注入+4 次 marker、single 25 步门 real STOP、dup 范围判定、先快照后改；成本 38 步/3.86M（v7.34 64 步/8.12M，−53%）。
- 仍缺：team-usage 0 次、修复回合未走 code-review fix-verify；25 步门后仍用 5 步跑 ledger/quote/报告。

### 变更
- **team-usage 收口强制**：focus 以 session/event 的实际 pwsh 命令（node ... team-usage）记录 collected；reviewActive 轮在 `turn/end` 未采集则置 teamUsagePending，下一请求的 `coding:team-usage-required` context 强制提示“先跑 team-usage 并报 team-tokens 行”；一旦调用即清。
- **修复回合 fix-verify 强制**：跟踪 write/edit/apply_patch 的 edited; turn/end 后置 fixVerifyPending，`coding:fix-verify-required` context 要求用 code-review fix-verify / diff review 审变更 hunk 并重收 team-usage；加载 code-review skill 后清。
- **25+3 收尾预算**：SINGLE_REVIEW_BUDGET 增 `wrapUpSteps:3`；25 步/2M 达阈值后 exploration 工具立即拒绝，`write/pwsh` 仍可用于 ledger/check-ledger/verify-quotes/team-usage/报告（3 步豁免）；超过 25+3（例如第 29 步）后除 interrupt_agent 外全部 guard 拒绝，迫使输出最终报告。context 显示剩余/耗尽。
- 测试：旧 v7.31 30 步断言改为 v7.36 25+3 边界；新增缺 team-usage→pending→调用清、编辑→fix-verify 提示→加载 code-review 清两条。

### 验证
- `npm test --silent` → **170/170 pass**（v7.35 168 + focus 2 新增；v7.31 测试改写不计新增）。
- `npm run check:upstream --silent` → OK exit 0、0 WARN；`git diff --check` → exit 0。
- 未提交/推送/同步 GitHub、未调用 GitHub API；未改 stm32-workflow/profile/运行副本/DSH 配置，未重启 DSH；未改固件工程、既有会话或台账。

### 未验证
- 需新会话实测：缺 team-usage 的下一请求 context 是否被模型照做；fix-verify pending 是否促成加载 code-review；25+3 是否既能收口又不截断必要 gate。

## 2026-12-19 v7.37（reasoning marker、机械门禁强制、fix-verify 即时、team-tokens 行）

### 依据
- 复盘 session-e07d792e：v7.36 的 25 步预算 context 与 team-usage 强制提示生效（26步收尾；seq333/521 采集）；但 work-state 3 个 marker 都在 reasoning 块→updates=0；triage/check-ledger/verify-quotes 0 次；fix-verify 提示等到 turn/end 后无下一请求所以没出现；team-usage 被调用但报告未写 team-tokens 行。

### 变更
- **work-state 解析 reasoning 回退**：可见 text 的 marker 优先；没有时解析 `reasoning` 块（仅类型 reasoning、text 的块）。修复模型把 marker 写在思考里导致语义为 0。
- **机械门禁宿主追踪**：focus state 增加 gateTriage/gateLedger/gateQuotes/gatesPending；从 pwsh 命令识别 triage.mjs、check-ledger.mjs、verify-quotes.mjs。reviewActive turn 的 turn/end 若缺任一 gate → gatesPending，下一请求 `coding:review-gates-required` 列出缺失项；全部命令观察到后清。turn/start 仅在无 pending 时重置 gates。
- **fix-verify 即时**：不再只等 turn/end；第一次 source edit（write/edit/apply_patch，忽略 .review-scratch 台账/脚本写入）即置 fixVerifyPending，下一次请求即出现 `coding:fix-verify-required`；加载 code-review skill 后清。
- **team-tokens 行强制**：检测到 team-usage 命令后置 `teamTokensReportPending`，新增 `coding:team-tokens-line-required` context；当前 assistant 可见文本包含 `team tokens` 后清。
- 测试：work-state reasoning fallback +1；focus 增 3 个（门禁缺失/补齐→清、edit 即时 fix-verify/scratch 不触发、team-tokens 行 pending→清）。

### 验证
- `npm test --silent` → **174/174 pass**（v7.36 170 + work-state 1 + focus 3）。
- `npm run check:upstream --silent` → OK exit 0、0 WARN；`git diff --check` → exit 0。
- 未提交/推送/同步 GitHub、未调用 GitHub API；未改 stm32-workflow/profile/运行副本/DSH 配置，未重启 DSH；未改固件工程、既有会话或台账。

### 未验证
- 需新会话实测：reasoning marker 回退是否让 work-state 语义生效、门禁缺失 context 是否补齐、edit 即时 fix-verify 是否被遵守、team-tokens 行是否真正写入报告。

## 2026-12-19 v7.38（run_code 检测、implement 预算门、证据化 fix-verify 与门禁、收尾兜底）

### 依据
- 复查 v7.37 实现与最近三轮真实会话后的 5 项缺口：门禁/用量检测只认 pwsh.command；修复回合无预算门（上一轮 21 步/3.97M）；仅加载 code-review 即算 fix-verify 完成；门禁只看调用不看结果；pending 只等下一次请求，会话结束即失效。

### 变更
- **run_code 检测**：新增 `scriptTextOf` / `isScriptTool`（pwsh、run_code、bash、shell；args 为字符串时直接扫原文），triage/check-ledger/verify-quotes/team-usage 与 diff 证据都从脚本文本识别。
- **implement 预算门**：`IMPLEMENT_BUDGET={leadSteps:15,teamTokens:1500000,wrapUpSteps:3}`；`codingSkillOf` 识别 code-review/code-implement/team-coding，implement 回合用独立预算；新增 `coding:implement-budget`(order130) context；guard 按回合类型选预算。
- **fix-verify 需真实证据**：加载 code-review 不再清除义务；`isDiffReviewCall`（git diff / diff --no-index / verify-quotes.mjs / check-ledger.mjs）在编辑之后出现才算证据；新的 source edit 重新置位。
- **门禁看结果**：记录 check-ledger/verify-quotes 命令的 eventSeq，随后 `tool/result` 文本出现 `ledger: OK` / `summary: N pass, 0 fail` 才置 passed；`ledger: FAIL` 或有 fail 不算；triage 仍以调用为准。
- **收尾兜底**：预算门触发且义务未完成时，guard 同时拒绝 subagent/subagent_fork/wait_agent；宽限耗尽后的拒绝消息列出未完成义务，要求最终报告写明。
- 测试：3 条 v7.36/v7.37 断言按新语义改写，新增 4 条（run_code 识别、implement 15/1.5M + 3 步宽限、收尾兜底、门禁需通过输出）。

### 验证
- `npm test --silent` → **177/177 pass**（v7.37 174 + focus 净增 3）。
- `npm run check:upstream --silent` → OK exit 0、0 WARN；`git diff --check` → exit 0。
- 未提交/推送/同步 GitHub、未调用 GitHub API；未改 stm32-workflow/profile/运行副本/DSH 配置，未重启 DSH；未改固件工程、既有会话或台账。

### 未验证/限制
- 全部为离线单测；需新会话实测模型是否按新约束补齐。
- tool guard 无法阻止一个回合结束：收尾兜底的实际效果是限制收尾窗口内的可用工具并要求披露未完成义务，而不是强制续跑。
- 门禁结果判定依赖 `tool/result` 文本；若在命令之后读取脚本源码，其文本也可能包含 `ledger: OK` 字样而误判（已用 eventSeq 要求结果晚于命令）。

## 2026-12-19 v7.39（修 v7.38 的 4 个假通过缺口）

### 依据
- 只读复查 v7.38 实现发现 4 个误判路径（均无测试覆盖）：apply_patch 补丁正文被当作 diff 复核证据；读到 check-ledger 源码即判定门禁通过；仅提及脚本名即算执行；`isCodeReviewSkillEvent` 成为死代码。
- 先写 3 条回归测试确认其在修复前失败（29 pass / 3 fail），再改实现使其通过。

### 变更
- **diff 证据限定脚本工具**：`isDiffReviewCall` 先要求 `isScriptTool`；`git diff` / `diff --no-index` 的边界不含引号（`-Pattern 'git diff'` 不再命中）；verify-quotes/check-ledger 作为证据时要求调用形状。apply_patch 正文不再可能清除 fix-verify。
- **门禁通过判定收紧**：`ledger: OK` 改为 `ledger: OK (findings <数字>`，脚本源码里的 `ledger: OK (findings ${...})` 不再命中；verify-quotes 仍要求 `summary: N pass, 0 fail`。
- **调用形状统一**：新增 `INVOCATION_HEAD` + `invokesScript(text, name)`，要求 `node`/`npx` + 脚本路径（边界允许引号/反引号，run_code 代码串仍可识别）。triage/check-ledger/verify-quotes/team-usage 全部改用它；`Get-Content`/`Select-String`/注释提及不再算执行，`npx team-usage.js` 现在能识别。
- **删除死代码**：`isCodeReviewSkillEvent`（已被 `codingSkillOf` 取代）移除，全仓 0 引用。

### 验证
- 3 条新回归测试：修复前 3 fail，修复后全绿；`npm test --silent` → **180/180 pass**（v7.38 177 + 3）。
- `npm run check:upstream --silent` → OK exit 0、0 WARN；`git diff --check` → exit 0。
- 未提交/推送/同步 GitHub、未调用 GitHub API；未改 stm32-workflow/profile/运行副本/DSH 配置，未重启 DSH；未改固件工程、既有会话或台账。

### 未验证/限制
- 仍为离线单测；需新会话实测。
- 调用形状基于 `node`/`npx` 前缀；`pnpm exec`、绝对路径 node 变体等写法未覆盖（`node.exe` 已覆盖）。
- run_code 原始 code 串中的 `git diff`（引号边界）不再作为证据，依赖内层 pwsh dispatch 识别。

## 2026-12-19 v7.40（适配宿主会话读取工具）

### 依据
- 复盘 session-3c437c5d：用户让模型读取另一会话，模型拿不到 sessions_list/read/search（在 LEGACY_DENY_TOOLS，不在 ALLOW_TOOLS），只能 glob 定位 `.dsh\sessions`、`node -e` 解压 7 MB zstd 到工作区 `.scratch/`、自写解析脚本再清理（15 步 / 291,994 tokens）。

### 变更
- **tool-policy.js**：`sessions_list`、`sessions_read`、`sessions_search` 从 LEGACY_DENY_TOOLS 移到 ALLOW_TOOLS（字母序，位于 `send_message` 之后）；`session_send_message`（向另一会话写消息）仍留在拒绝列表。ALLOW_TOOLS 26→29，LEGACY_DENY_TOOLS 69→66。
- **focus.test**：legacy deny 断言列表移除 `sessions_read`；`ALLOW_TOOLS.length` 26→29；新增断言——三者在 ALLOW_TOOLS 且不在 LEGACY_DENY_TOOLS、`session_send_message` 仍被拒。
- **未改** `test/fixtures/upstream/surface.json` 与 `compatibility.json`：三者不在 knownOfficialTools(61) / officialToolsByHandling / knownLegacyLeaks(3) / knownResidualVisibleTools(0) / observedVisibleTools(28) / expectedVisibleToolsWindows(25) 中，因此不触发契约漂移。

### 验证
- `npm test --silent` 全量通过；`npm run check:upstream --silent` → **OK**（allow 29、hidden 1、expected visible (win) 25、0 WARN）。
- `git diff --check` → exit 0。
- 未提交/推送/同步 GitHub、未调用 GitHub API；未改 profile/DSH 配置、运行副本、固件工程；未重启 DSH。

### 未验证/限制
- 需新会话实测：Coding 预设的 PTC 绑定里三工具是否真的可见并被模型使用（本次只验证策略与契约）。
- 三者不属于已记录的 observed surface，契约不会校验它们的可见性；若宿主未来不再提供，只能靠实际会话发现。
- 本次不包含 `.scratch` 临时目录识别（另议）。

## 2026-12-21 v7.41（合入 fix/ptc-registry-fail-closed 安全加固并修复审查阻塞项）

### 依据与范围
- 审查远程分支 `fix/ptc-registry-fail-closed`（固定点 `9a902a86be178f1cdf9fdcc6e91c527aa2e2fcf7`，20 commits，12 文件 +425/−75）：PTC root 不再回退到未过滤的官方 root；team-usage 日志/投影改为有界 fd 读取、拒绝符号链接与非普通文件、路径段校验、catalog 去重与上限；work-state 语义字段按不可信 JSON 渲染；新增 GitHub Actions 测试 workflow。
- 审查发现两个功能回归：`renderWorkState()` 在嵌入 `UNTRUSTED_WORK_STATE_JSON` 后仍对整个字符串 `clip(...,1500)`，状态较大时 JSON 被截断为非法；`mergeSemantic()` 的 handoff 白名单只保留 summary/files/invariants，丢掉 `references/handoff.md` 规定的 findings/locations/checks/risks。

### 变更
- **work-state.js**：`renderWorkState()` 不再截断已序列化的 JSON；按 `staleFacts → counterexamples → hypotheses → todos → reportedFacts → constraints → handoff` 的顺序从结构化数据里逐项缩减，直到整条 prompt ≤1500 字符，payload 始终可 `JSON.parse`。handoff 渲染补回 findings/files/locations/invariants/checks/risks。
- **work-state.js**：`mergeSemantic()` 的 handoff 归一化保留 findings/locations/checks/risks（并逐个 bounded）；未知字段仍丢弃。
- **team-usage.js**：`parseEvents()` 只容忍文本末尾无换行的未完成半行（实时日志正在追加）；任何完整坏行仍抛 `malformed JSON record; refusing to undercount usage`。
- **测试**：work-state 增 2 条 v7.41 回归（最大字段量下 JSON 可解析；handoff 全字段保留与渲染）；team-usage 的 malformed 断言改为带换行完整行并新增尾部半行容忍断言；symlink 测试在无权限环境（EPERM/EACCES/ENOTSUP/ENOSYS）显式 skip。
- **测试入口与 CI**：package.json `test` 恢复为 README 记录的 `node --test --test-isolation=none`（分支改成 `node --test` 会让本地沙箱 spawn 子进程 EPERM，且与 README 不一致）；workflow 的 node-version 由 22 改 24（Node 22 仅支持 `--experimental-test-isolation`）。
- **文档**：README、CHANGELOG、VERIFICATION、MAINTENANCE 补齐本次安全加固与修复记录。

### 验证
- `npm test --silent` → **tests 196, pass 195, fail 0, skipped 1**（skip 为 Windows 沙箱不允许创建 symlink）。
- `npm run check:upstream --silent` → OK exit 0、0 WARN（allow 29 不变）。
- `git diff --check` → exit 0。
- 未提交、未推送、未改远端 GitHub；本地工作树在 main 上叠加了分支 diff + 上述修复，待用户自行提交/推送。

### 未验证/限制
- 分支自带的测试在本机通过（1 skip），但未在 GitHub Actions 上实际运行（需推送后验证）。
- `parseEvents` 对读到的末尾无换行坏片段选择容忍；若日志长期留下损坏尾行会被忽略，这是为实时追加保留的权衡。

- 2026-12-21 补：CI 首轮 run 50721224277（commit 93f78e8）在 Node 24 上失败：`node --test --test-isolation=none test/` 报 `ERR_UNSUPPORTED_DIR_IMPORT`（Node 26 才支持目录参数）。改为 `node --test --test-isolation=none`（默认测试发现），同步 README 与本版文档。

## 2026-12-23 v7.42（残差式 work-state 修正：阈值分桶）

### 依据
- 重放真实 Coding 会话 session-e07d792e 的 runtime-context：68 次快照中 67 次含 `coding:work-state`，平均约 2564 字符；work-state 文本变化 30 次，其中 17 次只是 `Stagnation ... N steps` / `Note: N repeated read(s)` 的计数 +1（14 次 stagnation、3 次 duplicateReads）。DSH 把所有 `systemPrompt.context` 拼成一个快照，任一文本变化就整段重发。
- 采用残差/增量思路：健康基座不产生新文本，只有偏差越过阈值才发一条修正；计数按 2 的幂分桶，同一桶内文案逐字节稳定。

### 变更
- **work-state.js**：新增导出 `residualBucket(count, base)`（≤count 的最大 base·2^k，低于 base 返回 0）。
- **stagnation 提示**：改为 `Stagnation: no new evidence for ≥N steps ...`，N = `residualBucket(stagnant, STAGNATION_THRESHOLD)`（4/8/16…）；4–7 步文本相同，到 8 步才变。
- **duplicateReads 提示**：改为 `Note: ≥N repeated read(s) ...`，N = `residualBucket(duplicateReads, 1)`（1/2/4/8…）；2→3 文本不变，到 4 才变。
- 其它渲染（1500 上限、合法 JSON、语义字段缩减、STALE/pruned 行）未改。

### 验证
- `npm test --silent` → **tests 199, pass 198, fail 0, skipped 1**（新增 3 条 v7.42 用例）。
- `npm run check:upstream --silent` → OK exit 0、0 WARN。
- `git diff --check` → exit 0。
- 真实快照重放（session-e07d792e，67 个 work-state 快照）：work-state 文本变化 30 → 15 次；重发快照字符 56,648 → 30,447（少 26,201，−46.3%）。
- 未提交、未推送；本地 main 上叠加本次修改。

### 未验证/限制
- 收益是按已有快照文本重放估算，未在重启后的新 Coding 会话中再次量测。
- 分桶后提示只给出下界（≥N），模型看不到精确计数；越阈时仍会产生新的修正提示。

## 2026-12-23 v7.43（内置 grill-me：仅用户的任务卡式拷问）

### 依据
- 用户截图里的 grill-me（仅用户 · A relentless interview to sharpen a plan or design.）原在本机 `~/.dsh/skills/grill-me`，正文只有一句 “Call the Skill tool with 'grilling'.”；真实 Coding 会话 skill-catalog 含 grilling 但没有 grill-me。
- Coding 预设允许 `ask_user_question`，但没有 Deep PTC 的 `task` / `ui_card` 工具；把拷问轮的提问改成 Deep PTC 风格任务卡，通过 `ask_user_question` 发出。

### 变更
- 新增 `skills/grill-me/SKILL.md`：frontmatter name/description 与原技能一致，`disable-model-invocation: true`（仅用户）。
- 正文：保留 grilling 的 design tree / frontier / rounds / 事实自己查 / 决定权归用户；规定每轮先在回复里写任务卡（`Task card v<N> — awaiting your answers`；Goals/Constraints/Acceptance/Context/Open questions；G1/C1/A1/K1/Q1 编号；`[user]`/`[inferred]` 标注），再调用一次 `ask_user_question`（每个 frontier 项一问，id Q1…，header `任务卡 v<N> · Q1`，推荐答案放第一并带 "(Recommended)"，附 Other 自定义项）；等用户回答后再重算 frontier。frontier 清空后发最终任务卡并让用户确认，确认前不行动。
- 新增 `test/grill-me.test.mjs`（2 条：仅用户 frontmatter；任务卡格式关键约束）。

### 验证
- `npm test --silent` → **tests 201, pass 200, fail 0, skipped 1**。
- `npm run check:upstream --silent` → OK exit 0、0 WARN。
- `git diff --check` → exit 0。
- 未提交、未推送；重启 DSH 后 Coding 预设的技能列表才会重新扫描。

### 未验证/限制
- 未在重启后的真实 Coding 会话里点选 grill-me 验证卡片渲染（需重启后人工确认）。
- 未复制 grilling 技能（全局已有）；grill-me 自包含方法，不依赖 grilling 名称。

## 2026-12-23 v7.44（预算门 context 文案冻结在阈值）

### 依据
- 分桶后回放 session a5a9f675：31 张 runtime-context 快照中有 5 张 `coding:single-review-budget` 文案，连续只因 `lead steps 25→29` 实时数字不同（每张约 1.8k 字符）；`reviewBudgetGate.reasons` 带实时计数，v7.36 的 single-review 文案还带 `(N left)` 倒计时 → 触发后每步文本都变、整段快照重发。

### 变更
- focus.js 新增 `budgetLimitLabels(gate, limits)`：把 `lead steps N >= X` / `team tokens N >= X` 映射为 `lead steps limit X reached` / `team tokens limit X reached`；其它 reason（unavailable / incomplete 等）原样保留。
- `coding:single-review-budget` 与 `coding:implement-budget` 文案改用阈值标签；去掉 `(N left)` 倒计时；版本号改 v7.44。
- guard 的 tool-error 文案保持原样（仍带实时数字，不进快照）。

### 验证
- `npm test --silent` → **tests 203, pass 202, fail 0, skipped 1**（新增 2 条 v7.44 用例，更新 2 条旧断言）。
- `npm run check:upstream --silent` → OK exit 0、0 WARN。
- `git diff --check` → exit 0。
- 重放 session a5a9f675：快照变化 30→27（少 3 张：seq 294/306/334），少重发 5,393 字符。
- 未提交、未推送。

### 未验证/限制
- 收益是按旧快照文本归一化重放估算，未在新会话里端到端量测。
- 只冻结 context 文案；guard 的 tool error 仍随实时数字变化（按设计）。

## 2026-12-23 v7.45（审查质量缺口：C_SOURCES 覆盖 / work-state 强制 / 20 步提前提醒）

### 依据
- `session-f9959fd5` 与 `session-b6c59d5f` 两轮 Coding 实测：`codingWorkState.updates` 都是 0；b6c59d5f 读过 Makefile 却仍写 “Src 10 个参与编译的 .c 文件”，漏掉 `syscalls.c` / `sysmem.c` 不在 `C_SOURCES`（f9959fd5 的 P2-1）；25 步预算门在门禁前触发，靠 wrap-up 才补跑。

### 变更
- `triage.mjs`：新增 `findMakefile` / `parseCSources`（导出）/ `buildCoverage`；`analyze()` 结果加 `buildCoverage { makefile, listed, notBuilt }`；`formatReport` 新增 **section F**（scanned .c 不在 Makefile C_SOURCES 的清单）。`motor_control` 实测 `notBuilt = Src/main_v1.c, Src/syscalls.c, Src/sysmem.c`。
- `code-review/SKILL.md`：prep 段提到 F 并给出处置（请求范围内非 legacy 的未编译 .c → P2 候选）；work-state 行改为 `mandatory from v7.45`（加载技能后必须发 ```work-state``` 块，并在最终报告前更新）；SKILL core 长度上限 26k→27k。
- `focus.js`：`SINGLE_REVIEW_WARN_STEPS = 20`；`coding:single-review-budget` 在 20–24 步返回固定 warning 文案（接近 25 步上限，停止探索、把步数留给 gates）；25 步仍走 reached 文案。

### 验证
- `npm test --silent` → **tests 208, pass 207, fail 0, skipped 1**（新增 5 条 v7.45 用例；更新 2 条旧断言）。
- `npm run check:upstream --silent` → OK exit 0、0 WARN。
- `git diff --check` → exit 0。
- `motor_control` 试跑 `triage.mjs motor_control/Core/Src motor_control/Core/Inc --json` → buildCoverage `{ makefile: 'motor_control/Makefile', listed: 19, notBuilt: ['Src/main_v1.c','Src/syscalls.c','Src/sysmem.c'] }`。
- 未提交、未推送。

### 未验证/限制
- 未重启 DSH；未在新的真实 Coding 会话里验证模型是否按 20 步 warning 提前收尾、是否真的写 work-state。
- C_SOURCES 解析只支持 Makefile/makefile/GNUmakefile，按 basename 比对；无 Makefile 的项目 section F 显示 skipped（已测）。

## 2026-12-23 v7.46（修 prune 死锁：没有 checklist 时允许重载一次）

### 依据
- session-14a17163：step1 `inspect(s.content)` 打出整段 code-review 正文（42,122 字符）→ seq26 prune 10,015 token；step2 reasoning：“Skill result was pruned… I haven't written anything.”，之后 0 次 triage/ledger/verify-quotes/team-usage、work-state updates=0。旧提示 “Do NOT reload … use the checklist you already wrote” 与事实不符（checklist 还没写）→ 死锁。

### 变更
- `focus.js` PRUNE_RELOAD_NOTICE：条件式 —— 已写 checklist/ledger → 不重载，用它与 work-state；没写 → 重载 code-review skill **一次**并立刻写精简 checklist。
- `work-state.js` 的 pruned 行：同样条件式（已写则不重载，没写则重载一次）。
- `code-review/SKILL.md` loading discipline：加载后、读文件前先写紧凑 checklist；pruned 且未写 checklist 时重载一次；已有则只用 checklist。SKILL 26644 → 26836（≤27000）。

### 验证
- `npm test --silent` → **tests 209, pass 208, fail 0, skipped 1**（新增 1 条 v7.46 focus 用例；更新 focus/review-skill/work-state 断言）。
- `npm run check:upstream --silent` → OK exit 0、0 WARN。
- `git diff --check` → exit 0。
- 未提交、未推送。

### 未验证/限制
- 未重启 DSH，未在新会话验证模型是否按新提示重载一次并写 checklist。

## 2026-12-23 v7.47（缓存导向：reasoning 输出纪律 + 不整段 inspect）

### 依据
- session-14a17163：命中 90.5%，未命中 117,904 = step1 冷启动 11,383 + 前轮输出 25,695（step21 reasoning 48,124 字符→14,706 输出→step22 15,931 新输入）+ 新工具结果 80,826。去掉前轮输出上限也就 92.4%。大 reasoning 是模型在边想边起草报告；step1 `inspect(s.content)` + 整份 glob 列表产生 42,122 字符 tool result 被 prune。

### 变更
- `presets/coding-static.json` persona：Reasoning terse 句加 “Never draft the final report inside reasoning — write findings to the ledger and compose the report once in the final message (reasoning is re-billed as uncached input next step).”；persona 4485 → 4665，测试上限 4500 → 4700。
- `code-review/SKILL.md`：新增 **Reasoning/output hygiene (v7.47)** —— 不在 reasoning 里起草报告；run_code 里不 `inspect()` 整段 skill 正文/整份文件/长 glob 列表，只打印需要的片段。SKILL 26836 → 27281，上限 27000 → 28000。
- `compatibility.json`：`snapshots.staticCoding.sha256` 同步为 cb8fe30…（新 coding-static.json 的 sha256）。
- 测试：review-skill 加 v7.47 短语断言；focus 的 persona 上限 4700、SKILL 上限 28000。

### 验证
- `npm test --silent` → **tests 210, pass 209, fail 0, skipped 1**。
- `npm run check:upstream --silent` → OK exit 0。
- `git diff --check` → exit 0。
- 未提交、未推送。

### 未验证/限制
- prompt 级改动，效果需重启 DSH 后新会话实测（预期命中提升有限：理论上限 ~92–93%）。

## 2026-12-23 v7.48（code-review 结论改成 Deep PTC 结果卡式 Markdown 排版）

### 依据
- session-98739e10 的 turn1 最终报告 7,501 字符，开头是一整段「结论」，读者找关键数字要往下翻；用户要求「他输出的结论改一下，像deep PTC模式的排版」。Coding 预设没有 ui_card（在 deny 列表），不能用原生卡片，只能做 Markdown 结果卡。

### 变更
- `skills/code-review/references/report.md`：在最前新增 **Result card (v7.48, mandatory — FIRST, before section 1)**：标题后、第 1 节前放一张 ≤10 行的紧凑「结果卡」表（**判定** / **范围** / **门禁** / **未验证**），数字必须与 ledger / 机械检查输出一致；有确认缺陷时可加一行 `主要发现`。原七节结构（结论、findings、triage、guard 表、机械检查、建议、文件表）不变，结果卡不替代它们。

### 验证
- `node --test --test-isolation=none test/review-skill.test.mjs` → 16 pass；新增 v7.48 断言（结果卡在 Final report 之前、固定标签在）。
- `npm test --silent` → **tests 211, pass 210, fail 0, skipped 1**。
- `npm run check:upstream --silent` → OK exit 0；`git diff --check` → 0。
- 未提交、未推送。

### 未验证/限制
- 未重启 DSH，未在新会话验证模型是否照抄结果卡格式。

## 2026-12-23 v7.49（P1/P2/P3：大 reasoning 提醒、token 预警、SKILL 纪律、triage --makefile）

### P1 — 机械提醒（focus.js）
- 新增 `OUTPUT_BLOAT_TOKENS=8192` 与 `SINGLE_REVIEW_TOKEN_WARN_RATIO=0.75`。
- 新增 `coding:output-bloat-notice` context（order 131）：review 模式下，上一 step 的 `outputTokens ≥ 8192` 时下一步返回固定文案（不写数字）：提示该 reasoning 已按 uncached 重计，直接写报告。state 增 `lastOutputTokens`（turn/start 归零）。
- `coding:single-review-budget` 在 gate CONTINUE 时：`turnTokens ≥ 75% × 2,000,000` 输出固定 token 预警（`≥75% of the 2000000 limit`），与 20 步 warning 并存/拼接；到达 2M 仍是原 reached 文案。

### P2 — SKILL 纪律
- code-review SKILL：`Read once (v7.49)`（别重读已读行，duplicateReads 计数）；Windows 下 run_code 的 Node child_process 会 EPERM → 用 `tools.pwsh`；`team-usage.js --json` 用完整 stdout 解析（`team embed err: Unexpected end of JSON input` 是脚本错误，不是 gate 结果）；glob 只用在看过的路径。SKILL 27281→27839（≤28000）。
- code-implement SKILL：apply_patch 的 hunk 必须逐字来自刚读的行；hunk 被拒（does not match）就重读那几行重建 patch，不要原样重试。

### P3 — triage --makefile
- `triage.mjs`：`analyze(roots, { makefile })`，`buildCoverage(roots, files, makefileOverride)`，CLI `--makefile <path>`（build/Core 找不到 Makefile 时可指向 `motor_control/Makefile`）。usage 文案同步。

### 验证
- `npm test --silent` → **tests 216, pass 215, fail 0, skipped 1**（新增 focus 2、triage 1、review-skill 2 条）。
- `npm run check:upstream --silent` → OK exit 0；`git diff --check` → 0。
- 未提交、未推送。

### 未验证/限制
- 提醒的实际效果需重启 DSH 后新会话验证；固件侧只报告未改（motor_control/Core/main.c 与 build/Core 已分叉 52 行）。

## 2026-12-23 v7.50（team-usage single 路由可发现；implement 预算不再计 cacheRead）

### 依据（session-e3896d91）
- turn1：`team-usage.js --workspace . --recent 360` exit1「no recent session with subagents found」→ ledger 的 team_usage 填不上 → check-ledger FAIL (5 errors)。原因：`findRecentSession` 硬要求 session 文本含 `"subagent/catalog"`，single 路由没有。上轮 98739e10 能成功只是追加了 `--session $env:DSH_SESSION_ID`。
- turn2「修改吧」：step10 implement STOP `team tokens 1,776,337 >= 1,500,000`。其中 cacheRead 1.93M / input 28,517 / output 7,221 —— 预算把 cacheRead 也算进去，170k 上下文每步约 190k，8 步就满；本轮零改动。

### 变更
- `team-usage.js` `findRecentSession`：删掉 `if (!text.includes('"subagent/catalog"')) continue`，任何工作区内最近的 session 都能被 `--workspace . --recent N` 选中。
- `focus.js`：state 新增 `turnUncachedTokens = input + output + cacheWrite`（不含 cacheRead），turn/start 归零；**implement 预算**的 guard 与 `coding:implement-budget` context 改用它；review 预算仍用 `turnTokens`（含 cacheRead）不变。
- `coding:implement-budget`：CONTINUE 且 uncached ≥ 75% × 1,500,000 时返回固定 warning `Implement budget warning (v7.50): uncached team tokens are at ≥75% of the 1500000 limit…`。

### 验证
- `npm test --silent` → **tests 217, pass 216, fail 0, skipped 1**（新增 focus v7.50 case；team-usage 旧 v7.27 断言改为 v7.50 行为）。
- `npm run check:upstream --silent` → OK；`git diff --check` → 0。
- e3896d91 turn2 实测：旧计数 1,776,337（STOP）→ 新 uncached 计数 = 28,517 + 7,221 = 35,738（远低于 1.5M）。
- 未提交、未推送。

### 未验证/限制
- 未重启 DSH；新计数与新 warning 需新会话实测。

## 2026-12-23 v7.51（work-state 缺失机械提醒；apply_patch 单行 hunk 规则）

### 依据（session-e3896d91）
- SKILL 的 work-state 强制文案仍在模型读到的文本里，但整场会话 0 个 block（updates=0；reads 42、dup 8）→ 仅靠 SKILL 文案不够，补 host 侧机械提醒。
- turn3 的 apply_patch 把 `build/link.rsp` 的前 8 个对象（198 字符）当成 old line；实际文件是同一行 22 个对象 / 609 字符。`FS_PATCH_MISMATCH`（hunk at patch line 3 oldLines does not match），改用 `edit` 的唯一子串才成功。hunk 的 -/+ 行必须是整行，不是前缀。
- 固件侧只读复核：`motor_control/Makefile` 的 OBJECTS 由 C_SOURCES + ASM_SOURCES 生成，其中 `ASM_SOURCES := startup_stm32f103xe.s` 已包含 startup；`.review-scratch/rebuild-buildcore.ps1` 在 link.rsp 对象前显式加 `build/obj/startup.o`，`rebuild.log` 为 `compile_failures=0` / `LINK_EXIT=0`；001.map 含 Reset_Handler/startup.o（还有 syscalls/sysmem.o），001.elf 为 95456 字节。`build/link.rsp` 缺 startup 不是正式构建 bug，也不向它加 startup（会使审查脚本重复传）；06:29:10Z 的构建晚于会话结束 06:20Z，是事后验证。

### 变更
- `focus.js`：新 state `skillStep` / `workStateSeen` / `patchMismatchNotice`。`turn/start` 清零；加载 coding skill 时记 `skillStep`；`assistant/message` 用 `parseWorkStateMarker` 解析可见 text 或 reasoning 的合法 work-state block 后置 `workStateSeen=true`。
- `coding:work-state-missing`（order 132）：review/implement 回合从 `skillStep` 起满 2 个 assistant step 仍无 work-state block 时，返回固定文案（无实时计数）提醒现在要写 block。
- `coding:patch-hunk-mismatch`（order 133）：tool/result 出现 `FS_PATCH_MISMATCH` / `Patch rejected before any change` 后，下个请求返回固定文案「hunk -/+ line 必须整行匹配；单行文件用 edit 唯一子串或写整行」；下一条 assistant 消息后清除，turn/start 也清。
- `skills/code-implement/SKILL.md`：v7.49 的 exact-lines 句子改为明确“每个 hunk -/+ line 等于整个文件行，不能是前缀或片段；单行文件（如 .rsp）用 edit 唯一子串或包含整行”。保留 never retry blind。
- 测试：`focus.test.mjs` 加 2 条，`review-skill.test.mjs` 加 1 条（共 +3）。

### 验证
- `node --test --test-isolation=none test/focus.test.mjs` → 44 pass；review-skill → 19 pass。
- `npm test --silent` → **tests 220, pass 219, fail 0, skipped 1**。
- `npm run check:upstream --silent` → OK；`git diff --check` → 0。
- 事件重放（只重放 e3896d91 的 session 事件，不是新模型回合）：`work-state-missing` 在 turn1 seq61、turn2 seq402 出现；seq507 的 FS_PATCH_MISMATCH 后 `patch-hunk-mismatch` 出现。turn3 没重新加载 skill（reviewActive/implementActive 在 turn/start 复位），所以按 per-turn 范围不触发。
- 未提交、未推送。

### 未验证/限制
- 未重启 DSH；两个新 context 在真实 Coding 会话里的行为未实测。
- 重放中 turn1 从 seq61 起提醒持续存在，但旧模型仍未写 work-state：提醒很可能提高遵从率，但不能证明行为已纠正。
- 固件未重新编译/烧录；以上 build/link 结论只来自现有 rebuild.log / map / Makefile 读取，不能代替上板。

## 2026-12-23 v7.52（改代码链路六项加固：跨 turn work-state、快照/fix-verify 硬门、skill 重载、build exit、team tokens）

### 依据（session-6bd48048）
- T1 加载 code-review 后，v7.51 的 `work-state-missing` 在 seq60 触发，模型 seq61 写了 work-state block；但之后 `updates=1` 冻结（4 个 todo 全未勾、goal 仍是 read-only review），T2/T3 没重载 skill，提醒不再出现。
- T3「清理遗留文件」未重载 `code-implement`：直接 `Remove-Item` 删除 `main_v1.c` 与损坏 README 备份、`edit` 改 README，没有 `backup.cmd snapshot`（Q9），只有旧备份哈希核对；edit 后 `fix-verify-required` 在 seq403/415 出现两次仍被忽略，未做 diff review、未重收 team-usage。
- `skill(code-review)` 被调用 4 次（seq19/31/64/78）：seq23 prune 后重载合理，seq64/78 是用 `skill` 返回串 `slice` 分页读 SKILL。
- clean rebuild 打印 `Build OK`，但 pwsh job 记录 `exit code: 1`（seq408/409/412），最终回复直接说成功。由于 `build.ps1` 在 `$code -ne 0` 时会 throw 而没打印 Build OK 之前抛错，可推断 make 本身 exit 0，非零来自外层 `2>&1 | Select-Object` 管道包装；模型未核验退出码。
- 报告里 `team tokens: total 1702566` 是 step24（24 次调用）的快照，而全部 33 步总量为 3,152,582（含 cacheRead）。

### 变更（全部在 coding-token，未改固件脚本）
- **G1 跨 turn work-state**：state 增加跨 turn 保留的 `codingSessionActive` 与每轮复位的 `turnSkillLoaded` / `workStateTurnUpdated`。本轮重载了 skill 时沿用 v7.51 文案（满 2 步且无 block）；未重载 skill 但会话加载过 coding skill 时，满 2 步且无 block 返回新固定文案（提醒把过期的 read-only goal 改为当前实际目标、更新 todos）。
- **G2 改前快照 guard**（挂在现有 budget guard 内前段）：按 `exec.arguments` 识别 `edit`/`write`/`apply_patch` 具体路径及 shell 的 `Remove-Item`/`rm`/`Set-Content`/`Move-Item` 等源文件变更；`.review-scratch`、`backups`、构建中间产物（`.o/.elf/.map` 等）豁免。无 `snapshotReady` 时直接拒绝并提示先跑 `backup.cmd snapshot` 或 `Copy-Item` 到 `backups`。快照在同批编辑内持续有效；上一 turn 有编辑则下一 turn 开始前重新要求快照。`Compare-Object` 计入 diff review 证据。
- **G3 改后 fix-verify / team-usage 硬门**：注册 `agent/turn-stopping` listener；若本轮有源码编辑且缺 diff review 或末次 edit 后的 team-usage，调用 `agent.steer`（兼容 message 对象，不新增 dsh-llm 依赖）让 agent 继续补做；每轮最多 2 次 steer 防止无限循环。纯问答 turn（未编辑）不触发。
- **G4 重复 skill 加载**：`loadedSkills` / `loadedThisTurn` 计数（排除被 guard 拒绝的 `isError` dispatch）+ `pruneReloadAllowance`（prune 时置 true，重载一次即消费）。guard 拦截非 prune 的重复 `code-review` 加载与同轮重复的其他 coding skill 加载，报错指明用 `read` 的 `offset/limit` 读 SKILL.md。SKILL 文案同步。
- **G5 build exit 核验**：构建脚本调用后的结果或 `job/settled`（label 含 build/make/npm）出现非零 exit（`[exit 1]` / `exit code: 1`）→ `coding:build-exit-check`（order 135）固定提醒禁止报成功并直接重跑核退出码；exit 0 清除。SKILL 要求查 `$LASTEXITCODE`、不用 `2>&1 | Select-Object` 掩盖退出码。未改 `motor_control` 文件。
- **G6 team tokens 快照口径**：team-usage 之后若执行了非 team-usage 的成功工具 dispatch，置 `teamUsageStale` → `coding:team-usage-stale`（order 134）固定提醒重收并标注快照覆盖口径；重收后清除；纯文字问答不会误触发。
- 新增测试：focus +5、review-skill +1（共 +6）。

### 验证
- `focus.test.mjs` → 49 pass；`review-skill.test.mjs` → 20 pass。
- `npm test --silent` → **tests 226, pass 225, fail 0, skipped 1**。
- `npm run check:upstream --silent` → OK；`git diff --check` → 0。
- 状态机端到端模拟（先 guard 后执行）：无快照删除被拒 → 跑 snapshot 后放行删除与 edit → 无 diff review/team-usage 收尾被 steer → 补齐后收尾放行（6/6 断言通过）。
- 未提交、未推送；固件未改动、未烧录。

### 未验证/限制
- 未重启 DSH；新 guard 与 `agent/turn-stopping` steer 尚未在真实 DSH 模型回合中端到端跑过（steer 上限 2 次/轮，兜底防死循环）。
- 快照证据按命令文本识别（backup snapshot / Copy-Item 到 backups），未逐字节核验备份目录完整性；依赖模型不伪造备份路径。

## 2026-12-23 v7.53（修 v7.52 机械门的真实会话误伤与 P1/P2 全量收口）

### 依据（session-cb8bdc8c，重启 DSH 后 v7.52 实测）
- v7.52 的正效果得到验证：`skill` 分页重载被制止（code-review 仅首载 seq20 + prune 后一次重载 seq32）；跨 turn work-state 提醒有效（updates=4，goal 正确演进）；T4 源码 18 次 edit/write 在快照后 0 误拦；两份回滚备份内容真实且早于修改。
- 但暴露了 v7.52 自身实现的 6 类误伤（均已用事件重放和状态轨迹逐点复现）：
  1. 扫描 `assistant/message` 和 `run_code` 外层 JS 代码字符串里的 `Remove-Item`，加上未过滤被拒 dispatch，把 T1 一次被 guard 拒绝执行（seq368）的删除记成已编辑（seq366 `edited=true`）→ turn-stopping 在 seq387 对只读审查误 steer → 随后撞上 seq404 review budget STOP。
  2. `isShellMutationText` 不剥离引号，把 seq589/824 报告标签 `'DEL '+$rel` 当成删除命令，在同一循环里把刚置 true 的 `teamUsageAfterEdit` 又改回 false → T4（seq600）与 T7（seq834）重复多收 steer。
  3. build exit 检测正则含裸单词 `build` 且 `buildCmdSeq` 用后不清：seq63/64 目录搜索 job（label 含 `'backup|build\\|...'`）exit 1 被误判构建失败 → `coding:build-exit-check` 在只读审查里 seq71–340 连挂 10 次。
  4. steer 用 `source.kind='user'` → 冒充用户消息并劫持会话自动标题为 `Closeout blocked by verification gate`。
  5. 根目录临时副本 `.review-skill.md` 删除被快照门拦下且残留；`Copy-Item` 覆盖目标不视为变更；`$bk` 变量路径备份不识别。
  6. work-state 的 `mergeSemantic` 只认 `facts` 与对象 todos，模型 4 次写 `confirmedFacts` 和字符串 todos → 4 次更新后投影 `facts=0`。

### 变更
- **事件源收窄**：gate/team-usage 调用闩锁（triage/check-ledger/verify-quotes/team-usage）保持支持 `run_code`（v7.38 行为不变）；而**源码编辑、diff review、快照证据、build 命令、team-usage-stale 判定**只来自真实非错误执行事件——`tool/ptc-dispatch` 且 `!isError`，native 直接 `tool/call`（非 `run_code`）先缓存在 `pendingNative`、等对应 `tool/result` 无错才计入；被 guard 拒绝或报错的一律不算。shell 判定只读 `pwsh`/`bash` 的 `command`（`shellCommandOf`），不读 `run_code` 的 `code`。
- **语句位置解析 + 变量代入**：shell 变更只匹配语句/分号/大括号后的命令头（`shellCommandStatements`），标签 `'DEL '+$rel` 不匹配；`resolveShellVars` 把 `$bk='...backups\\...'` 代入后续 Copy-Item 目标。`isDiffReviewCall` 去掉 `check-ledger.mjs`/`verify-quotes.mjs`（那是门禁不是 diff review）。
- **build exit 精确化**：`isBuildCommandText` 只认 `build.cmd/ps1/sh`、`make`、`npm test/run` 调用形状；`tool/result` 消费一次后立即把 `buildCmdSeq` 清零；`job/settled` 同样用 `isBuildCommandText(label)` 判定。
- **turn-stopping 协调与非用户 source**：`state.wrapAtStep !== null` 或 review/implement 预算 gate 已为 `STOP` 时**不强 steer**（预算门负责收口，避免 T1 那种互撞）。steer 消息改为 `source: { kind: 'coding-focus', form: 'notice', summary: ... }`——已核对宿主 `dsh-session-title` 的 `sessionTitleUserMessageOf` 与 `onUserMessage` 只认 `source.kind === 'user'`，自定义 kind 不会触发或污染标题，按宿主契约显示为紧凑通知行。
- **快照豁免与 Copy-Item**：`isScratchReviewPath` 覆盖根目录 `.review-*` 临时文件（含 `.review-skill.md`），guard 放行删除且不计入源码编辑。`Copy-Item` 目标落在 backups/scratch/构建产物视为快照复制（豁免），否则视为覆盖变更需快照。`isSnapshotCommand` 代入变量后识别备份目录目标。
- **work-state 兼容**：`mergeSemantic` 在 `facts` 缺省时回退读 `confirmedFacts`；`normFacts`/`normTodos` 接受字符串元素。提醒文案改为明确 JSON 字段名 `facts ([{"text":"...","file":"..."}])` 与 `todos ([{"text":"...","done":false}])`（保留原有测试匹配的句首）。新增测试 6 条（focus +4、work-state +1、review-skill +1），旧测试零放宽。
- **SKILL（code-implement）**：Locate 要求改前先确认用户实际编译的工程树（如 IDE `D:\ST32_MX\000` vs 工作区 `motor_control`）并用工具读数比对候选 `main.c` 大小/行数/mtime；Deliver 要求所有行数/字节数/哈希取自末次编辑后的工具读数，不手抄。
- **清理**：核对根目录 `.review-skill.md` 与当前 SKILL 正文前 27,453 字符 100% 一致后，仅删除了该临时副本文件。

### 验证
- `focus.test.mjs` → 53 pass；`work-state.test.mjs` → 24 pass；`review-skill.test.mjs` → 21 pass。
- `npm test --silent` → **tests 232, pass 231, fail 0, skipped 1**；`check:upstream` → OK；`git diff --check` → 0。
- 在 `session-cb8bdc8c` 原始事件流上回放新版代码并在原 5 个 steer 插入点探测：
  - seq387（T1 只读误 steer）→ 现在 **不 steer**（`edited=false`），不再引发后续预算 STOP 互撞。
  - seq582、seq817（确实缺 shell diff review）→ **仍 steer**，但只点名缺 diff review（team-usage 已收到）。
  - seq600、seq834（在 seq589/824 做了 Compare-Object 且重收了 team-usage）→ **不再 steer**。合计从 5 次（多数误伤）变为 2 次合理提醒。
  - 整场 `buildExitNonZero` 零误触发；work-state 重放 `facts` 由 0 恢复为末次 block 实际的 3 条。

### 未验证/限制
- 上述验证是真实历史事件重放（证明状态机与 steer 决策正确），steer 改自定义 `source.kind` 后的宿主落盘与 UI 紧凑行显示未在重启后的真实模型回合里端到端跑过。
- `run_code` 内直接用 Node `fs.writeFile` 改源码不经过工具 guard，快照门不拦截（也不再靠扫 JS 源码误判）；这是明确保留的边界。
- 未改 `motor_control` 与 `D:\ST32_MX\000` 固件源码，未烧录；IDE 内手工改过的 `subdir.mk`/`objects.list` 仍建议用户在 CubeIDE 里 F5 重生成核对。

## 2026-12-23 v7.54（账本归属绑定防串账本、wrap-up 参考可读、prune 重载封顶、SKILL 防宏误报）

### 依据（session-1c5baccc，v7.53 后实测）
- v7.53 在只读审查会话里表现干净：turn-stopping steer 0 次、快照误拦 0 次、build-exit 误报 0 次、会话标题正常（「能否用于比赛」未被抢占），work-state updates=2、facts=3、5 个 todo 全勾。
- 但审查门禁被“串旧账本”骗过：本轮第 13 步 `triage.mjs` 扫 25 个文件/109 条提示却未加 `--ledger` 写账本；第 25 步预算 STOP 后第 26 步读 `references/ledger.md` 与 `report.md` 被 wrap-up 拦 `read` 拒掉；第 27 步跑 `check-ledger.mjs --help`；第 28 步 glob 搜到旧会话 `.review-scratch/core-20261223-1545/ledger.json`（旧 10 文件版、84 triage、findings 0）跑出 `ledger: OK` 与 `verify-quotes 0/0` 充当本次门禁——而报告正文给了 10 条带 file:line 的建议，还没用 v7.48 结果卡开头。
- 报告建议 2「HSE_VALUE 25MHz 与 8MHz 重定义」是假误报：源码 `stm32f1xx_hal_conf.h:75–81` 有 `#if !defined(HSE_VALUE)` 外层保护及 `#if defined(USE_STM3210C_EVAL)` / `#else` / `#endif` 分支；模型用 Select-String 只取匹配行、丢了条件编译上下文，自己标“未核对注释状态与行号”仍写入报告并重复两次。
- `skill(code-review)` 加载 3 次（seq19/32/52）：连续 prune 每次都重新打开一次 `pruneReloadAllowance`。

### 变更
- **G1 账本归属绑定（`focus.js`）**：
  - `state.writtenLedgers` 记录本会话中由 `triage.mjs ... --ledger <p>` 或 `write`/`edit` 实际写入的 `ledger*.json` 路径（规范化、跨 turn 保留）。另兼容旧测试：跑过 triage 时默认可用规范路径 `.review-scratch/ledger.json`（不接受其他子目录旧账本）。
  - `scriptPositionalArg` 提取传给 `check-ledger.mjs` / `verify-quotes.mjs` 的位置参数文件；`--help`/纯 flag 调用不再武装 `gateLedgerCmd`/`gateQuotesCmd`。
  - `ledger: OK` 只有在传入账本路径属于本会话写入账本时才置 `gateLedgerPassed=true` 并记下 `ledgerOkPath`；`verify-quotes.mjs` 必须跑在**与刚通过 `check-ledger` 相同的路径**（`gateQuotesPath === ledgerOkPath`）且 0 fail 才置 `gateQuotesPassed`。门禁提醒文案明确禁止用旧 `*ledger*.json` 或 `--help` 顶替。
- **`check-ledger.mjs` `--expect-triage`**：`checkLedger(data, options = {})` 新增可选 `options.expectTriage`（非负整数，对应不含 header 的 `A+B+C` triage 条目数，即打印出的 `triage M`；不等于 `ledger.triage.length`，后者为 M+1），不符时报错。CLI 新增 `parseCliArgs` 支持 `--expect-triage <N>` 与 `--expect-triage=N`（非法值 exit 2，help 文案同步）。
- **G2 wrap-up 受限参考模板可读**：预算 STOP 拦 `REVIEW_EXPLORATION_TOOLS` 时，若在 wrap-up 窗口内（未超 `wrapAtStep + allowance` 的硬收尾步数）且目标是 `skills/*/references/*.md`（`isSkillReferencePath`），放行并计数 `refReadsAfterGate`（每轮最多 4 次）。源码读取照拦，硬 wrap-up 步数耗尽后全部照拦。
- **G3 prune 重载额度按会话封顶**：新 `state.pruneReloadUsed`（会话级、不随 prune 或 turn/start 重置）。`compaction/prune` 只在 `!pruneReloadUsed` 时给一次 `pruneReloadAllowance`；消费后置 `pruneReloadUsed=true`。guard 的 `allowedReload` 同时要求 `prevCount < 2`，全会话 `code-review` 最多加载 2 次。SKILL 的 `pruneNotice` 文案（v7.46 测试断言）保持不变。
- **G4 SKILL / references 规则**（保住 `SKILL.md` 全文件长度 ≤28,000，实测 **27,991** 字符）：
  - `references/ledger.md` 新增「Ledger ownership and binding (v7.54, hard)」节：`triage --ledger` 一次账本原则、禁止搜旧 `*ledger*.json` 过门禁、`--expect-triage <M>` 用法与 M=A+B+C 口径、尽早读 `ledger.md`/`report.md`。
  - `references/report.md` 补结果卡与 work-state 共存规则（结果卡在最前，work-state block 放消息末尾也会被解析）与 findings/triage 计数一致性（账本 findings 0 时不得顶着列一串编号缺陷）。
  - `references/evidence.md` 新增「Macro / #define context rule (v7.54, hard)」：宏/`#define` 类结论必须回读前后 ≥8 行（`read` offset/limit 或 `Select-String -Context 8,8`）确认 `#if/#else/#endif` 分支；`HSE_VALUE` 条件编译与 `_Min_Stack_Size`（链接期保留符号，不是 `_estack` 栈顶大小）作为正反例写入。
  - `SKILL.md` 加一条短指针指向 `evidence.md` 和 `ledger.md`，`code-implement` 不改。
- 新增测试 5 条（focus +3、check-ledger +1、review-skill +1），**旧测试零修改、零放宽**。

### 验证
- `focus.test.mjs` → 56 pass；`check-ledger.test.mjs` → 32 pass；`review-skill.test.mjs` → 22 pass。
- `npm test --silent` → **tests 237, pass 236, fail 0, skipped 1**。
- `npm run check:upstream --silent` → OK；`git diff --check` → 0。
- 未提交、未推送；固件源码（`motor_control` 与 `D:\ST32_MX\000`）未改、未烧录。

### 未验证/限制
- 未重启 DSH；账本路径绑定与 wrap-up 参考读取在真实会话中的表现需重启后实测。
- 路径绑定基于工具入参里的相对/绝对路径字符串规范化（统一小写与斜杠），未做真实文件系统 `realpath` 解析；符号链接/等价路径写法差异未覆盖。

## 2026-12-23 v7.55（防“只发进度文字就结束未完成审查”）

### 依据（session-9e4a271a）
- 该会话 1 turn / 16 步 / 94.7 秒即结束，`turn/end` 记 `completed`，但最后一条助手消息（seq199）只有 `[reasoning, text]`、**没有任何 tool call**：文本是中文进度句 + 一个规范的 ```work-state``` 块（todos 里 4 项 `done:false`，源码一个 `.c` 都没读）。会话标题因此始终是「（未命名）」（首条用户消息是纯图片、无文本，整场 0 个 `session/title` 事件）。
- 模型当时自己的 reasoning 原文：`I need to emit one now with a one-sentence progress update, then tool call.` —— 它本打算发完文字继续调工具，但生成在 text block 后就停了。
- 推手是两条提醒同时挂在最后一个上下文快照里（seq198）：`coding:progress-reminder`（“Before your next tool call, tell the user in one sentence …”）与 `coding:work-state-missing`（“Emit one now in your assistant message: ```work-state``` …”）。两条都催“发消息”，但没说“必须和工具调用同一条消息”，于是模型把进度句 + work-state 拼进一段 text 就收尾了。
- 同场还暴露效率损耗：前 3 步工具结果被上下文裁剪器连续 prune（seq21/34/44），v7.54 的 prune 重载封顶生效（`skill(code-review)` 只加载 2 次），模型改用 `fs.writeFileSync` 把 skill 正文落到工作区根目录 `.review-skill.md` 再分页读。

### 变更
- **G1 提醒措辞**：`PROGRESS_START` / `PROGRESS_AFTER_SPEECH` / 两条 `coding:work-state-missing` 文案都补上同一句硬约束：**“Put that message / Emit it in the SAME assistant message that also calls the tools — a progress message (or work-state block) without a tool call ends the turn, so never end the turn with progress text alone while work is unfinished.”**（保留旧测试依赖的关键词与句式结构。）
- **G2 未完成审查的 turn-stopping 兜底**：新增 state `reportSeen` / `openTodos` / `sawToolCallAfterPrompt` 与 `REPORT_MARKERS`（结果卡 `**结果卡**`/`**Result card**`、`## Final report`、`## 审查结论`、`## 1. Conclusion`、`## 结论`）。`agent/turn-stopping` 时：若处于 review 回合、**没产出结果卡/报告**、且 work-state 里仍有未完成 todo，则用非 user 的 `coding-focus`/notice source steer 一次，把模型拉回去继续读文件并出报告。复用同一轮的 `stopSteers < 2` 硬上限（与改后 fix-verify 门共享），预算已进入 wrap-up/STOP 时不 steer（预算门负责收口）。
- **G3 清理**：工作区根目录 `.review-skill.md`（27,528 字节）删除前与当前 `code-review/SKILL.md` 正文逐字符比对 **100% 一致**，确认为临时副本后删除（只删这一个文件）。

### 验证
- `focus.test.mjs` → 58 pass（新增 2 条 v7.55：文案同消息要求 + turn-stopping 兜底/报告已交付不拦/预算 STOP 不拦）。
- `npm test --silent` → **tests 239, pass 238, fail 0, skipped 1**。
- `npm run check:upstream --silent` → OK；`git diff --check` → 0；`.review-skill.md` 已不存在。
- 未提交、未推送；固件源码未改、未烧录。

### 未验证/限制
- 未重启 DSH；新提醒措辞与 turn-stopping 兜底在真实会话中的效果未实测。
- 兜底判定依赖助手文本里出现结果卡/报告标题标记（`REPORT_MARKERS`）与 work-state 的 `todos`；若模型用其他标题或把 todo 全标 done 而未真正完成，仍可能漏判。
- 兜底最多 steer 2 次/轮，模型若连续两次都只发文字不调工具，第三个回合仍会以 `completed` 结束（与旧行为一致）。

## 2026-12-23 v0.2.0（v7.42–v7.55 汇总发布）

- 包版本从 `0.1.0` 升到 `0.2.0`，内容为 v7.42–v7.55 的审查/实现链路加固（work-state 跨轮维护、账本归属绑定与 `--expect-triage`、改前快照与改后 diff review/team-usage 硬门、重复 skill 加载拦截、build 退出码核验、prune 重载封顶、同消息工具调用纪律、未完成审查兜底续跑、新增 `grill-me` 技能）。
- 详见下方 v7.42–v7.55 各条目。
- 发布说明文本见 `docs/RELEASE_NOTES_v0.2.0.md`；插件市场目录条目建议文案见 `docs/CATALOG_ENTRY_proposed.yml`。

## 2026-12-23 v0.2.0 发布（GitHub Release 分发）

- Release：https://github.com/monikajijibka/dsh-coding-token/releases/tag/v0.2.0 （含资产 `dsh-coding-token-0.2.0.tgz`，296,197 字节 / 42 文件）。
- 安装：`dsh plugin --profile <profile> add https://github.com/monikajijibka/dsh-coding-token/releases/latest/download/dsh-coding-token-0.2.0.tgz`
- 本版**不在 npm 上发布**（npm 已关闭 API 建号、网页注册被风控拦），插件市场目录条目改用 `tarball:` 指向本仓库 Release。
- 详见 `docs/RELEASE_NOTES_v0.2.0.md` 与 `docs/CATALOG_ENTRY_proposed.yml`。
