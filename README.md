# dsh-coding-token

DeepSeek Harness 的编码 Agent 预设与 Token 用量观测插件（bundle，包名 `dsh-coding-token`）。一个插件同时提供：

- **Coding 预设**：专注编码、少走弯路的 Agent 角色与上下文配置；
- **Token 用量观测**：会话投影、会话面板区块与 `/tokens` 命令。

适配的 DeepSeek Harness 版本见 `package.json` 的 `engines.dsh`（`^0.3.0-rc.2`）。

## 功能特性

### Coding 预设（`coding`）

- **专注编码的工具面（正向允许清单）**：只保留 Coding 需要的宿主工具（`run_code` 批量调用、文件读写与搜索、`pwsh`（Windows）/ `bash`（其他平台）、子 agent、作业、提问、技能与网络等，见 `tool-policy.js`）；其余工具一律默认隐藏，不再依赖静态黑名单。官方 `@deepseek-ai/dsh-cua` 直接注入每个 Agent 的 `cua_run_code` 由 Coding 专属的过滤 PTC root（`dsh-coding-token/tool-registry`）从 SDK/程序绑定中移除，并以执行 guard 兜底拦截；第三方 `stm32_wave` / `stm32_wave_action` 等不在允许清单内，不会再漏进 Coding。
- **工作纪律 persona**：先定位再精读、最小 diff、改后验证、独立操作合批；按需委派子 agent；结论先行；用红绿验证与三行交代防止“以通过换正确”。
- **上下文与输出预算**：tool-result-pruner 阈值收紧为 `4096 / 2048 / 512` 字符（仅在 compaction 触发时生效）；通过 `agent/request` 钩子为 Coding 请求设置输出上限（默认 `32,768` tokens，包含推理输出）。
- **运行时进度提醒**：连续若干工具步没有可见回复时，注入一条简短提醒，避免长时间静默；focus 层的自有 prompt 过滤、输出封顶与进度跟踪均为 fail-open，自身失败时告警一次并回退宿主行为。
- **运行时动态派生预设**：加载时从已安装 DSH 的官方 `ptc` 声明派生 Coding 预设——官方行原样继承（模块新增、改名、配置变化自动跟随），只替换/合并 Coding 自有行（persona、技能目录、pruner 阈值、subagent interrupt、自定义 PTC root，并追加 `coding-focus`），按 id+模块名排除 Coding 有意不挂载的 schedule/goal/plan/workflow/document/plugin-manager 行。首次发布在后台运行、不阻塞 Host boot；每次解析 Coding 预设前及 `loader/volatile-update` 时检查声明变化（5 秒超时上限，无定时轮询）。官方声明读不到、解析/派生失败或注册失败时回退随包静态快照 `presets/coding-static.json`，更新失败保留 last-good。发布成功或回退时通过 info 日志记录实际生效来源 `source=`（`live-official-ptc` / `static-fallback` / `last-good`）及摘要（upstreamRows / derivedRows / excluded / tool-registry，回退含 reason），便于排查实际运行路径。
- **上游契约自检**：随包记录已验证的 DSH 官方 `ptc`/`base` 预设声明快照（`compatibility.json` + `test/fixtures/upstream/`）与 Coding 观察到的工具/段落基线；`npm run check:upstream` 校验静态回退引用的官方模块、正向工具策略（allowed / hidden-per-agent / filtered 分类与预期可见面）、prompt 段落是否漂移。
- **内置 `code-review` 技能**：小/中审查（≤~8 文件）走单 Agent 快速流程；大审查（≥~12 文件或 ≥6 个独立模块，按用户给出的全部文件含头文件与启动文件计数）走 divide-and-verify：2–3 个只读分区猎人子代理各自在窄上下文产出 JSON 候选，每条候选交给独立新上下文的 verifier 尽力反证，主线程只汇总 CONFIRMED 的 finding。带机械预检（`triage.mjs`）、台账结构门禁（`check-ledger.mjs`，含路由/范围、hunter/verifier 记录一致性与 `follows` 复验链）与引文校验（`verify-quotes.mjs`）。大审查给 hunter 设硬预算（约 120 s 内返回 JSON，最多约 30 s 宽限后 interrupt 并换更窄分区），协调者等待期不深读、不重推 hunter 范围且不轮询；verifier 对原候选判 REFUTED/UNVERIFIED 但给出 `corrected_claim` 且 `corrected_severity` 为 P0/P1/P2 时，修正版必须作为新候选交给不同的新 verifier 按 `follows` 链复验；`files_read` 只计主线程与子代理实际读取的请求文件，未读文件记入 `files_unread`（文件+原因）；定量结论须按触发状态的实际动力学推导，限幅只作上界。v7.21 进一步要求：hunter 每次 spawn（含替换）使用独立 120 s 时钟与 spawn+150 s 硬截止，wrap-up 后不得继续拖过 stop；`wait_agent` 非超时返回后禁止再 `list_agents`（仅超时或 interrupt/replacement 前允许）；台账以每 spawn 一个 `{name, scope, status, replaced_by?}` 对象记录 hunter（含中断/替换关系与 `hunters_spawned/completed/interrupted`、`verifiers_spawned` 计数），报告须打印对应的 subagent 披露行。v7.22 修复范围枚举回归：截图/文件夹树（含折叠的 `Inc`、`Startup`）必须递归统计全部请求文件，`triage` 同时传入源码与头文件目录（如 `build/Core/Inc build/Core/Src`），不得把 `Core` 缩成展开的 `Src/*.c`（`files_scanned` 可小于 `files_requested`）；hunter wrap-up 后只等待剩余宽限（`stop_at - now`），等待返回后到 `stop_at` 仍未完成立即 `interrupt_agent`，不得拖过 stop_at；等待须尊重宿主声明的最小超时，剩余宽限不足时到点即中断而非补齐超时。v7.23 进一步：verifier 结论拆分 `mechanism`/`reachability`/`severity` 三维（机制成立不得因严重度分歧被整体否定）；状态机/门控审查强制状态转换表并按命令最终效果判定；每轮台账带唯一 `review_id` 防旧台账污染；文件覆盖升级为逐文件 `complete/partial/unread` 清单；嵌入式专项 sweeps 拆到 `references/embedded.md` 按需加载。v7.24 进一步：严重度锚点机械化（`reachability=FAULT_ONLY` 判 P0/P1 必须附非空 `escalation_evidence`，否则按 CPU-fault+IWDG 默认 P2；`UNREACHABLE` 不可编号 P0/P1）；状态转换表写入台账 `state_transitions`（5 列均非空，divide 至少 1 行）且报告打印；被中断且无替换的 hunter 必须记 `taken_over_by`（如 lead）并在披露行列全；wait 被其他 hunter 唤醒不得重置其余 hunter 截止时间；批量启动 verifier 前预检并发上限，启动失败不计入 spawn 计数。v7.25：技能正文精简为约 30k 字符核心，台账/高产出清单/证据/报告/嵌入式专项拆到 `references/` 按需加载；同一审查只加载一次 `code-review` 不重复调用 skill；verifier 预算机械化（每个 verifier 最多 2 个相关候选、全审查最多 12 个 verifier 会话，低危/超出预算候选转未验证建议）；批量启动前的 `list_agents` 容量预检列为 wait/list 规则例外；hunter 输出预算收紧为约 6 步/12k tokens 并要求临近上限立即返回；报告需写明实际模型 provider/model/reasoningEffort，模型切换时不得把差异全归因于流程版本。v7.26：`model` 必须写 `provider/model`、`reasoning` 必须写宿主实际档位（不得用 `default` 占位）；任何 P0/P1 均须非空 `escalation_evidence`（新增 NORMAL_INPUT reset 类默认 P2、yaw-hold 设计接受条件、seq 撕裂默认 P3 建议等稳定锚点）；原 corrected P3 被 follow-up 升级为 P0-P2 时 follow-up 须带 `escalation_evidence`；divide 细则移至 `references/divide.md`，SKILL 核心 32.3k→23.7k 字符。

