# AGY 1.5.30 实测

macOS，`agy models` 列出 `gemini-4-carbon-high`，调用传显示名 `Gemini 4 Carbon (High)`，省略 `--effort`。以下测试均从独立空目录发起，使用合成校验码。五轮模型输入均返回 `SUCCESS`，所有进程退出 0，无提前终止或工具拒绝。

## 已验证的调用

| 场景 | 输入与验收 |
| --- | --- |
| 文本与跨进程续聊 | 首轮按入口示例传随机码并核对原样返回。另起进程加 `--conversation "$sid"`，不重复提供校验码。两次 `conversation_id` 一致，`num_turns` 从 1 增至 2，第二次准确回忆校验码。 |
| 结构化输出 | 用 `--json-schema "$schema"` 传对象 schema。返回的 `structured_output` 是对象，字符串 `code` 与整数 `count` 均匹配原始输入。`response` 是可解析为同一对象的 JSON 字符串。 |
| 同进程两轮 | 用下方命令启动，依次发送两个 user 事件。两次 `result` 的会话 ID 与 `init.conversation_id` 一致，轮次为 1、2。第二轮只问上轮校验码，回答正确。关闭 stdin 后进程正常退出。 |

结构化测试使用下面的 schema。核对类型、必填字段和实际值，不以格式通过代替内容正确。

```json
{"type":"object","properties":{"code":{"type":"string"},"count":{"type":"integer"}},"required":["code","count"],"additionalProperties":false}
```

流式模式不传 `-p`。每轮输入前核对授权和余量，stdin 每行一个 JSON 对象，例如 `{"event":"user","message":{"content":"本轮问题"}}`。

```bash
agy --dangerously-skip-permissions --disable-slash-commands --model "Gemini 4 Carbon (High)" --input-format stream-json --output-format stream-json --print-timeout 5m
```

收到 `event == "result"` 后从 `.result` 读取 `status`、`response`、`conversation_id`、`num_turns` 和 `usage`，核对本轮再继续。普通 JSON 模式从顶层读取。不要将 `step_update` 当成答案。

## 内建查询

单独使用 `agy --dangerously-skip-permissions --print-timeout 1m --output-format json -p '/usage'`，按需替换最后一个参数。实测下列六项均退出 0，`status == "SUCCESS"`、`num_turns == 0`、各项 token 为零、会话 ID 为空。

| 查询 | 读取位置 |
| --- | --- |
| `/usage`、`/quota` | 均为 `command.name == "usage"`。按 `command.data.groups[].buckets[]` 区分额度池和 `weekly`、`5h` 窗口。`remaining_fraction` 乘 100 得百分比，`reset_time` 可缺省。 |
| `/credits` | `command.data.remaining_credits`，与订阅额度分别报告。 |
| `/model` | `command.data` 中的 `id`、`label`、`effort`、`is_default`。 |
| `/effort` | `command.data` 中的 `current`、`available`、`adjustable`。 |
| `/help` | `command.data.commands`。 |

## 验证边界

本次未调用出图、workflow、swarm、ACP 或远程环境，也未故意触发超时和额度耗尽。图像子调用须获准具体功能、服务、绝对输出路径和内部重试预算，按实际文件及内容验收。多代理及远程资源分别核对模型、数据、预算和启动授权，不能用作权限失败后的回退。

维护时先跑当前版本的目标调用，核对退出码、返回字段和实际结果，再更新对应说明。帮助只能证明入口存在。未实测项单独标明，不保留其他版本的结果。
