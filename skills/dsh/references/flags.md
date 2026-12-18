# DeepSeek Harness 0.3.0-rc.4 参数与默认配置核对

2026-12-18 在本机 macOS 的无 `.env` 临时目录核对 `/usr/local/bin/dsh --version`、`headless --help` 和 `headless --dump-default-config`。这三条命令各用空白 HOME 和 DSH_HOME。

同日，Commander 通过 `dsh_run.sh` 发送“不调用工具，只回复两个字：正常”。最小文本冒烟成功，退出码 0，`answer.txt` 为“正常”，`result.json` 中 `steps` 为 1。`events.jsonl` 末事件为 `type == "final"`、`reason.kind == "completed"`，已生成 `session-id`。

精确续聊、文件和图片读取、跨目录写入、工具调用、联网及配置合成均未在 DSH 0.3.0-rc.4 验证，使用时核对实际回执。

## 入口与参数

- `dsh headless` 等价于 `dsh --profile headless`。本机安装包的顶层解析器支持 `--patch <path>`，脚本将它放在 `headless` 之后、`--permission-mode` 之前。`--dump-default-config` 只导出默认层，不接受 `--patch`。本次未运行 `--dump-config` 合成配置。
- headless 帮助说明 `-` 从 stdin 读取任务，`--json` 向 stdout 逐行输出 JSON 事件。`--session-id <id>` 恢复持久会话，未知 ID 报错。
- `--permission-mode` 在首轮和续聊均生效，随后应用 `--approval-policy`（`ask` 或 `never`）。`--add-dir` 用于 `workspace-write` 下额外的绝对目录，脚本未使用。

## 默认配置与脚本覆盖

默认配置中可找到脚本补丁涉及的全部 21 个组件 ID。对导出中省略的字段，另核对了本机安装包的组件声明。

| 项目 | rc.4 默认值与脚本行为 |
| --- | --- |
| 权限 | 空环境默认 `workspace-write + ask`。脚本显式传 `--permission-mode danger-full-access --approval-policy never`。 |
| `agent-default-model` | 默认 `provider: deepseek-official`、`model: deepseek-flash`。导出未指定 `reasoningEffort`，脚本默认传 `high`，可选 `off`、`low`、`high`、`max`。 |
| `tool-fs` | `read`、`readImage`、`write`、`edit` 默认开启，`applyPatch` 未指定时跟随 `edit`。脚本将五项均设为 `true`。 |
| `tool-bash` | macOS 默认启用。脚本禁用 `tool-jobs`，将 `enableRunInBackground` 从默认 `true` 设为 `false`，关闭显式后台执行和超时转后台。 |
| 搜索与插件 | 脚本沿用 `tool-fs-search`、`tool-web` 的默认配置。默认层有 `mcp-resources`，未列 MCP 服务器，`tool-plugin-manager` 默认禁用。 |
| 其他组件 | 脚本禁用子代理、工作流、技能发现、`llm-retry`、标题生成、压缩和遥测相关组件，包括 `session-log-deepseek` 和 `plugin-package-inventory-deepseek`。未验证实际网络行为。 |

## 验收

- 脚本分别保存事件、stderr 和退出码。首事件核对 `sessionId` 与物理 `cwd`，按顺序核对成对的 `step_start` 和 `step_end`。末事件须为 `final`、`reason.kind == "completed"`、ID 一致且 `text` 非空。有工具调用时另核对 `tool_result.status`。
- 一轮输入可以产生多个模型步骤。按用户给出的预算单位预扣并记录实际轮次与步骤，不能用 `result.json` 的 `steps` 证明底层网络请求总数。
- 私有目录冲突、模型或会话错配时脚本不发送。缺少已导出的 `DEEPSEEK_API_KEY` 时返回 78。区分离线夹具与真实模型响应，核对配置时只检查必要字段，不回显完整配置。