- **内置 `team-coding` 技能（v7.28，用于改代码）**：把子代理协作纪律从只读审查扩展到实现任务——仅当存在 ≥2 个独立写范围/大任务时分派最多 2–3 个 implementer；Lead 先写 brief（目标/非目标/验收/互斥写范围/预算/禁止提交推送），实现者只改自己范围并按「完成/改动/证据/风险未覆盖」交付；Leader 必须自己读实际 diff、跑构建/测试、整合并负责最终报告；支持接手/replacement brief 与两次失败上报；小改动仍自己做。审查仍用 `code-review`。
- **审查侧 brief/替换判据（v7.28）**：`references/divide.md` 增自包含 brief 模板、替换 hunter 的成本判据（剩余范围小则 Lead `taken_over_by` 接管，不为凑数硬补）、replacement brief 必带上一轮剩余/排除范围、两次追证不闭合返回 UNVERIFIED/[] 并说明缺哪段证据；hunter 行段尽量互斥避免重复阅读。
- **审查降本与 diff 复核（v7.29）**：全量 divide 审查设总预算——主线程目标 ≤~30 步、团队合计 ≤~3M tokens；hunter 收紧为 warn_at=spawn+120s、stop_at=spawn+150s、≤~4 assistant steps / ≤~8k 输出；`wait_agent` 单次 timeout ≤120000ms，任何 wait 错误/超时都按原 spawn 重算截止，到 stop_at 立即 interrupt，到预算/截止只保留 CONFIRMED 并报告未覆盖。新增 fix-verify / diff review：复核刚改的修复或少数变更文件时用 `git diff` 等列变更文件与 hunk，`files_requested` 与 triage 只含变更文件，默认单 Agent fast path，不派 3 个 hunter、不重读全部未变文件；只有 diff 很大或独立模块才 divide，修复轮默认只审变更 hunk（除非明确要求全树重审）。纯只读 review 不再加载 `stm32-workflow`（用 `references/embedded.md`）；`team-usage` 在 `check-ledger`/`verify-quotes` 后作为最后一次工具调用收尾，避免早期快照漏算；`elapsedSec` 忽略 `plugin:*` 事件。
- **v7.30 执行门禁**：`code-review` 的 catalog 描述要求在纯只读审查中不加载 `stm32-workflow`，STM32 检查改用 `references/embedded.md`；`stm32-workflow` 仍完整保留供烧录/构建使用。`team-usage.js --gate` 读取 `lead.calls` 与 `team.totalTokens`，到 30 步或 3M tokens 就返回 STOP（exit 3）；divide 流程必须第一波 hunter 后、每次 verifier/replacement 前检查，STOP 就不再 spawn/wait。修复回合结束前必须重新收集最终 team-usage，并按 code-review 的 fix-verify/diff 模式复核变更 hunk，不能复用旧快照。
- **v7.31 运行时硬门禁**：`coding-focus` 在 code-review 当前 turn 跟踪 assistant 步数与 review 以来团队 token；达到 30 步或 3M tokens 时，`ctx.tools.guard` 在真正执行前拒绝新的 `subagent`/`subagent_fork`/`wait_agent`（`interrupt_agent` 仍允许），不再依赖模型主动调用 `--gate`。`compaction/prune` 后通过 runtime context 重注一次“不重载 skill/reference，使用已有 checklist”，避免 prune 后重复加载。
- **v7.32–v7.34 提速降本与长任务连续性**：新增 `codingWorkState` 投影（可压缩恢复的工作状态：目标/约束/证据/待办，编辑后旧证据自动失效、重复读取与停滞检测）与审查→实现紧凑交接；审查路由新增 `single`（大审查单 Agent + 完整机械门禁，便宜不再等于跳过校验），默认单 Agent、按风险/独立性选 divide；新增 `code-implement` 实现技能（根因/调用方/状态机/复现用例/复用构建入口/真实 diff 复核/修后重收用量）；`team-usage` 短 TTL 缓存避免预算检查反复读日志，分阶段输出目标保留 32768 长思考上限；附固定长任务/编码离线评测。
- **v7.35 执行修正**：修正 work-state 注入（`systemPrompt` 加入 inject，active 后 context 真正进入模型）并把 `work-state` 标记语法内联到 SKILL；`duplicateReads` 改按 (path, offset, limit) 行范围判定；新增 single 路由 25 步 / 2M 预算门（强提示收口并拒绝 read/grep/glob，write/pwsh/interrupt 仍可用）；single 也要求最终 team-usage 且修后重收；`code-implement` 明确修后走 fix-verify，并要求“先快照后改”的备份硬规则。
- **v7.36 宿主强制收口**：review 回合 `turn/end` 若未跑 team-usage，会在下一请求以 `coding:team-usage-required` context 强制提醒补齐并报告总账；编辑回合 `turn/end` 后以 `coding:fix-verify-required` 要求走 code-review fix-verify/diff review 并重收用量。single 预算门改为 **25 步 + 3 步收尾豁免**：25 步/2M 后只准收尾工具，超过 25+3 步除 interrupt_agent 外全部拒绝，迫使输出最终报告。
- **v7.37 收口补全**：work-state marker 在可见 text 中找不到时回退解析 reasoning 块；focus 追踪 triage.mjs / check-ledger.mjs / verify-quotes.mjs，review turn 结束缺任一即在下一请求列出缺失并强制补齐；source edit 后立即挂 fix-verify 提示（不等 turn/end，`.review-scratch` 台账写入不误触发）；team-usage 收集后强制报告 `team tokens:` 行。
- **v7.38 证据化收口**：门禁/用量/差异检测同时识别 `pwsh` 与 `run_code`（含字符串参数）的脚本文本；修复回合（code-implement/team-coding）有独立预算门（15 步 / 1.5M + 3 步收尾）；fix-verify 需在编辑后真正跑过 diff 复核才算完成，仅加载 skill 不再清除；check-ledger/verify-quotes 需结果通过（`ledger: OK`、`summary: N pass, 0 fail`）才算完成；收尾期若义务未完成则同时拒绝 spawn/wait，并在宽限耗尽时要求最终报告列出未完成项。
- **v7.39 判定收紧**：脚本“执行”统一要求调用形状（`node`/`npx` + 脚本路径），`Get-Content`/`Select-String`/注释提及不再算执行，`npx team-usage.js` 可识别；diff 复核证据只认脚本工具，`apply_patch` 补丁正文里出现 `git diff` 不再清除 fix-verify；check-ledger 需 `ledger: OK (findings <数字>` 才算通过（读源码文本不算）；删除 `isCodeReviewSkillEvent` 死代码。
- **v7.40 宿主工具适配**：`sessions_list` / `sessions_read` / `sessions_search` 从拒绝列表移入 Coding 白名单，读取其他会话不再需要手工解压存档；`session_send_message` 仍被拒。上游契约不变（`check:upstream` OK、0 WARN）。
- **v7.41 安全加固与审查修复**：合入 `fix/ptc-registry-fail-closed`（PTC root 不再回退到未过滤官方 root；日志/投影有界读取、拒绝符号链接与路径穿越、catalog 去重与上限；work-state 按不可信 JSON 渲染）并修复其两个回归（`renderWorkState` 缩减结构化字段以保证 payload 合法 JSON ≤1500 字符；handoff 保留 findings/files/locations/invariants/checks/risks）。`parseEvents` 仅容忍末尾未写完的半行；新增 GitHub Actions 测试 workflow（Node 24，`npm test`）。
- **v7.42 残差式 work-state 修正**：把 work-state 的 `Stagnation ... N steps` 与 `Note: N repeated read(s)` 计数改为阈值分桶（4/8/16…；1/2/4/8…），同一桶内 runtime-context 文本逐字节不变，只有越阈才重发一条新修正；真实会话快照重放中 work-state 文本变化 30 → 15 次，重发字符 −46.3%。
- **v7.43 grill-me 任务卡式拷问**：内置 `skills/grill-me`（仅用户触发，`disable-model-invocation: true`）。保留 design tree / frontier / rounds 方法；每轮先输出任务卡（Goals/Constraints/Acceptance/Context/Open questions，G1/C1/A1/K1/Q1 编号），再用 `ask_user_question` 逐项提问（推荐答案第一并带 (Recommended)），等回答后再下一轮；最终任务卡确认前不行动。
- **v7.44 预算门文案冻结**：预算门 context 改用阈值标签（`lead steps limit 25 reached` / `team tokens limit 2000000 reached`），去掉 `(N left)` 倒计时，触发后文本保持稳定；重放会话快照变化 30→27 次（少 5,393 字符）。
- **v7.45 审查质量缺口**：triage 新增 section F（scanned .c 不在 Makefile C_SOURCES → build-coverage 检查）；code-review work-state 标记改为强制；single-review 预算在 20 步提前发出固定 warning（留步数给 ledger/verify-quotes/team-usage 门禁）。
- **v7.46 prune 死锁修复**：code-review 正文被 prune 且尚未写 checklist 时允许重载 skill 一次并立刻写 checklist；已写 checklist 则不重载；SKILL 提示加载后先写 checklist。
- **v7.47 缓存导向**：persona 与 code-review SKILL 增加 reasoning 输出纪律（不在 reasoning 里起草报告），并禁止一次性 `inspect()` 整段 skill/大文件输出。
- **v7.48 结果卡结论**：code-review 报告最前加一张紧凑「结果卡」（判定/范围/门禁/未验证），再按原七节展开。
- **v7.49 机械提醒与纪律**：focus 增加 output-bloat 提醒与 75% token 预警；SKILL 加不要重读/child_process 用 pwsh/team-usage JSON 解析；triage 支持 `--makefile`。
- **v7.50 预算与 team-usage 修复**：`--workspace --recent` 在 single 路由能选到 session；implement 预算改按 uncached 计数并加 75% 预警。
- **v7.51 work-state 与 hunk 提醒**：加载 coding skill 后 2 步仍无 work-state block 时，focus 注入固定提醒；apply_patch 因旧行不是整行被拒后，下一次请求提示单行文件改用 edit 唯一子串或整行；code-implement SKILL 同步写明。
- **v7.52 改代码链路六项加固**：work-state 跨 turn 提醒更新目标与待办；源码编辑和删除前无快照会被 guard 拒绝；编辑后缺 diff review 或重收 team-usage 时 turn-stopping 钩子会续跑（每轮至多 2 次）；禁止用重复 `skill` 加载分页（改用 `read` offset/limit）；`Build OK` 但退出码非 0 会触发核验提醒；team-usage 后继续执行工具会提示重收最新快照。
- **v7.53 误伤根因修复**：编辑/快照/diff 判定只认真实执行且未报错的工具事件（不扫 `run_code` 脚本字符串，被拒调用不计入）；shell 动词按语句位置识别（不误判 `DEL` 标签），build 提醒只认真实构建命令；预算 STOP 时不强 steer，续跑消息改用通知型 `source` 不再抢占会话标题；work-state 兼容 `confirmedFacts` 与字符串待办；SKILL 要求改前确认真实构建/IDE 工程路径。
- **v7.54 账本归属与防误报**：`check-ledger`/`verify-quotes` 只在本次写入或 `--ledger` 生成的账本路径上计数（`--help` 或旧账本无效），`check-ledger.mjs` 支持 `--expect-triage <N>`；预算收尾窗口内可限量读取 SKILL `references/*.md` 模板；prune 重载额度按会话封顶一次；SKILL 要求宏类结论回读 `#if` 上下文、不拿旧账本过门禁、编号结果与账本一致。
- **v7.55 防提前收尾**：进度说明与 work-state 块必须和工具调用放在**同一条**助手消息里（只发文字会结束回合）；审查未产出结果卡且仍有未完成 todo 时，回合结束会被自动拉回继续（每轮至多 2 次，预算硬停时不打扰）。
- **子代理时间账（v7.28）**：`team-usage.js` 为每个子代理输出 `elapsedSec`（catalog 创建→最后执行事件的墙钟跨度，忽略 `plugin:*` 更新，缺日志为 null）与总/平均/最慢/中断耗时汇总；这是墙钟跨度，可能包含等待与空闲间隔，不等于纯执行时间。

