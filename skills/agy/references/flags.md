# AGY 1.6.4 参数核对

Commander 于 2026-12-24 在本机验证。除另有说明外，模型为 `gemini-4-neon-high`。

## 模型与参数

- 用 `agy --version` 查版本。单用 `-v` 退出 2，报 `flag needs an argument: -v`。用 `agy --help` 核对[普通调用](../SKILL.md#调用)参数。按 `agy models` 首列的完整 ID 选择档位，省略 `--effort`。默认传 `--model gemini-4-neon-high`。
- 仅在用户点名 Carbon High 或 Packet 明确写明需要最深推理时可用 `--model gemini-4-carbon-high`，日常不派。Helium、Hydrogen 和各 Orchestrator 入口不参与路由或回落。Claude Opus/Sonnet 5.5 所属的 `Claude and GPT models` 池不参与路由。
- `-p` 和 `--prompt` 是 `--print` 的别名。`--print-timeout` 默认 `0s`，不限时等待本轮结束。始终显式设置超时，普通任务用 `20m`，大范围探索、审查或写作用 `60m`。
- `--conversation`（别名 `-r`、`--resume`）按 ID 续聊。`-c` 和 `--continue` 选择最近会话，不用于精确续聊。
- `--input-format` 和 `--output-format` 均默认 `text`。普通任务显式输出 `json`。输入 `stream-json` 时输出也必须为 `stream-json`，每行 NDJSON 运行一轮。`--json-schema` 接受字符串或文件路径，流式输出时只约束最终结果。

`agy models` 每行以制表符分隔 ID 和显示名。本机可见 `gemini-4-carbon-{high,medium,low}`、`gemini-4-neon-*`、`gemini-4-hydrogen-*`、`gemini-helium-{high,xhigh,medium,low}`、`gemini-pro-orchestrator-neon`、`gemini-pro-orchestrator` 和 `claude-{opus,sonnet}-5-5-{low,medium,high}`。其中包括 `gemini-4-neon-xhigh` 和 `gemini-4-hydrogen-xhigh`。

`gemini-4-neon-xhigh`、`gemini-4-neon-medium`、`gemini-4-neon-low`、`gemini-4-carbon-high` 各通过 1 次最小文本调用。可用档位不改变路由规则。

1.6.2 模型对比中，三个 High 档各做一道写作题和一道审查题。写作和审查分别耗时 Neon 294/59 秒、Carbon 762/178 秒、Helium 62/23 秒。Carbon 额度消耗约为 Neon 的 10 倍，耗时约 2.5–3 倍，未见质量优势。Neon 可读性最好，漏写过一次版本号，交付前核对。Helium 超字数、套话多，审查命中 4/4。Artificial Analysis 的 AA-Omniscience 独立评测中 Helium xhigh 的知识类幻觉率为 18%。

## 提示词长度

`-p` 和 `stream-json` 的单条用户消息只保留前 **191584 字节**，中英文相同。截断后仍退出 0，`status` 为 `SUCCESS`，stderr 无提示，只有模型回复可能提到 `truncated N bytes`。`-p` 的 185000、190037 字节样本完整送达，200005、250021、300002 字节样本均在该位置截断。

用 `wc -c` 统计 `prompt.txt`，单条控制在 190000 字节以内。更大的材料放在获准文件中，让 AGY 分段读取并回报末尾内容，再与原文核对。400 KB 样本的首尾均读到，模型自报读取 10 次。

Neon 的 512K tokens 指会话总上下文，实际总上限未验证。`-p` 下运行 `/context` 退出 2，提示只能在交互界面使用。

## 权限边界

Claude/Commander 每次 headless 调用都带 `--dangerously-skip-permissions`，包括冒烟、内建查询、续聊和出图。它会自动批准工具权限请求，不能靠提示词、deny 规则或事后 diff 隔离文件、凭据、网络或 MCP。禁止通过更改模式、信任设置或认证绕过任务边界。普通任务用 `--disable-slash-commands` 关闭斜杠命令和技能展开，内建查询省略该参数。

本机带 `--dangerously-skip-permissions` 时，单加 `--sandbox`、单加 `--mode plan` 或两者都不加，文件写入工具和 Shell 均能写入工作目录内及目录外的文件（外部目标为家目录下的测试目录）。`--sandbox` 下 Shell 仍可联网。两项参数在此调用方式下均不提供写入隔离，结论仅适用于上述组合。

`run_workflow` 并行启动 2 个子代理，约 70 秒。`/swarm`（去掉 `--disable-slash-commands`）启动 2 个 worker，约 33 秒。两者各测 1 次，均遵守提示词中的数量上限，未写文件。样本不足以证明有强制限额。两者均耗额度，按[任务与权限](../SKILL.md#任务与权限)核对 Packet 和预算。

## 结果验收

普通文本验收要求退出 0、`status` 为 `SUCCESS`、`response` 和 `conversation_id` 非空，`finished_reason` 和 `denied_actions` 各自缺失或为 `null`。普通文本成功样本的顶层只有 `conversation_id`、`duration_seconds`、`num_turns`、`response`、`status`、`usage`。另查 stderr 有无工具拒绝。

- **强制超时** `--print-timeout 1s` 退出 3，`status` 为 `ERROR`，`finished_reason` 为 `print_timeout`，`response` 为 `""`，`error` 为 `"print timeout after 1s with the turn still in progress; the response is partial"`。stderr 的 `AGY_ERROR` 含 `status: DEADLINE_EXCEEDED`、`reason: print_timeout`、`retryable: false`。不采信部分答案。
- **错误模型名** 退出 1，`status` 为 `ERROR`，`finished_reason` 为 `error`，`num_turns` 为 0，顶层 `error` 以 `invalid model selection` 开头。
- **错误 `--effort`** 退出 1，`status` 为 `ERROR`，`finished_reason` 为 `error`，顶层 `error` 列出有效值 `none`、`low`、`medium`、`high`、`xhigh`、`max`。

- **续聊** 在同目录另起进程加 `--conversation "$sid"`，实测 ID 不变，`num_turns` 从 1 增至 2，答案符合上轮材料。
- **结构化输出** `--json-schema` 的结果在顶层 `structured_output`，`response` 是同一对象的 JSON 字符串，另有 `json_schema` 键。验收时解析 `response` 并比对两个对象。
- **流式输出** `stream-json` 两轮均成功，`num_turns` 依次为 1、2，第二轮记得首轮内容。每轮只有一个 `event == "result"`，从 `.result` 读取结果。逐轮核对结果，`init` 和 `step_update` 不作答案。
- **网页** 读取成功，返回值与 `curl` 一致。只采信能对上原页面的内容。

遇超时、权限拒绝或输出缺失时保留现场，只提取必要的脱敏字段。

### 出图与改图

内置 `image-generator` 调用 `generate_image`。据 worker 自报，`AspectRatio` 只能指定宽高比（`1:1`、`2:3`、`3:2`、`3:4`、`4:3`、`9:16`、`16:9`，默认 `1:1`），没有像素尺寸参数。改图在同一会话续聊，通过 `ImagePaths` 传入原图。

Commander 核对了文件尺寸和内容。要求 1600×900，出图和改图均为 1344×756 JPEG。出图约 90 秒。改图首次遇 HTTP 503，重试 1 次成功，共约 115 秒，只有指定颜色改变，构图和文字不变。核对指定绝对路径和本轮文件，不从回复文本推断成功。

## 额度与诊断

```bash
agy --dangerously-skip-permissions --print-timeout 1m --output-format json -p '/usage'
```

下表的内建查询均退出 0，`num_turns` 为 0。`/usage` 的 `status` 为 `SUCCESS`。本机可见 `Gemini Models` 和 `Claude and GPT models` 两组，Gemini 组有 `reset_time`，Claude/GPT 组满额时为 `null`。

| 查询 | 核对字段 |
| --- | --- |
| `/usage`、`/quota` | `command.name` 均为 `usage`。按 `command.data.groups[].buckets[]` 中的 `window` 分池报告 `weekly`、`5h` 两个窗口。`remaining_fraction` 乘 100 得百分比，`reset_time` 缺失或为 `null` 时不推算。 |
| `/credits` | `command.data.remaining_credits`，与订阅额度分别报告。 |
| `/model` | `command.data` 中的 `id`、`label`、`effort`、`is_default`。 |
| `/effort` | `command.data` 中的 `current`、`available`、`adjustable`。 |
| `/help` | `command.data.commands`。 |

[Antigravity 官方文档](https://antigravity.google/docs/models/)确认 Pro 计划中 Carbon 计入共享 Gemini 额度。本机 `/usage` 差值显示 Neon 同属 `Gemini Models` 池，读数有延迟和噪声。Carbon 不作 Neon 的额度回落。

**额度耗尽（本版未验证）** 可能与超时同为退出 3、`status` 为 `ERROR`。区分依据是 `finished_reason` 为 `error`、`error` 含 `credits balance is too low`，stderr 的 `AGY_ERROR` 含 `429` / `RESOURCE_EXHAUSTED`。单凭退出码无法判定。

## 验证边界

`agy acp` 的 `initialize` 握手成功，返回 `protocolVersion: 1`。经 ACP 执行任务和远程环境未验证。

使用前先验证目标行为，使用时核对实际回执。只记录当前版本的结果，区分参数核对与实际调用。
