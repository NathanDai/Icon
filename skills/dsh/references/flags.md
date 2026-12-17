# DeepSeek Harness 0.3.0-rc.2 实测

macOS，`/usr/local/bin/dsh headless`，`deepseek-official/deepseek-flash`，`high`。模型输入通过 stdin 传递。

## 实测结果

- **离线核对**：在临时目录、空白 HOME 和 DSH_HOME 下核对。`headless --help` 有 `--permission-mode`、`--approval-policy`、`--json`、`--session-id`，顶层有 `--patch`。脚本默认 patch 禁用或配置的 26 个组件 ID 在 `--dump-default-config` 中均存在，且 `--dump-config` 合成结果与 patch 一致。脚本只接受 `deepseek-official/` 下的 `deepseek-flash`。默认配置不含 MCP 服务器，`tool-plugin-manager` 默认禁用。
- **会话日志与插件清单**：为将外发限于模型作答所需，脚本禁用 `session-log-deepseek` 和 `plugin-package-inventory-deepseek`，避免潜在的额外上报。本次仅实测 DSH 离线配置合成，组件的实际行为和变更后的真实模型响应均未实测。
- **真实首轮**：脚本从独立工作区调用一次 `read`，读取仅含随机码的文本文件。退出码 0，`tool_result.status == "completed"`，两对 `step_start` 与 `step_end`，末事件 `final.reason.kind == "completed"`，答案与随机码逐字一致。
- **未实测**：续聊、图片读取、Web、其他推理强度和异常退出码（65、78、124）。

一轮输入可以产生多个模型步骤。按用户给出的预算单位预扣并记录实际轮次与步骤，不能用 `result.json` 的 `steps` 证明底层网络请求总数。

## 配置与验收

- 使用 `--permission-mode read-only --approval-policy never --json -`。脚本分别保存事件、stderr 和退出码。首事件核对 `sessionId` 与物理 `cwd`，末事件核对终态、ID 和非空 `text`。有工具调用时另核对 `tool_result.status`，不要仅凭最终文本判定工具成功。
- 脚本 patch 开启文件和图片读取，关闭写入、编辑、补丁、Shell、子代理、技能发现、后台作业、自动重试、标题和压缩。默认关闭 Web，`DSH_ALLOW_WEB=1` 时保留 Web 工具配置。核对合成配置时只检查必要字段，不回显完整配置。
- 私有目录冲突、模型或会话错配时脚本不发送。
- 更改用法时先实测对应入口，区分配置合成、离线夹具和真实模型响应，只记录当前版本的结果。
