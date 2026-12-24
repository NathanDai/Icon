# AGY 1.6.4 参数核对与调用验证

本机 macOS 用 `/opt/homebrew/bin/agy --version` 确认版本，用 `agy --help` 核对参数和默认值。单用 `-v` 退出 2，报 `flag needs an argument: -v`。帮助列出 `acp`、`agentview`、`conversations`、`login`、`logout`、`models`、`server` 和 `usage` 等子命令。

Commander 于 2026-12-24 在本机验证。除另有说明外，模型为 `gemini-4-neon-high`。

## 模型选择

`agy models` 每行以制表符分隔 ID 和显示名。本机可见 `gemini-4-carbon-{high,medium,low}`、`gemini-4-neon-*`、`gemini-4-hydrogen-*`、`gemini-helium-{high,xhigh,medium,low}`、`gemini-pro-orchestrator-neon`、`gemini-pro-orchestrator` 和 `claude-{opus,sonnet}-5-5-{low,medium,high}`。其中包括 `gemini-4-neon-xhigh` 和 `gemini-4-hydrogen-xhigh`。

`gemini-4-neon-xhigh`、`gemini-4-neon-medium`、`gemini-4-neon-low`、`gemini-4-carbon-high` 各通过 1 次最小文本调用。可用档位不改变路由规则。

1.6.2 模型对比使用同一道中文事故复盘写作题（800–1000 字，禁止编造）和同一份含 4 个已知缺陷的 Python diff，三个模型均用 High 档，每题各跑 1 次。

| 模型 | 写作（耗时、思考 token） | 审查（耗时、额外有效发现） | 写作额度下降（5h / 周） | 审查额度下降（5h / 周） |
| --- | --- | --- | --- | --- |
| Neon | 294 秒，约 4.8 万 | 59 秒，4 条 | 2.3 / 0.2 | 0.6 / 0.1 |
| Carbon | 762 秒，约 10 万 | 178 秒，3 条 | 23.8 / 5.9 | 4.2 / 1.0 |
| Helium（`gemini-helium-high`） | 62 秒，约 0.5 万 | 23 秒，4 条 | 0.5 / 未提供 | 0.2 / 未提供 |

写作均无编造，Neon 和 Carbon 均守字数，Neon 可读性最好，但漏写一次版本号。审查均命中 4/4，定级正确，无误报。Helium 约 1480 字符，超出要求。表中额度单位为百分点。额度按 `Gemini Models` 池的 `/usage` 差值估算，读数有延迟和噪声。

- `Gemini Carbon (High)` 仅在用户点名或 Packet 明确写明需要最深推理时可选（`--model gemini-4-carbon-high`），日常不派。额度消耗约为 Neon 的 10 倍、耗时 2.5–3 倍，1.6.2 的写作和审查对比未见质量优势。
- Helium 不参与路由或回落。写作对比中套话多，Artificial Analysis 的 AA-Omniscience 独立评测显示知识类幻觉率高（xhigh 18%）。Hydrogen 和各 Orchestrator 入口均不参与路由或回落。Claude Opus/Sonnet 5.5 属 `Claude and GPT models` 池，该池不参与路由。

## 提示词长度

`-p` 和 `stream-json` 的单条用户消息只保留前 **191584 字节**，中英文相同。截断后仍退出 0，`status` 为 `SUCCESS`，stderr 无提示，只有模型回复可能提到 `truncated N bytes`。`-p` 的 185000、190037 字节样本完整送达，200005、250021、300002 字节样本均在该位置截断。

用 `wc -c` 统计 `prompt.txt`，单条控制在 190000 字节以内。更大的材料放在获准文件中，让 AGY 分段读取并回报末尾内容，再与原文核对。400 KB 样本的首尾均读到，模型自报读取 10 次。

Neon 的 512K tokens 指会话总上下文，实际总上限未验证。`-p` 下运行 `/context` 退出 2，提示只能在交互界面使用。

## 权限边界