以上改动仅在 `coding` 预设范围内生效，不影响同一 profile 中的其他预设。

### Token 用量观测（`codingTokens`）

- **会话投影 `codingTokens`**：从 `assistant/message` 的 `usage` 累加未缓存输入、输出、缓存读/写、推理 token；工具统计区分模型可见调用（`toolCalls` / `toolErrors`）与 `run_code` 内层 PTC 子调用（`ptcCalls` / `ptcErrors`）；记录 compaction 裁剪次数。
- **派生指标与提示**：prompt tokens、total tokens、cache hit rate，以及低命中率、工具失败、单次响应工具调用过多、结果被裁剪等优化提示。
- **会话面板区块**：显示当前会话的 Token 用量，跟随宿主主题；无数据时自动隐藏。
- **`/tokens` 命令**：不调用模型，直接返回文本摘要；`/tokens team` 额外汇总本会话全部子代理（hunter/verifier）的 Token 与中断浪费。
- **团队总账收集器 `team-usage.js`**：零依赖脚本，读父会话日志的 lead 用量与子代理清单，逐个从子会话投影缓存（回退：子会话日志折叠）取用量，输出团队合计/分角色/中断浪费/每确认缺陷成本；`--json` 结果可写入审查台账 `team_usage` 由 `check-ledger.mjs` 机械校验。

