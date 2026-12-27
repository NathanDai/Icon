# DeepSeek Harness 0.4.0-rc.1 参数与默认配置核对

## 工具与续聊

Commander 通过 `dsh_run.sh` 实测下列工具，每项 1 次，均退出 0，`tool_result.status` 为 `completed`，`steps` 为 2。

- `read` 原样返回工作目录内的文本。按精确 session ID 续聊时能依据上轮内容作答，退出 0，`steps` 为 1。
- `read_image` 正确识别 PNG 中的颜色、形状和文字。`write` 成功写入工作目录外的指定绝对路径。
- `bash` 运行 `shasum`，结果与本机复算一致。
- 安全前言默认禁止联网。获准后须在提示词中明确允许联网。`web_fetch` 读取的公开 JSON 值与 `curl` 一致，`web_search` 返回搜索结果和 URL。

用本地假接口查看脚本发出的请求，其中的工具为 `apply_patch`、`bash`、`edit`、`glob`、`grep`、`read`、`read_image`、`todo_write`、`web_fetch`、`web_search`、`write`。

## 入口与参数

在无 `.env` 的临时目录用 `env -i` 和空白 `HOME`、`DSH_HOME` 核对 `/usr/local/bin/dsh --version`、`headless --help`、`--profile headless --dump-default-config` 和 `--profile headless --patch <补丁> --dump-config`。用脚本生成的补丁合成配置，退出 0，stderr 为空，禁用项和参数覆盖均生效。`--dump-config` 只合成配置，不启动组件。

- `dsh headless` 等价于 `dsh --profile headless`。本机安装包的顶层解析器支持 `--patch <path>`，脚本将它放在 `headless` 之后、`--permission-mode` 之前。`--dump-default-config` 只导出默认层，不接受 `--patch`。
- headless 帮助说明 `-` 从 stdin 读取任务，`--json` 向 stdout 逐行输出 JSON 事件。`--session-id <id>` 恢复持久会话，未知 ID 报错。
- `--permission-mode` 在首轮和续聊均生效，随后应用 `--approval-policy`（`ask` 或 `never`）。`--add-dir` 用于 `workspace-write` 下额外的绝对目录，脚本未使用。

## 默认配置与脚本覆盖

默认层启用 `goal`、`goal-round-driver`、`tool-goal` 和 `command-goal`。安装包中，`goal` 提供 `goals` 服务，后三者分别依赖它调度后续轮次、提供模型工具和注册命令。脚本将四项一并设为 `disabled: true`。默认层没有 `tool-workflow`，补丁不引用它。

禁用这四项可避免自动续跑及随后的失败。同一提示词下，现行脚本无目标工具，只跑一轮，退出 0（1 次）。去掉四项禁用设置后（1 次），模型用 `create_goal` 建立目标，首轮结束后自动进入第二轮。第二个 `turn_start` 后进程退出 1，末事件 `reason` 为 `null`，脚本未产出答案。

| 项目 | 默认值与脚本行为 |
| --- | --- |
| 权限 | 空环境默认 `workspace-write + ask`。脚本显式传 `--permission-mode danger-full-access --approval-policy never`。 |
| `agent-default-model` | 默认 `provider: deepseek-official`、`model: deepseek-flash`。导出未指定 `reasoningEffort`，脚本默认传 `high`，可选 `off`、`low`、`high`、`max`。 |
| `tool-fs` | `read`、`readImage`、`write`、`edit` 默认开启，`applyPatch` 未指定时跟随 `edit`。脚本将五项均设为 `true`。 |
| `tool-bash` | macOS 默认启用。脚本禁用 `tool-jobs`，将 `enableRunInBackground` 从默认 `true` 设为 `false`，关闭显式后台执行和超时转后台。 |
| 搜索与插件 | 脚本沿用 `tool-fs-search`、`tool-web` 的默认配置。默认层有 `mcp-resources`，未列 MCP 服务器，`tool-plugin-manager` 默认禁用。 |
| 其他组件 | 禁用 `agent-instructions`、技能发现与调用、子代理及团队工具、`llm-retry`、标题生成、基础压缩与压缩命令、遥测、`session-log-deepseek` 和 `plugin-package-inventory-deepseek`。 |

## 验收

- 脚本分别保存事件、stderr 和退出码。首事件核对 `sessionId` 与物理 `cwd`，按顺序核对成对的 `step_start` 和 `step_end`。末事件须为 `final`、`reason.kind == "completed"`、ID 一致且 `text` 非空。有工具调用时另核对 `tool_result.status`。
- 一轮输入可以产生多个模型步骤。按用户给出的预算单位预扣并记录实际轮次与步骤，不能用 `result.json` 的 `steps` 证明底层网络请求总数。
- 私有目录冲突、模型或会话错配时脚本不发送。缺少已导出的 `DEEPSEEK_API_KEY` 时返回 78。区分离线夹具与真实模型响应，核对配置时只检查必要字段，不回显完整配置。
