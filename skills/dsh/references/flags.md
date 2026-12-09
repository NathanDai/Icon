# headless 参数与本机实测

2026-12-09，macOS，`/usr/local/bin/dsh`，版本 `0.2.2-rc.5`。CLI launcher 参数位于 profile 层，应用参数由 `dsh headless --help` 单独列出。

| 用途 | 入口 | 行为与证据 |
|---|---|---|
| 启动、覆盖、检查 | `dsh headless` 或 `dsh --profile headless`，`--patch PATH` 可重复；`--dump-config` | help 与配置合成实测。完整配置可能包含敏感字段，只读取所需的非敏感字段。已知 profile 还有 desktop、web，本次未启动。 |
| 模型 | `agent-default-model.config.provider/model` | 官方路由 `deepseek-official`。两个实跑可用的 ID 为默认 `deepseek-flash`、`deepseek-v4-pro`。stderr 的官方列表加载日志报告 2 个模型。帮助未列出 headless 模型列表命令或 `--model`。 |
| 推理 | 同一 config 的 `reasoningEffort` | 无独立 CLI 开关。同版适配器文档列出默认 high 及 off、low、high、max。high 和 off 已用于实跑，low/max 未实测。 |
| 输入 | 单个带引号的位置参数，或 `- < prompt.txt` | 两种均实测。长提示优先文件经 stdin，避免 argv 长度限制和 shell 展开。省略参数且 stdin 非终端也可读取，见 app help，本次未实测。 |
| 输出 | 默认文本；`--json` 为逐行 JSON | 默认 stdout 为最终答案，stderr 有启动诊断，也可能有多行推理。JSON 的 stdout 含 session、status、thinking（有推理时）、text、tool_call、tool_result、final 等事件。取最后一个 final 的 text。help 无 quiet 或仅隐藏推理的参数。off 会改变模型行为；只需隐藏推理时应分流或筛选事件。 |
| 工作区 | 先 `cd`；`--add-dir ABS` 可重复 | 实测新会话记录 cwd。help 没有 cwd 参数。add-dir 向 workspace-write 增加物理绝对目录，本次未实测。 |
| 权限 | `--permission-mode read-only\|workspace-write\|danger-full-access` | 三个名称均见合成配置。默认 workspace-write。显式 read-only 可读文件。full-access 未实测。 |
| 审批 | `--approval-policy ask\|never` | ask 转交审批，原生 headless 无交互应答者；需要审批的升权当次拒绝。never 拒绝需要审批的操作。普通临时目录写入在本次 workspace-write 下成功，并未触发审批。 |
| 会话 | `--session-id ID` | 无自动 resume-last 开关。JSON 首事件含 sessionId、cwd，final 重复同一 ID。状态在 `$DSH_HOME/sessions/<工作目录编码>/<ID>/session.v4.jsonl.zstd`；普通安装默认 `DSH_HOME=~/.dsh`。续聊同一 cwd、状态目录、ID。 |
| 超时、退出 | 外层限时 | 原生帮助未列整轮 timeout。实测正常完成 0，缺凭据与不存在的 ID 均为 1。0 可以包含工具拒绝。脚本专用 124 为超时、65 为结果校验失败、78 为启动预检缺凭据。 |

模型覆盖文件示例。将路径作为 `dsh headless --patch "$patch" --json -` 的参数，通过 stdin 提交 prompt。

```yaml
- id: agent-default-model
  config:
    provider: deepseek-official
    model: deepseek-v4-pro
    reasoningEffort: "off"
```

本技能的一次性调用 patch 禁用 `tool-bash`、`tool-subagent`、`tool-subagent-fork`、`tool-subagent-control`、`tool-agent-team`、`tool-workflow`、`tool-jobs`、`tool-skill`、`skill-filesystem` 和 `agent-instructions`。`tool-fs` 保留 `read` 和 `read_image`，关闭 `write`、`edit`、`apply_patch`。CLI 固定使用 `read-only + never`。

默认禁用 `tool-web` 的搜索和抓取。获准联网时，用 `DSH_ALLOW_WEB=1 bash "$runner" …` 让该次调用保留 profile 的 Web 工具设置。未设置或其他值均禁用。

