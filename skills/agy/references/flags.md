# AGY 1.6.0 参数核对

2026-12-18 在本机 macOS 核对 `agy --version`、`agy --help` 和子命令帮助。同日，Commander 在空目录按[普通调用](../SKILL.md#调用)的写法将 `--print-timeout` 设为 `5m`，向 `Gemini 4 Carbon (High)` 发送“只回复两个字：正常”。最小文本冒烟成功，退出码 0，stderr 为空。

精确续聊、`/usage`、Carbon 出图、工具调用和联网均未在 AGY 1.6.0 验证，使用时核对实际回执。本次未查询登录账号的模型列表或额度。

- 查版本用 `--version`。`-v` 单独使用会报缺少参数，退出 2。`agy models --help` 只说明列出可用模型。按路由传 `--model "Gemini 4 Carbon (High)"`，省略 `--effort`。
- `-p` 和 `--prompt` 是 `--print` 的别名。`--print-timeout` 默认 `0s`，会等到本轮完成。普通任务显式传 `20m`，长任务可用 `60m`。
- `--conversation`（别名 `-r`、`--resume`）按 ID 续聊。`-c` 和 `--continue` 选择最近会话，不用于精确续聊。
- `--input-format` 和 `--output-format` 均默认 `text`。普通任务显式输出 `json`。输入 `stream-json` 时输出也必须为 `stream-json`，每行 NDJSON 运行一轮。`--json-schema` 接受字符串或文件路径，流式输出时只约束最终结果。

## 权限边界

按本机约定，每次 headless 调用均带 `--dangerously-skip-permissions`，会自动批准所有工具权限请求。普通任务用 `--disable-slash-commands` 关闭斜杠命令和技能展开。内建查询省略后者。未验证强制只读隔离。禁止通过更改模式、信任设置或认证绕过任务边界。

## 结果验收

本次冒烟的 JSON 顶层只有 `conversation_id`、`duration_seconds`、`num_turns`、`response`、`status` 和 `usage`。会话 ID 非空，轮次为 1，`status` 为 `SUCCESS`，`response` 去掉末尾换行后为“正常”。`finished_reason` 和 `denied_actions` 均未出现，用 jq 读取均为 `null`。以下为各场景的验收要求。

| 输入方式 | 验收要点 |
| --- | --- |
| `-p "$prompt" --output-format json` | 核对顶层 `status`、非空 `response`、`conversation_id` 和 `num_turns`。 |
| 同目录新进程加 `--conversation "$sid"` | 从首轮 JSON 取非空 ID，核对返回 ID 相同、轮次和答案符合预期。 |
| 出图 | 核对指定绝对路径、本轮生成的文件、格式和内容，不从回复文本推断成功。 |

要求进程退出 0、`status` 为 `SUCCESS`，无提前终止的 `finished_reason` 或非空 `denied_actions`。异常时核对退出码、终止原因、工具拒绝和 stderr 中必要的脱敏字段。发生超时、权限拒绝或输出缺失时保留现场，不采信部分答案。

## 额度与诊断

```bash
agy --dangerously-skip-permissions --print-timeout 1m --output-format json -p '/usage'
```

1.6.0 帮助列出独立子命令 `agy usage`，未说明上方 `/usage` 的返回结构。仅当回执包含 `command.data.groups[].buckets[]` 时，按池和 `window` 报告，`remaining_fraction` 乘 100 得百分比。缺少 `reset_time` 时不推算恢复时间。

## 未实测

`--json-schema` 结构化输出、`stream-json` 多轮输入、`/quota`、`/credits`、`/model`、`/effort`、`/help` 等其他内建查询，以及其他模型、写入隔离、强制超时和额度耗尽均未在 AGY 1.6.0 验证。使用前先验证目标行为，使用时核对实际回执。只记录当前版本的结果，区分参数核对与实际调用。
