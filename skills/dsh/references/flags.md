# DeepSeek Harness 0.3.0-rc.3 实测

macOS，`/usr/local/bin/dsh headless`，`deepseek-official/deepseek-flash`，`high`。模型输入通过 stdin 传递。

## 实测结果

- **离线核对**：在临时目录、空白 HOME 和 DSH_HOME 下核对。顶层 `dsh` 必须带 profile（位置参数 `headless` 或 `--profile headless`）；默认配置用 `dsh headless --dump-default-config` 导出。`headless --help` 有 `--permission-mode`、`--approval-policy`、`--json`、`--session-id`，顶层有 `--patch`。脚本 patch 涉及的组件 ID 在默认配置中均存在。默认配置不含 MCP 服务器，`tool-plugin-manager` 默认禁用。
- **会话日志与插件清单**：为将外发限于模型作答所需，脚本禁用 `session-log-deepseek` 和 `plugin-package-inventory-deepseek`，避免潜在的额外上报。这些组件的实际上报行为未实测。
- **真实首轮**：脚本从独立工作区调用一次 `read`，读取仅含随机码的文本文件。退出码 0，`tool_result.status == "completed"`，两对 `step_start` 与 `step_end`，末事件 `final.reason.kind == "completed"`，答案与随机码逐字一致。
- **续聊**：用首轮 `session-id` 和新输出目录续聊，要求不读文件回忆上一轮的码。退出码 0，会话 ID 不变，一对步骤，无工具调用，答案正确。
- **全部权限**：`danger-full-access + never` 下用 Shell 把随机码写到工作目录外的路径，并 `curl https://example.com`。两次 Shell 调用均 `completed`，文件内容正确，curl 返回 200，三个模型步骤。`--dump-config` 合成结果中 `tool-fs` 的读写、编辑和补丁均为开启，`tool-bash` 在 macOS 启用，`tool-web` 未被禁用。
- **缺少认证**：未导出 `DEEPSEEK_API_KEY` 时脚本在发送前返回 78。
- **未实测**：图片读取、Web 搜索工具、其他推理强度、退出码 65 和 124。

一轮输入可以产生多个模型步骤。按用户给出的预算单位预扣并记录实际轮次与步骤，不能用 `result.json` 的 `steps` 证明底层网络请求总数。

## 配置与验收

- 使用 `--permission-mode danger-full-access --approval-policy never --json -`。脚本分别保存事件、stderr 和退出码。首事件核对 `sessionId` 与物理 `cwd`，末事件核对终态、ID 和非空 `text`。有工具调用时另核对 `tool_result.status`，不要仅凭最终文本判定工具成功。
- 脚本 patch 开启文件读写、编辑、补丁、图片读取、Shell、搜索和 Web，关闭子代理、工作流、技能发现、后台作业、自动重试、标题和压缩。除禁用 `tool-jobs` 外，还将 `tool-bash.config.enableRunInBackground` 设为 `false`，禁止显式后台执行和超时转后台。子进程继承调用方 `PATH`，不继承其他环境变量。核对合成配置时只检查必要字段，不回显完整配置。
- 私有目录冲突、模型或会话错配时脚本不发送。
- 更改用法时先实测对应入口，区分配置合成、离线夹具和真实模型响应，只记录当前版本的结果。