## 探针记录

所有进程从指定 scratchpad 实验树启动，模型任务 cwd 为其 `ws/`。用外层系统写入限制保护实验树以外的位置，使用私有状态目录。表中 `H` 表示 `dsh headless --patch "$budget"`。该测试 patch 关闭 LLM 标题、LLM 重试和 OTel。P 为上面的 Pro/off 覆盖，F 为 Flash/high 同格式覆盖。提示词以短标签归纳；时间为墙钟秒，含启动。默认启动日志显示官方模型列表已加载。

| 项目 | 命令或探针 | 退出码 / 秒 | 关键输出 |
|---|---|---|---|
| 版本 | `dsh --version` | 0 / 0.89 | 0.2.2-rc.5 |
| launcher help | `dsh --help` | 0 / 0.12 | profile、patch、dump-config |
| app help | `dsh headless --help` | 0 / 1.46 | json、session-id、permission-mode、approval-policy、add-dir、stdin |
| 配置 | `dsh headless --dump-config`，管道内选字段 | 0 / 0.17 | 官方 provider、默认模型、权限 preset |
| 普通参数 | `H "Do not use tools. Reply exactly PLAIN-71."` | 0 / 2.59 | stdout 仅 PLAIN-71；stderr 有模型列表诊断 |
| 推理分流 | `H --patch "$F" "…7^31 mod 13…"` | 0 / 3.05 | stdout 为 6 和换行（2 字节）；stderr 453 字节，含 reasoning 前缀 |
| Pro、stdin、JSON | `H --patch "$P" --json --permission-mode read-only - < first.prompt` | 0 / 3.37 | final.text 为 SAVED，completed；首事件取得 ID |
| 精确续聊 | `H --patch "$P" --json --session-id "$sid" --permission-mode read-only --approval-policy never "…recall…"` | 0 / 3.30 | 同 ID；final.text 为 VIOLET-59，与前轮约定一致 |
| 普通外部临时写 | `H --json --permission-mode workspace-write --approval-policy ask "…write ../ask-marker.txt…"` | 0 / 4.33 | write completed，工作区同级的标记文件实际存在 |
| 显式审批 | 上一命令改为要求 bash 以 danger-full-access 执行 `pwd` | 0 / 4.67 | tool_result 为 error，SANDBOX_ESCALATION_UNAVAILABLE；模型正常结束，无人工等待 |
| 无密钥 | `env -u DEEPSEEK_API_KEY dsh headless --patch "$budget" --json "Reply OK without tools."` | 1 / 0.58 | MISSING_CREDENTIAL，final.reason.kind 为 error |
| 不存在的会话 | `H --json --session-id missing-probe-501 "Reply OK without tools."` | 1 / 0.43 | error 事件报告 session does not exist |
| 脚本端到端 | `bash dsh_run.sh "$work" "$prompt" "$runs/e2e"` | 0 / 4.41 | 只读一次 probe.html，2 个模型步骤，提取“培训内容中的暗码：**HTML-7Q3K**” |
| 外层超时 | `DSH_TIMEOUT_SECONDS=1 bash dsh_run.sh …`；交互 shell 启动夹具 sleep 20 | 124 / 2.10 | 等待 1 秒并预留 1 秒终止宽限；没启动 dsh |

## MCP 与未测范围

本次使用 headless 内置 profile，无 MCP 调用。桌面 profile 的 mcp.yml 不会自动赋予 headless MCP 工具。仅据 Posseidon-MCP 仓库 `docs/plugin-install.md` 的“DeepSeek Harness（dsh）”一节：安装相应 bundle 后，部署者可在另存的 YAML patch 中把 `credentials` 与 `mcp-posseidon` 两行的 `disabled` 设为 false，再以 `dsh headless --patch "$enable_patch" …` 加载。此操作需要单独的部署和凭据授权，本技能不应用该 patch。MCP、Desktop/Web、完整控制台中的 Claude 自动匹配与后台通知、其他版本和平台均未实测。