投影是纯同步、确定性、JSON 安全的，可从持久化检查点加重放后缀重建；观测功能注册在宿主层，对同一 profile 的所有会话生效。

## 环境要求

- DeepSeek Harness `^0.3.0-rc.2`（当前上游契约快照在 `0.3.0-rc.4` 上验证）
- Node.js（运行内置技能脚本与单元测试；这些脚本零第三方依赖）

## 安装

安装已发布的 npm 包：

```sh
dsh plugin --profile <profile> add dsh-coding-token
```

也可以从本目录或打包后的 `.tgz` 安装（例如在仓库根目录执行 `npm pack` 后）：

```sh
dsh plugin --profile <profile> add <本目录路径或 .tgz 路径>
```

安装后新开一个会话，在 Agent 预设选择器中选择 **Coding** 即可使用；Token 用量观测会自动启用。

## 使用

### 选择 Coding 预设

新会话默认使用 profile 的预设；选择 **Coding** 后，Agent 将以精简工具面和编码工作纪律运行。预设会按平台自动选用 `pwsh` 或 `bash` 工具。

### Token 用量

- 打开会话的侧边面板，查看 **Token 用量** 区块；
- 在会话中输入 `/tokens` 获取纯文本摘要。

### 内置 `code-review` 技能

技能位于 `skills/code-review/`，在该预设内可被 Agent 自动加载。仓库同时提供三个可独立运行的零依赖脚本（在仓库根目录执行）：

