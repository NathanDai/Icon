# AGY 1.6.0 参数核对与文本冒烟

2026-12-18 在本机 macOS 用 `/opt/homebrew/bin/agy --version` 确认版本，通过帮助核对本技能所用参数的名称和默认值。`-v` 单独使用会因缺少参数退出 2。帮助列出 `acp`、`agentview`、`conversations`、`login`、`logout`、`server` 和 `usage` 子命令。独立的 `agy usage` 帮助不能证明 `-p '/usage'` 的返回结构。

Commander 在空目录按[普通调用](../SKILL.md#普通调用)示例使用 `--print-timeout 5m`，向 `Gemini 4 Carbon (High)` 发送“只回复两个字：正常”。进程退出 0，stderr 为空。

JSON 顶层只有 `conversation_id`、`duration_seconds`、`num_turns`、`response`、`status` 和 `usage`。会话 ID 非空，轮次为 1，`status` 为 `SUCCESS`，`response` 去掉末尾换行后为“正常”。`finished_reason` 和 `denied_actions` 均未出现，用 jq 读取均为 `null`。

## 待验证的操作说明

精确续聊、结构化输出、流式多轮、`/usage` 等内建查询、出图、工具调用和联网均未在 AGY 1.6.0 验证。以下是操作和验收方法，使用时核对实际回执。

### 文本、续聊与结构化输出

验证跨进程续聊时，首轮发送随机校验码并核对原样返回。将非空的 `conversation_id` 保存为 `sid`，另起进程加 `--conversation "$sid"`，只问上轮校验码。核对两轮 ID 是否一致、`num_turns` 是否从 1 增至 2，以及第二轮答案是否正确。

结构化输出用 `--json-schema "$schema"` 传入对象 schema。对于下方示例，检查 `structured_output` 中的字符串 `code` 和整数 `count` 是否齐全且符合原始输入。若 `response` 也包含 JSON 字符串，解析后比对两个对象。

```json
{"type":"object","properties":{"code":{"type":"string"},"count":{"type":"integer"}},"required":["code","count"],"additionalProperties":false}
```

流式模式不传 `-p`。每轮输入前核对授权和余量，stdin 每行一个 JSON 对象，例如 `{"event":"user","message":{"content":"本轮问题"}}`。

```bash
agy --dangerously-skip-permissions --disable-slash-commands --model "Gemini 4 Carbon (High)" --input-format stream-json --output-format stream-json --print-timeout 5m
```

收到 `event == "result"` 后从 `.result` 读取 `status`、`response`、`conversation_id`、`num_turns` 和 `usage`。每轮核对会话 ID 是否与 `init.conversation_id` 一致、轮次是否递增，确认本轮结果后再继续。关闭 stdin 后核对进程退出码。普通 JSON 模式从顶层读取。不要将 `step_update` 当成答案。

### 内建查询

单独使用 `agy --dangerously-skip-permissions --print-timeout 1m --output-format json -p '/usage'`，按需替换最后一个参数。核对退出码、`status`、`num_turns`、`usage` 和 `conversation_id`。按实际返回的字段读取，缺失的用量不能按零计。

| 查询 | 待核对字段 |
| --- | --- |
| `/usage`、`/quota` | 核对 `command.name` 是否为 `usage`。按 `command.data.groups[].buckets[]` 中的 `window` 区分各池的 `weekly`、`5h` 窗口。`remaining_fraction` 乘 100 得百分比，`reset_time` 缺失时不推算。 |
| `/credits` | `command.data.remaining_credits`，与订阅额度分别报告。 |
| `/model` | `command.data` 中的 `id`、`label`、`effort`、`is_default`。 |
| `/effort` | `command.data` 中的 `current`、`available`、`adjustable`。 |
| `/help` | `command.data.commands`。 |

## 验证边界

本次未调用 workflow、swarm、ACP 或远程环境，也未故意触发超时和额度耗尽。图像子调用须获准具体功能、服务、绝对输出路径和内部重试预算，按实际文件及内容验收。多代理及远程资源分别核对模型、数据、预算和启动授权，不能用作权限失败后的回退。

维护时只记录当前版本的结果，区分帮助核对和实际调用。获准后运行目标调用，核对退出码、返回字段和实际结果，再更新对应说明。未验证项单独标明。
