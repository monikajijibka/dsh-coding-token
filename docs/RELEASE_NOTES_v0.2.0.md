# v0.2.0 — 审查/实现链路的机械门加固

这一版把 v7.42–v7.55 的改动汇总成一个可安装的版本：重点不是新功能，而是**让「审查要留证据、改代码要可回滚、收尾要有门禁」从提示词约定变成宿主强制**。

## 审查（`code-review`）

- 机械预检 `triage.mjs`：A–E 五类待核实线索、`--scope` 全范围枚举、`--ledger` 直接写台账骨架。
- 独立反证：大审查切窄域 hunter + 新上下文 verifier，只有 CONFIRMED 能编号。
- 机械门禁：`check-ledger.mjs`（新增 `--expect-triage <N>` 绑定本次 triage 条目数）、`verify-quotes.mjs`（引文逐字校验）。
- 结果卡式报告（判定 / 范围 / 门禁 / 未验证）。
- **门禁绑定本次账本**：`check-ledger`/`verify-quotes` 必须跑在本轮由 `triage --ledger` 或 `write` 生成的账本路径上；`--help` 或翻出来的旧 `*ledger*.json` 不算数。

## 实现（`code-implement` / `team-coding`）

- 先快照后改；最小 diff；改接口查全部调用方。
- hunk 必须整行匹配（单行文件用 `edit` 唯一子串或写整行）。
- 改完走 fix-verify（只审变更 hunk）并重收 team-usage。
- 宿主侧硬门：无快照的源码编辑/删除会被拒绝；缺 diff 复核或未重收用量时回合结束会被拉回继续（每轮至多两次，预算硬停时不打扰）。

## 状态与预算

- work-state 跨轮维护：目标/事实/待办跨压缩保留，编辑后旧证据失效；本轮未更新会提醒。
- review 预算 25 步 / 2M token；implement 15 步 / 1.5M **未缓存** token（不计 cacheRead）。
- 机械提醒：进度说明与 work-state 必须和工具调用放在同一条消息（只发文字会结束回合）；`Build OK` 但退出码非 0 会被拦下核对；team-usage 快照过期会提醒重收。

## 其他

- 新增 `grill-me` 技能：只由用户触发，先出任务卡再逐项拷问方案。
- 打包体积与上游契约自检（`npm run check:upstream`）保持。

## 安装

```sh
dsh plugin --profile <profile> add dsh-coding-token
```
