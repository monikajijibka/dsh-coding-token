# dsh-coding-token

DeepSeek Harness 的编码 Agent 预设插件（bundle，包名 `dsh-coding-token`）。一个插件提供两件事：

- **Coding 预设**：专注编码的工具面与工作纪律，配三个内置技能（`code-review` / `code-implement` / `team-coding`）；
- **Token 用量观测**：会话投影、面板区块与 `/tokens` 命令。

适配的 DSH 版本见 `package.json` 的 `engines.dsh`。所有能力只在 `coding` 预设范围内生效。

## 核心能力

### 一、审查要留证据，不能靠印象

`code-review` 技能把代码审查拆成「机械预检 → 深读 → 独立反证 → 机械门禁」四步：

- **机械预检**（`triage.mjs`）：扫描 C/C++ 源码，输出五类**待核实线索**——A 声明无定义、B 多写者全局、C 多调用者函数、D guard 绕过候选、E 模式切换残留状态；`--scope` 枚举请求范围内全部文件（含头文件与启动汇编），`--ledger` 直接写出 UTF-8 审查台账骨架。
- **独立反证**：大审查（≥~12 文件或 ≥6 模块）切成 2–3 个窄域交给只读 hunter 子代理，每条候选再交给新上下文的 verifier 尽力证伪，**只有 CONFIRMED 才能编号**；被证伪的候选降为建议，改过的结论必须由另一个 verifier 复验。
- **机械门禁**：`check-ledger.mjs` 校验台账结构（路由/范围一致、triage 处置非空、finding 与 hunter/verifier 记录对得上、复验链闭合）；`verify-quotes.mjs` 校验每条引文在指定行附近逐字存在。**引文真实 ≠ 结论成立**，逻辑仍要自己核实。
- **报告**：先给一张结果卡（判定 / 范围 / 门禁 / 未验证），再展开结论、编号缺陷、triage 覆盖、guard-bypass 表、状态转换表、机械检查、建议与逐文件结论表。

### 二、改代码要可回滚、可验证

`code-implement` 技能（改代码）与 `team-coding`（多写范围协作）覆盖：

- **先快照后改**：第一次编辑前必须留可回滚快照，事后补拍的副本不算；
- **最小 diff**：定位根因而非症状，改接口要查全部调用方，状态机看 before/after 迁移；
- **hunk 必须整行匹配**：`apply_patch` 的 `-`/`+` 行要等于整个文件行；单行文件（`.rsp` 之类）用 `edit` 的唯一子串或写整行；
- **改完要复核**：读真实 diff，再走 fix-verify（只审变更 hunk，不重读全树），最后重收用量；
- **并行只在必要时**：≥2 个互斥写范围才分派 2–3 个 implementer，Lead 自己读 diff、跑构建、整合负责。

### 三、状态与预算由宿主强制，不靠自觉

- **work-state 投影**：目标 / 约束 / 已确认事实 / 待办跨压缩保留，编辑后旧证据自动失效；重复读与停滞按阈值提醒，减少重复推导和上下文重发。
- **预算门**：review 25 步 / 2M token，implement 15 步 / 1.5M **未缓存** token（不计 cacheRead，避免大上下文被误判爆预算）；到阈值提前预警，到点后阻止继续探索并要求交最终报告。
- **门禁化收口**：审查回合缺 team-usage / triage / 台账校验 / 引文校验任一项，都会在下一次请求被点名补齐；源码编辑后缺 diff 复核或未重收用量，回合结束会被自动拉回继续（每轮至多两次，预算硬停时不打扰）。
- **机械提醒**：加载技能后没写 work-state、进度说明没和工具调用放同一条消息、构建打印 `Build OK` 但退出码非 0、team-usage 快照过期——都会被当场点出来。

### 四、工具面与用量都可观测

- **正向工具白名单**：只保留编码要用的工具，其余默认隐藏；官方 `cua_run_code` 由 Coding 专属的过滤 PTC root 从程序绑定中移除并由执行 guard 兜底。
- **Token 观测**：会话投影 `codingTokens` 累加输入/输出/缓存读写，统计工具调用与错误、裁剪次数，派生命中率等指标；面板区块与 `/tokens`（`/tokens team` 汇总子代理）随时可查。
- **团队总账**：`team-usage.js` 汇总 lead 与各子代理用量、中断浪费与每确认缺陷成本，可写进台账由门禁校验。
- **上游契约自检**：随包记录已验证的官方预设声明快照，`npm run check:upstream` 检测工具面与 prompt 段落漂移。