```sh
# C/C++ 机械预检：输出 A–E 候选清单与 guard-bypass / 模式切换线索，可写出 UTF-8 台账骨架
node ./skills/code-review/triage.mjs <src-dir> [<include-dir> ...] [--json] [--scope] [--ledger <out.json>]

# 校验审查台账结构：路由/范围一致、triage 处置非空、hunter/verifier 记录与 finding 引用一致
node ./skills/code-review/check-ledger.mjs <ledger.json>

# 校验审查台账中每条 finding 的引文是否在指定行附近逐字存在
node ./skills/code-review/verify-quotes.mjs <ledger.json>
```

- `triage.mjs` 输出**待核实的线索，不是结论**：
  - A：头文件中声明但没有任何定义的函数（契约缺口候选）；
  - B：被两个及以上函数写入的 `g_*` 全局变量（共享状态/门控候选）；
  - C：被两个及以上函数调用的项目函数（低层 writer/门控候选），并标注每个调用者是包装候选还是直接调用；
  - D：writer-like 函数同时存在包装候选调用者与其他调用者（guard 绕过线索）；
  - E：状态复位函数（coast/stop/clear/reset/disable/zero/off）被名字像单通道/模式切换 helper（solo/single/manual/mode/channel/open/override）的调用者调用（模式切换清理线索：检查它是否清掉其他模式消费的状态）。
  - `--ledger <out.json>` 可直接写出 UTF-8（无 BOM）的审查台账骨架：`{review_id: <本轮唯一 id>, generated_at: <时间戳>, route: "", files_scanned: <triage 扫描数>, files_requested: 0, files_read: 0, files_unread: [], files: [], state_transitions: [], modules: 0, hunters: [], hunters_spawned: 0, hunters_completed: 0, hunters_interrupted: 0, verifiers: [], verifiers_spawned: 0, findings: [], triage: [...], guards: []}`；`--scope` 则递归枚举请求范围内全部文件（含头文件/启动汇编，排除 .git）并按物理行输出 `{file, total_lines}`，用于填 `files_requested` 与 `files` 覆盖清单，其中 `triage` 含 1 行 A/B/C 总数表头 + 每条候选一行 `group|name||` 占位；`files_scanned` 已自动填好，其余路由/范围字段在深读前补全（`files_requested`/`files_read` 计入全部请求文件，含头文件与非 C 文件）。
