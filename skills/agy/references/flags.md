# AGY 1.6.1 参数核对

2026-12-19，Commander 在本机 macOS 核对版本、`agy --help` 和子命令。在空目录按[普通调用](../SKILL.md#调用)传 `--model gemini-4-neon-high --output-format json --print-timeout 20m` 完成写作和审查，两次真实调用均退出 0，`status` 为 `SUCCESS`。

出图由 AGY 内置出图工具（Nano Banana）完成，与所选推理模型无关。精确续聊、内置出图工具、工具调用和联网均未在 AGY 1.6.1 验证，使用时核对实际回执。

- 查版本用 `--version`。`-v` 单独使用会报缺少参数，退出 2。`agy models` 每行以制表符分隔 ID 和显示名，已实测确认。默认只路由到 `Gemini Neon (High)`，传 `--model gemini-4-neon-high`，省略 `--effort`。Antigravity 内 Neon 上下文上限为 512K tokens，提交大份材料时按 512K 控制总量（本机未用 `/context` 实测）。
- `Gemini Carbon (High)` 仅在用户点名或 Packet 明确写明需要最深推理时可选（`--model gemini-4-carbon-high`），日常不派。额度消耗约为 Neon 的 10 倍、耗时 2.5–3 倍，2026-12-19 写作/审查对比未见质量优势。
- Helium 不参与路由或回落。写作对比超字数且套话多，Artificial Analysis 的 AA-Omniscience 独立评测显示知识类幻觉率高（xhigh 18%）。审查对比命中 4/4，但样本仅 1 次。Hydrogen 和各 Orchestrator 入口均不参与路由或回落。Claude Opus/Sonnet 5.5 属 `Claude and GPT models` 池，该池不参与路由。
- `-p` 和 `--prompt` 是 `--print` 的别名。`--print-timeout` 默认 `0s`，会等到本轮完成。普通任务显式传 `20m`，长任务可用 `60m`。
- `--conversation`（别名 `-r`、`--resume`）按 ID 续聊。`-c` 和 `--continue` 选择最近会话，不用于精确续聊。
- `--input-format` 和 `--output-format` 均默认 `text`。普通任务显式输出 `json`。输入 `stream-json` 时输出也必须为 `stream-json`，每行 NDJSON 运行一轮。`--json-schema` 接受字符串或文件路径，流式输出时只约束最终结果。

## 权限边界

按本机约定，每次 headless 调用均带 `--dangerously-skip-permissions`，会自动批准所有工具权限请求。普通任务用 `--disable-slash-commands` 关闭斜杠命令和技能展开。内建查询省略后者。未验证强制只读隔离。禁止通过更改模式、信任设置或认证绕过任务边界。

## 结果验收

同一道中文事故复盘写作题（800–1000 字，禁止编造）和同一份含 4 个已知缺陷的 Python diff，三个模型均用 High 档，每题各跑 1 次。六次均退出 0，`status` 为 `SUCCESS`。写作均无编造，Neon 和 Carbon 均守字数，Neon 可读性最好，但漏写一次版本号。审查均命中 4/4，定级正确，无误报。写作/审查耗时分别为 Neon 294/59 秒、Carbon 762/178 秒、Helium 62/23 秒。额度按 `Gemini Models` 池的 `/usage` 差值估算，读数有延迟和噪声。

三次最小文本冒烟分别传入 Carbon 显示名、Carbon ID 和 `Gemini Helium (High)`，均用 `--print-timeout 5m`，提示词为“只回复两个字：正常”。三次均退出 0，stderr 为空，`status` 为 `SUCCESS`，`response` 为“正常”，`num_turns` 为 1，`conversation_id` 非空，`finished_reason` 和 `denied_actions` 均为 `null`。

模型名无效时退出 1，`status` 为 `ERROR`，`finished_reason` 为 `error`，按失败处理并核对顶层 `error` 字段。实测 `error` 提示 `invalid model selection` 并列出可用模型，stderr 也打印错误，`num_turns` 为 0，`conversation_id` 为空，token 用量为 0。以下为各场景的验收要求。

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

`/usage` 实测退出 0，`status` 为 `SUCCESS`，`num_turns` 为 0，`command.name` 为 `usage`。`command.data.groups` 有 `Gemini Models` 和 `Claude and GPT models` 两组，每组 `buckets` 含两个窗口（`window` 为 `weekly`、`5h`），均有 `remaining_fraction`。本次 Gemini 组有 `reset_time`，Claude/GPT 组满额时为 `null`。按池和 `window` 报告，`remaining_fraction` 乘 100 得百分比。`reset_time` 缺失或为 `null` 时不推算恢复时间。

[Antigravity 官方文档](https://antigravity.google/docs/models/)确认 Pro 计划中 Carbon 计入共享 Gemini 额度。本机 `/usage` 差值显示 Neon 同属 `Gemini Models` 池。Carbon 不作 Neon 的额度回落。

## 未实测

`--json-schema` 结构化输出、`stream-json` 多轮输入、`/quota`、`/credits`、`/model`、`/effort`、`/help` 等其他内建查询，以及 Neon、Carbon 和 Helium 的 High 档以外的模型或档位、写入隔离、强制超时和额度耗尽均未在 AGY 1.6.1 验证。使用前先验证目标行为，使用时核对实际回执。只记录当前版本的结果，区分参数核对与实际调用。