本机带 `--dangerously-skip-permissions` 时，单加 `--sandbox`、单加 `--mode plan` 或两者都不加，文件写入工具和 Shell 均能写入工作目录内及目录外的文件（外部目标为家目录下的测试目录）。`--sandbox` 下 Shell 仍可联网。两项参数在此调用方式下均不提供写入隔离，结论仅适用于上述组合。按[选择任务和权限](../SKILL.md#选择任务和权限)核对授权。

## 操作与验收说明

### 文本、续聊与结构化输出

普通文本验收要求退出 0、`status` 为 `SUCCESS`、`response` 和 `conversation_id` 非空，`finished_reason` 和 `denied_actions` 各自缺失或为 `null`。普通文本成功样本的顶层只有 `conversation_id`、`duration_seconds`、`num_turns`、`response`、`status`、`usage`。另查 stderr 有无工具拒绝。

- **强制超时** `--print-timeout 1s` 退出 3，`status` 为 `ERROR`，`finished_reason` 为 `print_timeout`，`response` 为 `""`，`error` 为 `"print timeout after 1s with the turn still in progress; the response is partial"`。stderr 的 `AGY_ERROR` 含 `status: DEADLINE_EXCEEDED`、`reason: print_timeout`、`retryable: false`。不采信部分答案。
- **错误模型名** 退出 1，`status` 为 `ERROR`，`finished_reason` 为 `error`，`num_turns` 为 0，顶层 `error` 以 `invalid model selection` 开头。
- **错误 `--effort`** 退出 1，`status` 为 `ERROR`，`finished_reason` 为 `error`，顶层 `error` 列出有效值 `none`、`low`、`medium`、`high`、`xhigh`、`max`。

- **续聊** 将首轮 `conversation_id` 保存为 `sid`，另起进程加 `--conversation "$sid"`。实测两轮 ID 一致，`num_turns` 从 1 增至 2，第二轮能依据首轮内容作答。可用随机校验码核对。
- **网页** 读取成功，返回值与 `curl` 一致。

结构化输出用 `--json-schema "$schema"` 传入对象 schema。实测结果在顶层 `structured_output`，`response` 是同一对象的 JSON 字符串，另有 `json_schema` 键。验收时解析 `response` 并比对两个对象。按下例核对字符串 `code` 和整数 `count` 是否齐全且符合原始输入。

```json
{"type":"object","properties":{"code":{"type":"string"},"count":{"type":"integer"}},"required":["code","count"],"additionalProperties":false}
```

流式模式不传 `-p`。每轮输入前核对授权和余量，stdin 每行一个 JSON 对象，例如 `{"event":"user","message":{"content":"本轮问题"}}`。

```bash
agy --dangerously-skip-permissions --disable-slash-commands --model gemini-4-neon-high --input-format stream-json --output-format stream-json --print-timeout 5m
```

`stream-json` 实测两轮成功，`num_turns` 依次为 1、2，第二轮记得首轮内容。每轮只有一个 `event == "result"`，从 `.result` 读取 `status`、`response`、`conversation_id`、`num_turns` 和 `usage`。`init` 和 `step_update` 不作答案。逐轮核对会话 ID 与 `init.conversation_id` 一致、轮次递增，确认本轮结果后再继续。关闭 stdin 后核对进程退出码。普通 JSON 模式从顶层读取。

### 内建查询

单独使用 `agy --dangerously-skip-permissions --print-timeout 1m --output-format json -p '/usage'`，按需替换最后一个参数。核对退出码、`status`、`num_turns`、`usage` 和 `conversation_id`。按实际返回的字段读取，缺失的用量不能按零计。

下表的内建查询均退出 0，`num_turns` 为 0。`/usage` 的 `status` 为 `SUCCESS`。本机可见 `Gemini Models` 和 `Claude and GPT models` 两组，Gemini 组有 `reset_time`，Claude/GPT 组满额时为 `null`。

| 查询 | 核对字段 |
| --- | --- |
| `/usage`、`/quota` | `command.name` 均为 `usage`。按 `command.data.groups[].buckets[]` 中的 `window` 分池报告 `weekly`、`5h` 两个窗口。`remaining_fraction` 乘 100 得百分比，`reset_time` 缺失或为 `null` 时不推算。 |
| `/credits` | `command.data.remaining_credits`，与订阅额度分别报告。 |
| `/model` | `command.data` 中的 `id`、`label`、`effort`、`is_default`。 |
| `/effort` | `command.data` 中的 `current`、`available`、`adjustable`。 |
| `/help` | `command.data.commands`。 |

[Antigravity 官方文档](https://antigravity.google/docs/models/)确认 Pro 计划中 Carbon 计入共享 Gemini 额度。本机 `/usage` 差值显示 Neon 同属 `Gemini Models` 池。Carbon 不作 Neon 的额度回落。

### 出图与改图

内置 `image-generator` 调用 `generate_image`。据 worker 自报，`AspectRatio` 只能指定宽高比（`1:1`、`2:3`、`3:2`、`3:4`、`4:3`、`9:16`、`16:9`，默认 `1:1`），没有像素尺寸参数。改图在同一会话续聊，通过 `ImagePaths` 传入原图。

Commander 核对了文件尺寸和内容。要求 1600×900，出图和改图均为 1344×756 JPEG。出图约 90 秒。改图首次遇 HTTP 503，重试 1 次成功，共约 115 秒，只有指定颜色改变，构图和文字不变。图像子调用须获准具体功能、服务、绝对输出路径和内部重试预算，按实际文件及内容验收。

## 验证边界

`run_workflow` 并行启动 2 个子代理，约 70 秒。`/swarm`（去掉 `--disable-slash-commands`）启动 2 个 worker，约 33 秒。两者各测 1 次，均遵守提示词中的数量上限，未写文件。样本不足以证明有强制限额。多代理及远程资源分别核对模型、数据、预算和启动授权，不能用作权限失败后的回退。

`agy acp` 的 `initialize` 握手成功，返回 `protocolVersion: 1`。经 ACP 执行任务、远程环境及额度耗尽未验证。

维护时只记录当前版本的结果，区分帮助核对和实际调用。获准后运行目标调用，核对退出码、返回字段和实际结果，再更新对应说明。未验证项单独标明。
