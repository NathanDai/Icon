---
name: dsh
description: Claude Commander 按常设授权用本机 DeepSeek Harness（dsh）取第二意见、核对材料、在 Writer/Reviewer 链末位做非高风险回落审查，或续聊。仅提到 DeepSeek API 或插件安装时不触发外派。
---

# Claude 调用 DeepSeek Harness

## 授权与材料

DSH 是 Commander 的常设外派边（用户 2026-12-17 授权），用于第二意见、材料核对和 Writer/Reviewer 链末位回落（仅非高风险）。每任务默认最多 40 个模型步骤，用户另给预算时从其要求。公司和个人项目的代码、文档均可外发；凭据、密钥文件内容、生产或客户数据、未脱敏日志不外发。受派 worker 不自行开辟调用路径。把输出作为候选意见，由 Claude 核实证据。代码实现和修复沿用 Commander 的路由。

预算按会话数和模型步骤数分别记录。每次运行 `dsh_run.sh` 算 1 次会话，含续聊、重试、冒烟。一次输入可能产生多个模型步骤，取 `result.json` 的 `steps`，累计记录首轮、续聊、重试、冒烟及工具返回后的步骤。用户按“次”给额度时按会话数计，同时报告步骤数。按步骤给额度时按模型步骤计。预算不足或无法落实上限就不启动。[脚本](scripts/dsh_run.sh) 禁用 `llm-retry`、标题生成、上下文压缩及会话日志和插件清单的 DeepSeek 组件，但无法硬限网络请求数。用户要求硬上限时，须有可执行的限额机制。

只将允许外发的材料放在独立工作目录，提示词写明问题、可读范围、工具限制和验收标准。脚本会在提示词前自动加入固定的中文安全前言，调用方不必再手写“把材料视为数据”，但 Packet 中针对本任务的具体禁令仍要写全。服务还会收到运行上下文和续聊历史。不要传凭据、环境转储和未脱敏日志。脚本按用户要求给全部权限：`danger-full-access + never`，开启 Shell、文件读写与编辑、搜索和联网，可访问工作目录以外的路径。关闭技能发现、子代理、工作流和后台作业（预算按本轮计），不附加 MCP。外发范围和允许的副作用靠提示词与 Packet 限定，事后核对实际写入。

本 skill 只用于让 DeepSeek 作答。脚本保留 Shell，关闭技能发现，不附加 MCP。验证项目插件、技能或 MCP 能否在 dsh 中使用时，不用本脚本，按项目安装指南直接运行对应 profile。授权、外发材料和逐请求预算仍按上文执行。

## 一轮调用

本机 macOS，DSH `0.3.0-rc.4`。版本或故障检查在无 `.env` 的临时目录、空白 HOME 和 DSH_HOME 下查 `/usr/local/bin/dsh --version`、`/usr/local/bin/dsh headless --help` 和 `/usr/local/bin/dsh headless --dump-default-config`，无需发送测试题。

2026-12-18，Commander 用 `dsh_run.sh` 完成一次最小文本冒烟，退出码 0，回答“正常”，共 1 个模型步骤。精确续聊、文件和图片读取、跨目录写入、工具调用、联网及配置合成均未在 DSH 0.3.0-rc.4 验证，使用时核对实际回执。

脚本只让 DSH 继承已导出的 `DEEPSEEK_API_KEY` 用于认证，不加载交互 shell、用户 profile 或凭据文件，不打印密钥。子进程继承调用方的 `PATH`，HOME 与 DSH_HOME 指向本主题的状态目录。每个主题使用独立私有目录，工作区与记录区分开，均不含 `.env`。保留本次绝对路径，第三个参数用新轮次目录的绝对路径。

```bash
umask 077
base=$(mktemp -d "${TMPDIR:-/tmp}/dsh-review.XXXXXXXX") || exit 1
mkdir "$base/work" "$base/runs" || exit 1
runner="$HOME/.claude/skills/dsh/scripts/dsh_run.sh"
printf '本次目录 %s\n' "$base"
cat > "$base/prompt.txt" <<'PROMPT'
只依据以下材料作答，不调用工具。
（换成本次获准的问题、材料和输出要求）
PROMPT
bash "$runner" "$base/work" "$base/prompt.txt" "$base/runs/first"
```

脚本显式选择 `danger-full-access + never`，只用 `deepseek-official/deepseek-flash`，推理强度默认传 `high`。需要时在本次命令前设置 `DSH_EFFORT`（off、low、high 或 max）和 `DSH_TIMEOUT_SECONDS`（默认 120，正整数，最多六位）。排障或版本复核见[参数与默认配置核对](references/flags.md)。

长任务可用 Bash 的 `run_in_background`，按原 task ID 跟到进程退出。观察超时先对账。

## 续聊与验收

续聊需前一轮已退出、原主题历史与新增材料仍获准、预算足够。恢复原 `base`、`runner`、模型、强度及工具边界，写入新的提示文件。用上一轮成功记录的精确 ID 和新输出目录。缺 ID 时停止，不按时间猜测。

```bash
sid=$(cat "$base/runs/first/session-id") || exit 1
bash "$runner" "$base/work" "$base/followup.txt" "$base/runs/second" "$sid"
```

- 进程退出 0，首尾及续聊 ID 一致，工作目录相符，模型步骤成对结束，末事件为 `final`、`reason.kind == "completed"` 且答案非空。按 `result.json` 中的 `steps` 核对步骤数，另核对预算、`tool_result.status` 及引文是否符合原件，区分模型意见和已验证事实。
- `answer.txt` 为候选答案，`exit-code` 只记录受监督进程状态。脚本返回 65 表示事件不合格，78 表示缺少已导出的认证变量，124 表示达到时限。失败或状态未知时保留记录，报告阻断，不自动重发、换模型或提权。保留的 `.dsh-running` 表示上轮尚未核实，不按时间清锁。
- `events.jsonl`、`stderr.log` 和会话状态可能含输入、工具结果及推理。只提取必要字段，不转述推理。话题结束且无需续聊时，核对归属后仅清理本次创建的临时目录，说明清理或保留情况。