## 环境要求

- DeepSeek Harness `^0.4.0-rc.1`（上游契约快照在 `0.4.0-rc.1` 上验证）
- Node.js（运行内置脚本与单元测试；这些脚本零第三方依赖）

## 安装

```sh
dsh plugin --profile <profile> add dsh-coding-token
```

也可以从本目录或打包后的 `.tgz` 安装（仓库根目录 `npm pack` 后）：

```sh
dsh plugin --profile <profile> add <本目录路径或 .tgz 路径>
```

安装后新开会话，在 Agent 预设选择器里选 **Coding**；Token 观测自动启用。

## 使用

- **选预设**：新会话默认用 profile 预设，选 **Coding** 后 Agent 以精简工具面和编码纪律运行（按平台自动用 `pwsh` 或 `bash`）。
- **看用量**：会话侧边面板的 **Token 用量** 区块，或在会话里输入 `/tokens`（`/tokens team` 带上子代理）。
- **手动跑门禁脚本**（仓库根目录执行，零依赖）：

```sh
# 机械预检：候选清单 + 写出台账骨架
node ./skills/code-review/triage.mjs <src-dir> [<include-dir> ...] [--json] [--scope] [--ledger <out.json>]

# 台账结构校验（可加 --expect-triage <N> 绑定本次 triage 条目数）
node ./skills/code-review/check-ledger.mjs <ledger.json> [--expect-triage <N>]

# 引文逐字校验
node ./skills/code-review/verify-quotes.mjs <ledger.json>
```

- **grill-me**（`skills/grill-me`）：只由用户触发，让 Agent 先出任务卡再逐项追问你的方案，最终确认前不行动。

## 配置

在 `presets/coding-static.json` 的 `coding-focus` 行设置：

| 配置项 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `maxOutputTokens` | 正整数 | `32768` | 每个模型请求的 `maxTokens` 封顶（含推理输出）；请求自带更小上限时取小值。 |
| `progressEverySteps` | 正整数 | `5` | 连续多少个只有工具调用、没有可见文本的步骤后触发一次进度提醒。 |
| `progressReminder` | 布尔 | `true` | 设为 `false` 关闭运行时进度提醒。 |

## 项目结构

| 路径 | 说明 |
|---|---|
| `cordis.patch.yml` | Bundle patch：根插件接线 |
| `index.js` | Host 端：`codingTokens` 投影、`/tokens` 命令、Coding 预设发布器 |
| `presets/coding-static.json` | 随包静态预设快照：安全回退与自有行配置来源 |
| `preset-derive.js` / `preset-runtime.js` | 从官方 `ptc` 声明派生 Coding 预设；后台发布、变更检测、回退与 last-good 恢复 |
| `host-runtime.js` | 宿主模块导入与 YAML 解析辅助 |
| `tool-policy.js` / `tool-registry.js` | 工具正向白名单与隐藏清单；过滤 PTC root 的程序绑定 |
| `stats.js` / `client.js` | 用量折叠与派生指标；面板「Token 用量」区块 |
| `team-usage.js` | 零依赖团队 Token 收集器（CLI 与库两用） |
| `focus.js` | 预设专属层：工具/提示裁剪、输出上限、进度提醒、执行 guard、预算与收口门 |
| `work-state.js` | 工作状态投影：语义字段合并、机械信号折叠、渲染 |
| `skills/code-review/` | 审查技能：`SKILL.md`、`references/`（ledger/high-yield/evidence/report/embedded/divide）、`triage.mjs`、`check-ledger.mjs`、`verify-quotes.mjs` |
| `skills/code-implement/` | 实现技能：根因定位、最小 diff、快照、验证与 diff 复核流程 |
| `skills/team-coding/` | 多写范围协作：Lead brief、互斥写范围、implementer 交付模板 |
| `skills/grill-me/` | 方案拷问技能（仅用户触发） |
| `locale/` | 插件管理器文案（中/英） |
| `docs/` | 开发与验证记录、维护说明 |
| `test/` | `node:test` 单元测试 |