- `check-ledger.mjs` 校验台账结构：`triage` 必须是 1 行 `A=.. B=.. C=..` 表头 + 每条 A/B/C 一条 `group|name|disposition|reason`（处置须为 `checked-no-issue` 或已存在的 `finding:<id>`，理由非空），findings 的 `id` 唯一且 `file/line/quote/claim/severity` 齐全，triage 与 guards 引用的 finding 必须存在，行数/计数一致；同时校验 `route`（`fast`/`divide`/`fallback`）与 `files_scanned`/`files_requested`/`files_read`/`modules`：达到“≥~12 文件或 ≥6 模块（或 9–11 文件且 >1 模块）”时不允许 `fast`，只有 subagent 能力不可用时可显式用 `fallback` 并给出非空 `fallback_reason`；`divide` 必须列出 2–3 个根 hunter 对象（`hunters` 每项 `{name, scope, status: completed|interrupted, replaced_by?}`；每次实际 spawn 一条，不得把多个 hunter 合并成一条；`replaced_by` 只能指向数组中更靠后的 hunter 条目；`hunters_spawned`/`hunters_completed`/`hunters_interrupted` 与 `verifiers_spawned`（distinct verifier 身份数）必须与数组一致；`fast`/`fallback` 的 hunters/verifiers 与四项计数必须为空/0）和至少一条 `verifiers` 记录（`{candidate, verdict, verifier, reason}`，verdict 为 `CONFIRMED`/`REFUTED`/`UNVERIFIED`），且每个编号 finding 必须有对应的 `CONFIRMED` 独立 verifier 记录，REFUTED/UNVERIFIED 候选不得编号；`files_read + files_unread.length` 必须等于 `files_requested`（每项未读须有非空 `file` 与 `reason`）；verifier 的 `corrected_claim`/`corrected_severity` 必须成对出现，P0–P2 修正版必须由不同 verifier 以 `follows` 指向原候选完成复验（`follows` 悬空或成环报错），二次仍 REFUTED/UNVERIFIED 时仅当没有剩余 P0–P2 修正缺陷才可关闭，CONFIRMED 必须使用编号 finding id。另校验本轮身份 `review_id` 非空（隔离旧台账）、`files` 覆盖清单（每请求文件一条 `{file, total_lines, read_ranges, coverage}`，`complete+partial`=`files_read`、`unread`=`files_unread.length`、总数=`files_requested`，`complete` 须覆盖 1..total_lines），以及 verifier 的 `mechanism`/`reachability`/`severity` 三维（机制 CONFIRMED 不得因严重度分歧被整体 REFUTED）；v7.24 另校验 `state_transitions` 数组每行 `{initial,operation,immediate,next,final}` 均非空且 divide 至少一行，interrupted 且无 `replaced_by` 的 hunter 必须带非空 `taken_over_by`（completed 不得带 `replaced_by`/`taken_over_by`），以及严重度锚点：`FAULT_ONLY` 判 P0/P1 必须带非空 `escalation_evidence`，`UNREACHABLE` 不得为 P0/P1；v7.25 另校验 verifier 预算（每 verifier 身份≤2 条相关候选记录、`verifiers_spawned`≤12）及可选 `model`/`reasoning` 字段非空；v7.26 起 `model` 须为 `provider/model`、`reasoning` 须为 off|minimal|low|medium|high|max|unspecified（拒绝 `default` 占位），任意 P0/P1 均须非空 `escalation_evidence`，原 corrected P3 被 follow-up 确认升级为 P0-P2 时 follow-up 也须有 `escalation_evidence`。通过时输出 `ledger: OK (findings N, triage M, guards K)` 并 exit 0，否则列出错误并 exit 1。
- `verify-quotes.mjs` 读取 `ledger.json` 的 `findings` 数组（`{id, file, line, quote, claim, severity}`），检查每条 `quote` 是否在 `line` 附近逐字出现；**它只验证引文存在，不验证技术结论是否成立**。
- 大审查流程中，`SKILL.md` 要求把文件按模块/风险切成 2–3 个窄域交给只读 hunter 子代理，用严格 JSON 返回候选；每条候选由新上下文的独立 verifier 追完整触发路径并尝试证伪，只有 `CONFIRMED` 才进入编号 finding 与台账 `findings`。台账同时记录每名 hunter 与每条候选的 verifier 结论（包括 REFUTED/UNVERIFIED）；verifier 若给出修正版（`corrected_claim` + P0–P2 `corrected_severity`），必须作为新候选由不同的独立 verifier 按 `follows=<原候选标签>` 复验，只有复验 CONFIRMED 才可编号，复验 REFUTED/UNVERIFIED 且无剩余 P0–P2 缺陷才可关闭。台账同时为每次 hunter spawn 记录对象（含 interrupted/replaced_by 或 taken_over_by），报告须按 SKILL 模板打印 subagents 披露行（每个 interrupted hunter 都要列出：替换名或 lead-takeover）、状态转换表与 corrected follows 结果；批量启动 verifier 前按宿主并发上限预检。v7.24 起 `wait_agent` 被其他 hunter 唤醒不得重置其余 hunter 的 warn_at/stop_at。由 `check-ledger.mjs` 机械核对“每个编号 finding 都有 CONFIRMED 记录、被反证或未验证的候选没有编号、修正版链有合规矩的跟进、hunter per-spawn 计数/替换关系一致”。

