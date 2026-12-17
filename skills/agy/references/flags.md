# AGY 1.5.32 参数与实测

本机 macOS，`agy models` 列表包含 `gemini-4-carbon-high`。调用传 `--model "Gemini 4 Carbon (High)"`，省略 `--effort`。`--help` 中 `--disable-slash-commands`、`--conversation`、`--print-timeout`、`--json-schema`、`--output-format`、`--input-format` 均存在。

## 权限边界

按本机约定，每次 headless 调用均带 `--dangerously-skip-permissions`。普通任务用 `--disable-slash-commands` 关闭斜杠命令和技能展开。内建查询省略后者。文本测试在空工作目录中使用合成数据，无工具拒绝，工作目录未新增文件。未验证强制只读隔离。禁止通过更改模式、信任设置或认证绕过任务边界。

## 结果验收

| 输入方式 | 本机结果与判据 |
| --- | --- |
| `-p "$prompt" --output-format json` | 从顶层读取 `status`、`response`、`conversation_id`、`num_turns`。首轮返回指定随机码，轮次为 1。 |
| 同目录新进程加 `--conversation "$sid"` | 从首轮 JSON 取非空 ID。第二轮未提供原码，仍准确回答，ID 相同且轮次为 2。 |
| 出图 | Carbon 按提示把 512x512 PNG 只写到指定绝对路径，内容符合描述，`status` 为 `SUCCESS`。`response` 开头可能带多余字符，验收以文件存在、格式和实际内容为准，不解析回复文本。 |

正常回答的 `status` 为 `SUCCESS`，未出现 `finished_reason` 或 `denied_actions`。异常时核对退出码、终止原因、工具拒绝和 stderr 中必要的脱敏字段。发生超时、权限拒绝或输出缺失时保留现场，不采信部分答案。

## 额度与诊断

```bash
agy --dangerously-skip-permissions --print-timeout 1m --output-format json -p '/usage'
```

读取 `command.data.groups[].buckets[]` 的 `window`、`remaining_fraction` 和可选 `reset_time`。实测返回 `Gemini Models` 和 `Claude and GPT models` 两个池，各有 `weekly` 和 `5h` 窗口。按池报告，余量乘 100 得百分比，恢复时间缺失时不推算。

## 未实测

`--json-schema` 结构化输出、`stream-json` 多轮输入、`/quota`、`/credits`、`/model`、`/effort`、`/help` 等其他内建查询，其他模型、写入隔离、强制超时和额度耗尽。使用前先在当前版本验证目标行为，参数检查和真实调用分别记录。
