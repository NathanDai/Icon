# AGY 本机实测

模型列表核对：agy 1.5.21（2026-12-02）。以下功能结果来自 1.5.16 及更早版本的历史测试。

## 模型可用性

- 当前只用 `Gemini 4 Carbon (High)`（ID `gemini-4-carbon-high`），向 `--model` 传显示名，省略 `--effort`。
- 本账户当前的 `agy models` 列出 `Gemini 4 Carbon`（Low、Medium、High）、`Gemini 4 Neon` 与 `Gemini 4 Hydrogen`（Low、Medium、High、XHigh）、`Claude Opus 5.5` 与 `Claude Sonnet 5.5`（Low、Medium、High），以及 `Orchestrator (Neon)`、`Orchestrator (Carbon)` 和 `Orchestrator (Argon)`。
- `Gemini 4 Carbon (High)` 的单独最小调用退出 0，`status: SUCCESS`，`response` 正常，无 `denied_actions` 或 `finished_reason`，耗时约 5.2 秒，`total_tokens: 13596`。调用前后 `Gemini Models` 周额度从 83% 降至 82%，5 小时额度从 30% 降至 29%，`Claude and GPT models` 池不变。
- 本账户历史 `/usage` 返回 `Gemini Models` 和 `Claude and GPT models` 两池，均有周额度和 5 小时额度。

## 功能结果

下列 headless 实测均带 `--dangerously-skip-permissions`。

| 功能 | 方法与结果 | 验收限制 |
| --- | --- | --- |
| 跨进程精确 ID 续聊 | Neon (High) 历史实测同目录续聊成功。Carbon (High) 未测。 | 同主题可用精确 UUID 加增量 bridge。写明关键事实，并核对本轮业务结果。此处验证的是文本记忆。 |
| 图片生成 | 另一模型的历史实测调用内置图片子代理，按绝对路径生成 1376×768 PNG；JSON `response` 只返回中间进度。Carbon (High) 未测。 | 验收以目标文件存在、格式正确及实际查看内容为准。`response` 可能只有进度文本。 |
| `/usage` | `agy --dangerously-skip-permissions --output-format json -p "/usage"` 返回 `SUCCESS`、空 `conversation_id`、`num_turns: 0`、各项 token 为 0，`command.name` 为 `"usage"`，与 `/quota` 一致。 | 内建查询不触发模型推理，不计入模型调用预算。 |

## 未重测项目

1.5.21 未重跑模型冒烟。Carbon 的成文质量、精确 ID 续聊和出图能力未评估。`--json-schema`（含结构化续聊）、同进程 stream-json、`run_workflow`、ACP、`--settings` 和额度耗尽时的返回结构仍沿用既有实测记录。

## 沿用的实测结论

- `--json-schema` 要求根为 `"type":"object"`。`string` 和 `{"type":"string"}` 均在模型调用前退出 1，与实测时官方 headless 文档列出的 primitive 支持有差异。对象 schema 首轮通过。结构化续聊返回对象但业务值错误。
- 同进程 stream-json 多轮用 `--input-format stream-json --output-format stream-json`，不传 `-p`。stdin 每行一个 `{"event":"user","message":{"content":"..."}}`，收到本轮 `result` 再发下一轮，结束时关闭 stdin 并等待退出。两轮记忆测试通过，同一会话的 `num_turns`、`usage` 和 `duration_seconds` 均累计。
- `run_workflow` 的两个 `model="inherit"`、`workspace="inherit"` 子代理分别返回 7 和 11，父级汇总 18。验收核对实际 workflow 脚本、工具终态、日志、子会话 ID 及汇总值。
- `agy acp` 的 JSON-RPC `initialize` 握手通过，返回协议 1，随后退出 0。未创建会话或调用模型。
- 会话级 `--settings` 用 `permissions.allow` 限定 `write_file` 路径及 `command(printf)`，文件读写和命令执行通过。当前调用仍须带 `--dangerously-skip-permissions`，不得用 `--settings` 替代。自动批准下的文件 deny 用例只证明该次模型遵守限制，未观察到工具拒绝，底层隔离未获验证。
- 网页读取仅经 shell `curl` 跑通，原生浏览器未跑通。
- 历史测试中，多个完整模型名加 `--effort` 在推理前退出 1。调用统一通过完整模型名选择档位。
- `/help`、`/quota`、`/credits`、`/model`、`/effort` 正常结构化返回，`num_turns: 0`。`--print-timeout 1ms` 退出 3，返回 `status: ERROR`、`finished_reason: print_timeout`，无有效回答。
- 未测试付费远程资源、Remote Control 对外连接、账户／插件安装变更、生产 MCP、swarm／teamwork、多媒体输入和交互界面。
- 这组实测的证据入口为本机目录 `/Users/nathan/.codex/tmp/agy-check-2026-11-15-h889fyfc/`，其中 `HANDOVER.md` 记录阶段状态。

## 证据入口

Claude 会话临时目录（已不保留）。