## 配置

Coding 预设中的 `coding-focus` 插件支持以下配置（在 `presets/coding-static.json` 的 `coding-focus` 行设置；该静态快照同时是运行时派生的自有行来源与安全回退）：

| 配置项 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `maxOutputTokens` | 正整数 | `32768` | 对 Coding 预设每个模型请求的 `maxTokens` 封顶；请求自带更小的上限时保留较小值。 |
| `progressEverySteps` | 正整数 | `5` | 连续多少个只有工具调用、没有可见文本的步骤后触发一次进度提醒。 |
| `progressReminder` | 布尔 | `true` | 设为 `false` 关闭运行时进度提醒（不注册监听与上下文）。 |

## 项目结构

| 路径 | 说明 |
|---|---|
| `cordis.patch.yml` | Bundle patch：根插件接线（Coding 预设由根插件在运行时动态注册） |
| `index.js` | Host 端：注册 `codingTokens` 投影、`/tokens` 命令与动态 Coding 预设发布器 |
| `presets/coding-static.json` | 随包静态 Coding 预设快照：安全回退与自有行配置来源 |
| `preset-derive.js` | 纯函数：从官方 `ptc` 声明派生 Coding 预设（替换自有行、排除不挂载行、继承官方变更） |
| `preset-runtime.js` | 动态发布器：后台首次发布、声明变化检测、验证/回退、last-good 恢复 |
| `host-runtime.js` | 宿主模块导入与 YAML（`!!js`）解析辅助 |
| `tool-policy.js` | 正向工具允许清单、per-agent 隐藏清单与 legacy deny 回退表 |
| `tool-registry.js` | Coding 专属过滤 PTC root：从 SDK/程序绑定过滤 `cua_run_code` 等非允许工具 |
| `stats.js` | 纯函数：事件折叠、派生指标、文本摘要、团队聚合 |
| `team-usage.js` | 零依赖团队 Token 收集器（父日志 + 子会话投影缓存/日志回退），CLI 与库两用 |
| `client.js` | Web 客户端：会话面板「Token 用量」区块 |
| `focus.js` | Coding 预设专属层：工具/提示裁剪、输出上限、进度提醒、执行 guard |
| `locale/` | 插件管理器展示文案（中文/英文） |
| `skills/team-coding/` | 内置实现团队技能：改代码时的 Lead brief、互斥写范围、2–3 个 implementer、交付/接手模板与 Lead 整合验证 |
| `skills/code-review/` | 内置代码审查技能：`SKILL.md`（核心）、`references/embedded.md`（嵌入式专项）、`references/divide.md`（divide 细则）、`references/ledger.md`（台账/门禁）、`references/high-yield.md`（高产出清单）、`references/evidence.md`（证据/锚点硬规则）、`references/report.md`（报告模板）、`triage.mjs`、`check-ledger.mjs`、`verify-quotes.mjs` |
| `docs/` | 开发与验证记录、维护说明 |
| `test/` | `node:test` 单元测试 |
| `icon.svg` | 插件图标 |

