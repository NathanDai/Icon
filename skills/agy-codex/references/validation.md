# AGY 1.6.1 参数核对与调用验证

2026-12-19 在本机 macOS 用 `/opt/homebrew/bin/agy --version` 确认版本，通过帮助核对本技能所用参数的名称和默认值。`-v` 单独使用会因缺少参数退出 2。帮助列出 `acp`、`agentview`、`conversations`、`login`、`logout`、`server` 和 `usage` 子命令。`agy models` 每行以制表符分隔 ID 和显示名，已实测确认。

Commander 在空目录按[普通调用](../SKILL.md#普通调用)传 `--model gemini-4-neon-high --output-format json --print-timeout 20m` 完成写作和审查，两次真实调用均退出 0，`status` 为 `SUCCESS`。

同一道中文事故复盘写作题（800–1000 字，禁止编造）和同一份含 4 个已知缺陷的 Python diff，三个模型均用 High 档，每题各跑 1 次。六次均退出 0，`status` 为 `SUCCESS`。

| 模型 | 写作（耗时、思考 token） | 审查（耗时、额外有效发现） | 写作额度下降（5h / 周） | 审查额度下降（5h / 周） |
| --- | --- | --- | --- | --- |
| Neon | 294 秒，约 4.8 万 | 59 秒，4 条 | 2.3 / 0.2 | 0.6 / 0.1 |
| Carbon | 762 秒，约 10 万 | 178 秒，3 条 | 23.8 / 5.9 | 4.2 / 1.0 |
| Helium（`gemini-helium-high`） | 62 秒，约 0.5 万 | 23 秒，4 条 | 0.5 / 未提供 | 0.2 / 未提供 |

写作均无编造，Neon 和 Carbon 均守字数，Neon 可读性最好，但漏写一次版本号。审查均命中 4/4，定级正确，无误报。Helium 约 1480 字符，超出要求。表中额度单位为百分点。额度按 `Gemini Models` 池的 `/usage` 差值估算，读数有延迟和噪声。

三次最小文本冒烟分别传入 Carbon 显示名、Carbon ID 和 `Gemini Helium (High)`，均用 `--print-timeout 5m`，提示词为“只回复两个字：正常”。三次均退出 0，stderr 为空，`status` 为 `SUCCESS`，`response` 为“正常”，`num_turns` 为 1，`conversation_id` 非空，`finished_reason` 和 `denied_actions` 均为 `null`。

模型名无效时退出 1，`status` 为 `ERROR`，`finished_reason` 为 `error`，按失败处理并核对顶层 `error` 字段。实测 `error` 提示 `invalid model selection` 并列出可用模型，stderr 也打印错误，`num_turns` 为 0，`conversation_id` 为空，token 用量为 0。

- `Gemini Carbon (High)` 仅在用户点名或 Packet 明确写明需要最深推理时可选（`--model gemini-4-carbon-high`），日常不派。额度消耗约为 Neon 的 10 倍、耗时 2.5–3 倍，2026-12-19 写作/审查对比未见质量优势。
- Helium 不参与路由或回落。写作对比超字数且套话多，Artificial Analysis 的 AA-Omniscience 独立评测显示知识类幻觉率高（xhigh 18%）。审查对比命中 4/4，但样本仅 1 次。Hydrogen 和各 Orchestrator 入口均不参与路由或回落。Claude Opus/Sonnet 5.5 属 `Claude and GPT models` 池，该池不参与路由。
- Antigravity 内 Neon 上下文上限为 512K tokens，提交大份材料时按 512K 控制总量（本机未用 `/context` 实测）。

## 操作与验收说明

出图由 AGY 内置出图工具（Nano Banana）完成，与所选推理模型无关。精确续聊、结构化输出、流式多轮、`/quota`、`/credits` 等其他内建查询、内置出图工具、工具调用和联网均未在 AGY 1.6.1 验证。以下是操作和验收方法，使用时核对实际回执。

### 文本、续聊与结构化输出

验证跨进程续聊时，首轮发送随机校验码并核对原样返回。将非空的 `conversation_id` 保存为 `sid`，另起进程加 `--conversation "$sid"`，只问上轮校验码。核对两轮 ID 是否一致、`num_turns` 是否从 1 增至 2，以及第二轮答案是否正确。

结构化输出用 `--json-schema "$schema"` 传入对象 schema。对于下方示例，检查 `structured_output` 中的字符串 `code` 和整数 `count` 是否齐全且符合原始输入。若 `response` 也包含 JSON 字符串，解析后比对两个对象。

```json
{"type":"object","properties":{"code":{"type":"string"},"count":{"type":"integer"}},"required":["code","count"],"additionalProperties":false}
```

流式模式不传 `-p`。每轮输入前核对授权和余量，stdin 每行一个 JSON 对象，例如 `{"event":"user","message":{"content":"本轮问题"}}`。

```bash
agy --dangerously-skip-permissions --disable-slash-commands --model gemini-4-neon-high --input-format stream-json --output-format stream-json --print-timeout 5m
```

收到 `event == "result"` 后从 `.result` 读取 `status`、`response`、`conversation_id`、`num_turns` 和 `usage`。每轮核对会话 ID 是否与 `init.conversation_id` 一致、轮次是否递增，确认本轮结果后再继续。关闭 stdin 后核对进程退出码。普通 JSON 模式从顶层读取。不要将 `step_update` 当成答案。

### 内建查询

单独使用 `agy --dangerously-skip-permissions --print-timeout 1m --output-format json -p '/usage'`，按需替换最后一个参数。核对退出码、`status`、`num_turns`、`usage` 和 `conversation_id`。按实际返回的字段读取，缺失的用量不能按零计。

`/usage` 实测退出 0，`status` 为 `SUCCESS`，`num_turns` 为 0，`command.name` 为 `usage`。`command.data.groups` 有 `Gemini Models` 和 `Claude and GPT models` 两组，每组 `buckets` 含两个窗口（`window` 为 `weekly`、`5h`），均有 `remaining_fraction`。本次 Gemini 组有 `reset_time`，Claude/GPT 组满额时为 `null`。

[Antigravity 官方文档](https://antigravity.google/docs/models/)确认 Pro 计划中 Carbon 计入共享 Gemini 额度。本机 `/usage` 差值显示 Neon 同属 `Gemini Models` 池。Carbon 不作 Neon 的额度回落。

| 查询 | 核对字段 |
| --- | --- |
| `/usage`、`/quota` | 核对 `command.name` 是否为 `usage`。按 `command.data.groups[].buckets[]` 中的 `window` 区分各池的 `weekly`、`5h` 窗口。`remaining_fraction` 乘 100 得百分比，`reset_time` 缺失或为 `null` 时不推算。 |
| `/credits` | `command.data.remaining_credits`，与订阅额度分别报告。 |
| `/model` | `command.data` 中的 `id`、`label`、`effort`、`is_default`。 |
| `/effort` | `command.data` 中的 `current`、`available`、`adjustable`。 |
| `/help` | `command.data.commands`。 |

## 验证边界

本次未调用 workflow、swarm、ACP 或远程环境，也未故意触发超时和额度耗尽。图像子调用须获准具体功能、服务、绝对输出路径和内部重试预算，按实际文件及内容验收。多代理及远程资源分别核对模型、数据、预算和启动授权，不能用作权限失败后的回退。

维护时只记录当前版本的结果，区分帮助核对和实际调用。获准后运行目标调用，核对退出码、返回字段和实际结果，再更新对应说明。未验证项单独标明。
