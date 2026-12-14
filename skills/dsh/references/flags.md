# DeepSeek Harness 0.3.0-rc.1 实测

macOS，`/usr/local/bin/dsh headless`，`deepseek-official/deepseek-flash`，`high`。两个入口均使用同一份运行逻辑，模型输入通过 stdin 传递。实测两轮 CLI 输入均退出 0，答案与合成随机码逐字一致。

## 文件读取与精确续聊

| 入口 | 实测结果 |
| --- | --- |
| Codex 版脚本首轮 | 从独立工作区调用一次 `read` 读取仅含随机码的文本文件。`tool_result.status == "completed"`，两对 `step_start` 与 `step_end`，末事件 `final.reason.kind == "completed"`。 |
| Claude 版脚本续聊 | 沿用同一工作区、记录父目录和精确 `--session-id`，用新轮次目录提问。未在提示中重复随机码，未调用工具，经过一个模型步骤正确回忆原码。两轮会话 ID 相同。 |

一轮输入可以产生多个模型步骤。按用户给出的预算单位预扣并记录实际轮次与步骤，不能用 `result.json` 的 `steps` 证明底层网络请求总数。

## 配置与验收

- `--permission-mode read-only --approval-policy never --json -` 用于两轮实测。脚本分别保存事件、stderr 和退出码。首事件核对 `sessionId` 与物理 `cwd`，末事件核对终态、ID 和非空 `text`。有工具调用时另核对 `tool_result.status`，不要仅凭最终文本判定工具成功。
- 已用 `headless --patch` 配合 `--dump-config` 核对合成配置。文件和图片读取开启，写入、编辑、补丁、Shell、子代理、技能发现、后台作业、自动重试、标题和压缩关闭。默认关闭 Web。`DSH_ALLOW_WEB=1` 时保留 Web 工具配置。只检查必要配置字段，不回显完整配置。
- 单独核对过启动参数和异常处理。私有目录冲突、模型或会话错配时不发送。离线夹具验证了退出 65（事件不合格）、78（缺少导出的认证变量）和 124（外层超时）。
- 本次未实际调用图片读取、Web、Pro 或其他推理强度。更改用法时先实测对应入口，区分配置合成、离线夹具和真实模型响应，只记录当前版本的结果。
