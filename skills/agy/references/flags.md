# AGY 1.5.30 参数与实测

本机 macOS，`agy models` 列表包含 `gemini-4-carbon-high`。调用传 `--model "Gemini 4 Carbon (High)"`，省略 `--effort`。文本、精确 ID 续聊、对象 schema 和同进程流式两轮共五轮模型输入均成功，进程退出 0。

## 权限边界

按本机约定，每次 headless 调用均带 `--dangerously-skip-permissions`。普通测试用 `--disable-slash-commands` 关闭斜杠命令和技能展开。内建查询省略后者。测试在空工作目录中使用合成数据，无工具拒绝，工作目录未新增文件。未验证强制只读隔离。禁止通过更改模式、信任设置或认证绕过任务边界。

## 结果验收

| 输入方式 | 本机结果与判据 |
| --- | --- |
| `-p "$prompt" --output-format json` | 从顶层读取 `status`、`response`、`conversation_id`、`num_turns`。首轮返回指定随机码，轮次为 1。 |
| 同目录新进程加 `--conversation "$sid"` | 从首轮 JSON 取非空 ID。第二轮未提供原码，仍准确回答，ID 相同且轮次为 2。 |
| 加 `--json-schema "$schema"` | 对象 schema 测试返回 `structured_output` 对象，字符串校验码和整数数量均正确。`response` 为等价 JSON 字符串。 |
| `--input-format stream-json --output-format stream-json` | 不传 `-p`，每行一条 `{"event":"user","message":{"content":"本轮问题"}}`。按 `event == "result"` 取 `.result.response` 等字段。两轮 ID 相同且第二轮正确回忆随机码。等本轮结束再发下一轮，完成后关闭 stdin 并等进程退出。 |

正常回答的 `status` 为 `SUCCESS`，未出现 `finished_reason` 或 `denied_actions`。异常时核对退出码、终止原因、工具拒绝和 stderr 中必要的脱敏字段。发生超时、权限拒绝或输出缺失时保留现场，不采信部分答案。

## 额度与诊断

```bash
agy --dangerously-skip-permissions --print-timeout 1m --output-format json -p '/usage'
```

实测 `/usage`、`/quota`、`/credits`、`/model`、`/effort`、`/help` 均返回 `SUCCESS`、空会话 ID、零轮次和零 token。单独执行所需查询。

- `/usage` 和 `/quota` 的 `command.name` 均为 `usage`。读取 `command.data.groups[].buckets[]` 的 `window`、`remaining_fraction` 和可选 `reset_time`。按池报告周和 5 小时窗口，余量乘 100 得百分比，恢复时间缺失时不推算。
- `/credits` 看 `command.data.remaining_credits`。当前模型看 `/model` 的 `command.data.label` 和 `id`，强度看 `/effort` 的 `current` 和 `available`，帮助看 `/help` 的 `command.data.commands`。

本次未实测图像生成、其他模型、写入隔离、强制超时或额度耗尽。变更工具用法前先在当前版本验证目标行为，参数检查和真实调用分别记录。
