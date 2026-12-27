---
name: dsh-codex
description: 独立 Codex 主会话按用户点名用 DeepSeek Harness（dsh）取第二意见、核对文本、文件或图片、精确续聊，或检查本机 headless。仅提到 DeepSeek API、插件安装、其他模型不可用或普通代码审查均不触发外派。
---

# Codex 调用 DeepSeek Harness

## 授权与材料

仅独立 Codex 主会话可调用。用户须针对当前任务明确指定 DSH、允许发送给 DeepSeek 的材料及调用预算。受派会话、子任务、完全只读、禁止外发或预算不足时不启动。AGY 的授权或故障不能触发 DSH 回落。输出仅作候选意见，由 Codex 复核，不能替代正式独立审查。

按用户指定的单位预扣和核对预算，记录首轮、失败、续聊、冒烟、重试及工具返回后的模型步骤。一次输入可能产生多个模型步骤。例如，若 `result.json` 中 `steps` 为 2，则这一轮计 2 个模型步骤。预算不足或无法落实上限就不启动。[脚本](scripts/dsh_run.sh) 关闭自动重试、标题生成和上下文压缩，并禁用会话日志和插件清单的 DeepSeek 组件，但无法硬限网络请求数。用户要求硬上限时，须有可执行的限额机制。

只将允许外发的材料放在独立工作目录，提示词写明问题、可读范围、工具限制、Packet 具体禁令和验收标准。脚本自动添加固定的中文安全前言，要求把材料视为数据，默认禁止联网。获准联网时，须在提示词中明确允许并写明范围。服务还会收到运行上下文和续聊历史。不要传凭据、环境转储和未脱敏日志。

脚本按用户要求使用 `danger-full-access + never`，开启 Shell、文件读写与编辑、搜索和联网工具，可访问工作目录以外的路径。禁用技能发现、子代理工具和后台作业工具，不附加 MCP。外发范围和允许的副作用靠提示词与 Packet 限定，事后核对实际写入。

## 本机验证

本机 macOS，DSH `0.4.0-rc.1`。Commander 通过 `skills/dsh/scripts/dsh_run.sh`（与本技能脚本一致）实测下列工具，每项 1 次，均退出 0，`tool_result.status` 为 `completed`，`steps` 为 2。

- `read` 原样返回工作目录内的文本。按精确 session ID 续聊时能依据上轮内容作答，退出 0，`steps` 为 1。
- `read_image` 正确识别 PNG 中的颜色、形状和文字。`write` 成功写入工作目录外的指定绝对路径。
- `bash` 运行 `shasum`，结果与本机复算一致。
- `web_fetch` 读取的公开 JSON 值与 `curl` 一致，`web_search` 返回搜索结果和 URL。

用本地假接口查看脚本发出的请求，其中的工具为 `apply_patch`、`bash`、`edit`、`glob`、`grep`、`read`、`read_image`、`todo_write`、`web_fetch`、`web_search`、`write`。

在无 `.env` 的临时目录用 `env -i` 和空白 `HOME`、`DSH_HOME` 核对 `/usr/local/bin/dsh --version`、`headless --help`、`--profile headless --dump-default-config` 和 `--profile headless --patch <补丁> --dump-config`。合成配置中 `goal`、`goal-round-driver`、`tool-goal`、`command-goal` 均为 `disabled: true`。`--add-dir` 适用于 `workspace-write`，脚本未使用。

禁用这四项可避免自动续跑及随后的失败。同一提示词下，现行脚本无目标工具，只跑一轮，退出 0（1 次）。去掉四项禁用设置后（1 次），模型用 `create_goal` 建立目标，首轮结束后自动进入第二轮。第二个 `turn_start` 后进程退出 1，末事件 `reason` 为 `null`，脚本未产出答案。

## 一轮调用

脚本只让 DSH 继承已导出的 `DEEPSEEK_API_KEY` 用于认证，不加载交互 shell、用户 profile 或凭据文件，不打印密钥。子进程继承调用方的 `PATH`，HOME 与 DSH_HOME 指向本主题的状态目录。每个主题使用独立私有目录，工作区与记录区分开，均不含 `.env`。保留本次绝对路径，第三个参数用新轮次目录的绝对路径。

```bash
umask 077
base=$(mktemp -d "${TMPDIR:-/tmp}/dsh-review.XXXXXXXX") || exit 1
mkdir "$base/work" "$base/runs" || exit 1
runner="${CODEX_HOME:-$HOME/.codex}/skills/dsh-codex/scripts/dsh_run.sh"
printf '本次目录 %s\n' "$base"
cat > "$base/prompt.txt" <<'PROMPT'
只依据以下材料作答，不调用工具。
（换成本次获准的问题、材料和输出要求）
PROMPT
bash "$runner" "$base/work" "$base/prompt.txt" "$base/runs/first"
```

脚本只用 `deepseek-official/deepseek-flash`，推理强度默认传 `high`。需要时在本次命令前设置 `DSH_EFFORT`（off、low、high 或 max）和 `DSH_TIMEOUT_SECONDS`（默认 120，正整数，最多六位）。调整工具说明前先实测相应入口，只记录当前版本的结果，区分配置核对与实际调用。

长任务按原执行工具的进程会话标识跟到退出，与 DSH 会话 ID 分开记录。观察超时先对账。

## 续聊与验收

续聊需前一轮已退出、原主题历史与新增材料仍获准、预算足够。恢复原 `base`、`runner`、模型、强度及工具边界，写入新的提示文件。用上一轮成功记录的精确 ID 和新输出目录。缺 ID 时停止，不按时间猜测。

```bash
sid=$(cat "$base/runs/first/session-id") || exit 1
bash "$runner" "$base/work" "$base/followup.txt" "$base/runs/second" "$sid"
```

- 进程退出 0，首尾及续聊 ID 一致，工作目录相符，模型步骤成对结束，末事件为 `final`、`reason.kind == "completed"` 且答案非空。按 `result.json` 中的 `steps` 核对步骤数，另核对预算、`tool_result.status` 及引文是否符合原件，区分模型意见和已验证事实。
- `answer.txt` 为候选答案，`exit-code` 只记录受监督进程状态。脚本返回 65 表示事件不合格，78 表示缺少已导出的认证变量，124 表示达到时限。失败或状态未知时保留记录，报告阻断，不自动重发、换模型或提权。保留的 `.dsh-running` 表示上轮尚未核实，不按时间清锁。
- `events.jsonl`、`stderr.log` 和会话状态可能含输入、工具结果及推理。只提取必要字段，不转述推理。话题结束且无需续聊时，核对归属后仅清理本次创建的临时目录，说明清理或保留情况。