## 开发与测试

```sh
node --test --test-isolation=none
npm run check:upstream
```

覆盖统计折叠、投影与命令、客户端渲染、工具白名单与执行 guard、fail-open 回退、预设派生与回退、上游契约漂移、审查与实现技能约束，以及 `triage`/`check-ledger`/`verify-quotes` 脚本。技能脚本与 `upstream-contract.js` 零第三方依赖，可直接用 `node` 运行。

## 循环检测 loop-check（v0.3.0 起默认开启）

Coding 会话里如果模型开始原地打转（同一个调用反复重试、在同一段代码里来回读、同一个错反复撞、两个目标之间来回横跳），插件会往会话上下文里插入**一行固定事实提示**，让模型自己注意到。

- **不是模型、不是打分、不是权重文件**：4 条确定性规则 + 一个 6 步窗口的状态机，零依赖、零训练。
- **不打断、不施压**：只加一行固定文案（例如「同一文件的重叠行区间在没有文件编辑的情况下被反复读取」），判断权留给模型；窗口内只要有过一次编辑就不会触发。
- **默认开启**（`presets/coding-static.json` 的 `coding-focus` 行 `loopCheck: true`）。要关掉：会话右侧 **Token usage** 面板底部的「循环提醒 loop-check」开关，或在会话里执行 `/loop-check off`；再点一次开关或执行 `/loop-check on` 可重新开启。开关是每个会话独立的显式覆盖，只在当前宿主进程内有效，不写入预设、配置或会话日志。
- **阈值（保守档）**：相同工具调用与参数重复 ≥4 次 / 同文件重叠行区间重读 ≥3 次 / 相同错误签名重复 ≥2 次 / 两个调用严格 A-B-A 交替 ≥3 次；冷却 20 个工具步，每会话最多 5 次，同一 turn 内文案冻结不变（不含数字，不影响缓存命中）。

实测（离线，303 个历史 Coding 会话 + 自造受控轨迹）：

| 指标 | 数值 |
|---|---|
| 受控集误报率（23,660 个窗口，含「非重叠区间深读」「编辑后再验证」等强反例） | **0.00%** |
| 真实会话触发 | 145 次 / 261 会话，仅 **27%** 的会话会触发，均值 **0.48 次/会话** |
| 触发点后模型确实没有继续改代码的比例 | **86%** |

对照：改动前的「进度提醒」只看模型有没有说话，在同一批会话上会触发 16,928 次、覆盖 86.5% 的会话；loop-check 的触发量约为其 **1/117**。

已知边界：只抓「动作层面」的循环；模型在想一个全新的好点子、但工具动作与上次完全相同时无法区分（受控集里这类纯语义绕圈的召回约 24%）。
## 已知局限

- 面板投影只折叠当前会话；团队总账由 `team-usage.js` / `/tokens team` 按需只读采集，子会话数据缺失时列入 `missing` 而不计零；投影缓存可能滞后于运行中的子会话。
- 缓存命中率依赖适配器上报 `cacheReadTokens`，未上报时显示 `n/a`；不估算货币成本。
- `triage.mjs` 是正则与花括号级的启发式扫描，不是编译器前端：只跟踪 `g_*` 全局、只统计 `.c` 中定义的函数，宏与函数指针可能造成误判；输出都是**待核实线索**。
- divide-and-verify 依赖宿主的只读 `subagent` 能力；不可用时回退单 Agent 流程，并在报告与台账里写明 `route: fallback` 与原因。
- hunter 的时限、步数与输出预算、协调者不深读不轮询等是技能内约定，不是运行时硬限制；`check-ledger.mjs` 只能校验台账字段自洽，不能证明 verifier 真的独立或文件真的被读过。
- 工具面是**正向白名单**：DSH 新增官方工具默认被隐藏，需评审后加入 `tool-policy.js` 才会出现在 Coding SDK；升级 DSH 后仍需核对官方声明并更新 `compatibility.json` 与快照。
- 进度提醒与输出上限是运行时约束与 prompt 约定，不能替代代码审查与实际测试。

## 文档

- [开发与验证记录（CHANGELOG）](docs/CHANGELOG.md)
- [验证记录](docs/VERIFICATION.md)
- [维护说明](docs/MAINTENANCE.md)

## 许可

MIT
