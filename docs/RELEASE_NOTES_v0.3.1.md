# v0.3.1 — 适配 DSH 0.4.0-rc.1

本版本让 coding-token 在 DeepSeek Harness 0.4.0-rc.1 上正常加载并继续工作；同时包含此前 0.3.0 的 loop-check 循环检测（默认开启）。

## 兼容性

- `engines.dsh` 升到 `^0.4.0-rc.1`（旧的 `^0.3.0-rc.2` 不接受 0.4.x，在 0.4.0-rc.1 下会报 `incompatible-version` 被整体跳过）。
- `peerDependencies` 的 `@deepseek-ai/dsh-web-app` / `@deepseek-ai/dsh-tool-registry-ptc` 升到 `>=0.4.0-rc.1`。
- 客户端 `ctx.inject(['remote', 'remote.commands'])` 迁移到 `['remote', 'remote:commands']`（Cordis 关联服务键名改用 `:`，旧写法仅过渡兼容）。
- 其余本插件用到的宿主接口（`agentPresets.readDocument/register/resolve`、`commands.register`、`sessionProjections`、`systemPrompt`、`tools.restrict/getAll`、客户端 slot 名）在 0.4.0-rc.1 中未变。

## 上游契约刷新（0.4.0-rc.1）

- 官方预设声明、工具面与 prompt 段落快照刷新到 0.4.0-rc.1，`compatibility.json` 的 `verifiedUpstream` = `0.4.0-rc.1`。
- 官方工具面变化：新增 `session_search` / `session_event_search` / `session_event_trace` / `session_event_read` / `session_trace`、`terminal_*`（6 个）、`change_host`；移除 `ralph`。新工具按正向白名单默认隐藏，不影响 Coding 精简工具面。
- 官方 ptc 预设新增 `progress-updates` 行；`delegation` 分组与 workflow 行移除、subagent 行移到顶层。`presets/coding-static.json` 按新官方声明重新派生（24 行）。
- 段落新增 `behavior:progress-updates`、移除 `tool:ralph`；context 由 `tool-exec-host:current` 改为 `exec-host-policy:current` 并新增 `session-environment:other-directories`。

## 继承自 v0.3.0

- loop-check 循环检测（默认开启）：同参重复 ≥4 / 重叠区间重读 ≥3 / 同错重复 ≥2 / A-B-A 交替 ≥3；冷却 20 步、每会话最多 5 次、单条固定事实提示、不打断。
- 关闭方式：Coding 会话右侧 **Token usage** 面板底部的「循环提醒 loop-check」开关，或执行 `/loop-check off`。

## 升级

```sh
dsh plugin --profile <profile> add https://github.com/monikajijibka/dsh-coding-token/releases/latest/download/dsh-coding-token-0.3.1.tgz
```

安装/更新后需重启 DSH；**要求 DeepSeek Harness ≥ 0.4.0-rc.1**。

## 验证

- `npm run check:upstream` → OK（verifiedUpstream 0.4.0-rc.1；官方工具 72、段落 19、hidden 7）。
- `npm test` → 252 项：251 通过 / 0 失败 / 1 跳过。
- 0.4.0-rc.1 下 `list_bundles` 不再报 `incompatible-version`；运行中的 DSH 需重启后激活新插件。