## 开发与测试

```sh
node --test --test-isolation=none
```

测试覆盖统计折叠、投影与命令、客户端渲染、focus 正向允许清单/执行 guard/fail-open 回退、过滤 PTC root 绑定过滤、动态预设派生（继承官方新增/改名/配置、自有行替换、排除项、缺失自有行补齐）、发布器（首次派生、声明变化刷新、静态回退、last-good 恢复、超时检查与清理）、上游契约漂移、审查技能约束以及 `triage` / `check-ledger` / `verify-quotes` 脚本。`skills/code-review/*.mjs` 与 `upstream-contract.js` 不依赖任何第三方包，可直接用 `node` 运行；运行时 YAML 解析复用 DSH 安装自带的 `js-yaml`。

## 已知局限

- 面板投影仍只折叠当前会话（宿主未向父会话投影推送子会话用量事件）；团队总账由 `team-usage.js` / `/tokens team` 在需要时从本机会话存储只读采集：子会话投影缓存缺失时回退折叠子会话日志，两者都缺的子代理列入 `missing` 而不计零；投影缓存可能滞后于运行中的子会话，`workbuddyCredits` 仅当适配器上报时才有（子会话缓存行不含 credits，故 children credits 常为 n/a）。`elapsedSec` 是 childCreatedAt→子会话最后事件的墙钟跨度，含等待/空闲/续用间隔，不是纯执行时间。
- 缓存命中率依赖模型适配器上报 `cacheReadTokens`；未上报时显示 `n/a`。
- 不会为统计单独发起模型请求，也不估算货币成本。
- `triage.mjs` 是正则与花括号级的启发式扫描，不是编译器前端：只跟踪 `g_*` 前缀全局变量、只统计 `.c` 中定义的函数、可能包含未参与构建的文件，宏与函数指针可能造成误判；所有输出都需要结合源码核实。
- 大审查的 divide-and-verify 流程依赖宿主提供只读 `subagent` 能力；若当前环境不可用，则回退到单 Agent 快速流程，并在报告与台账中显式记录 `route: fallback` 及 `fallback_reason`，说明未做独立反证/并行分区。
- hunter 的 120 s / 30 s 宽限（150 s 硬截止）与步数/输出预算、协调者不深读与不轮询、量化推导纪律都是技能内对模型的明确约定，不是运行时硬限制；报告是否如实打印披露行仍依赖模型遵守。`check-ledger.mjs` 只机械校验台账字段一致（`follows` 链、`files_unread` 计数、hunter per-spawn 对象/替换关系与 spawn 计数等），不能证明 verifier 真的独立或文件确实被 read 覆盖，也不能验证子代理是否真实运行。v7.21 起 check-ledger 要求 `hunters` 为 per-spawn 对象并带四项计数；v7.23 起要求 `review_id` 与 `files` 覆盖清单；v7.24 起要求 `state_transitions` 表、interrupted 无替换者带 `taken_over_by`、FAULT_ONLY P0/P1 带 `escalation_evidence`；v7.25 起限制每 verifier 身份≤2 条记录、`verifiers_spawned`≤12，并校验可选 `model`/`reasoning`；v7.26 起要求 `provider/model` 完整、`reasoning` 为合法实际档位、任意 P0/P1 有 `escalation_evidence`、P3→P2 follow-up 升级有证据；旧版（≤v7.25，如 reasoning 写 `default` 或 NORMAL_INPUT P1 无证据的台账）会被拒绝，需按新 schema/证据重写。
- 进度提醒与输出上限是运行时约束/prompt 约定，不能替代代码审查与实际测试。
- Coding 预设由运行时从已安装 DSH 的官方 `ptc` 声明动态派生，官方行的新增/改名/配置变化会自动跟随；但工具可见面是**正向允许清单**，新官方工具默认被隐藏，需要评审后加入 `tool-policy.js` 的 `ALLOW_TOOLS` 才会出现在 Coding SDK。升级 DSH 后仍需重新核对官方声明并更新 `compatibility.json` 与 `test/fixtures/upstream/` 快照，`npm run check:upstream` 只校验随包快照、静态回退与策略分类的一致性，不替代真实会话重跑；安装或升级后应在真实 Coding 会话中确认工具可见面与技能行为。

## 文档

- [开发与验证记录（CHANGELOG）](docs/CHANGELOG.md)
- [验证记录](docs/VERIFICATION.md)
- [维护说明](docs/MAINTENANCE.md)
