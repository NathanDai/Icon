---
name: dsh
description: "通过本机 DeepSeek Harness（dsh）CLI 委派一次性任务并取回答案。用户明确点名 dsh、deepseek、DeepSeek Harness 或要求续聊时使用；Claude 作为 Commander 需要 DeepSeek 家族的第二意见、审查或调研时也可使用。仅在代码中提到 DeepSeek API、Posseidon 插件的 dsh 安装或打包、归 Codex 的实现与修复工作均不触发。"
---

# 用 DeepSeek Harness 取得第二意见

用户说“让 DeepSeek 看一下这个方案”时，从当前对话提取审查对象、具体问题、允许提供的材料和所需输出。Claude 作为 Commander 可按当前任务授权主动选择此路线。受派 worker 遵守调用方的模型、预算与再委派限制。实现和修复交 Codex，Posseidon 的安装与打包按仓库指引处理。

## 默认参数与范围

- 本机入口为 `/usr/local/bin/dsh headless`。默认模型为 `deepseek-official/deepseek-flash`。用户指定 Pro 时选 `deepseek-v4-pro`。模型与推理强度通过一次性 patch 选择，具体取值见 [flags.md](references/flags.md)。
- 新会话的工作区取启动时的物理 cwd。只把获准交给 DeepSeek API 的材料放入专用工作目录。输出记录放在同级私有目录。脚本将会话保存在该记录目录下的专用 `dsh-state`，和日常使用的 profile 分开。
- 原生 headless 默认为 `workspace-write + ask`。本技能的脚本为审查固定使用 `read-only + never`。prompt 也要写明可读文件、禁止改动、禁止 shell 和转派，按授权决定能否使用网络工具。只读模式仍需限制可读范围。不要提供密钥文件、环境转储、生产凭据或含此类数据的日志。
- 修改代码、安装插件、启用 MCP 或扩大目录权限均不属于本模板。看图可用 `read_image`，读文件用 `read`。不要用模型自述代替工具执行证据。

## 一次性调用

以下为 macOS 的 Claude Code Bash 模板。将示例问题换成本次任务，把获准的输入复制到 `work`。保留 `base` 的绝对路径供后续取件和续聊。

```bash
base=$(mktemp -d "${TMPDIR:-/tmp}/dsh-review.XXXXXXXX")
mkdir "$base/work" "$base/runs"
cat > "$base/prompt.txt" <<'PROMPT'
请给这条发布计划一个第二意见：“先发布，再核对测试结果”。只给出主要风险和一项改进。
仅依据本段文字。禁止读取其他文件、修改文件、运行 shell、联网检索、调用 MCP 或子代理。
PROMPT
runner="$HOME/.claude/skills/dsh/scripts/dsh_run.sh"
printf '本次目录 %s\n' "$base"
bash "$runner" "$base/work" "$base/prompt.txt" "$base/runs/first"
```

脚本默认限时 120 秒。需要 Pro、指定强度或延长时，在上述 `bash` 前设置 `DSH_MODEL=deepseek-v4-pro DSH_EFFORT=high DSH_TIMEOUT_SECONDS=240`。实现使用 Bash 参数数组，提示文件经 stdin 传给 `dsh headless ... --json -`，保留多行文本和引号。输出目录须为新目录。

启动进程已有导出的 `DEEPSEEK_API_KEY` 时，脚本直接继承；否则通过 `/bin/zsh -ic` 加载本机交互环境，再切换到指定 cwd，以独立文件描述符捕获 dsh 的 stdout 和 stderr。脚本只回显最终答案。启动目录与专用状态目录都应没有 `.env`。

较长任务把**同一条 Bash 命令**交给 Claude Code 的 Bash 工具，设置工具参数 `run_in_background: true`。保留工具返回的 task ID、输出目录、cwd，等待任务结束后通过 TaskOutput 或读取该目录取件。观察超时先查原任务，避免并发重跑。

## 续聊

使用同一物理工作目录、同一记录父目录、同一主题对应的精确 ID。工具调用之间用已记录的绝对路径恢复 `base`，不要依赖上一次 Bash 的局部变量。将新问题写入 `followup.txt`，同样带上读写与工具边界。

```bash
sid=$(cat "$base/runs/first/session-id")
bash "$HOME/.claude/skills/dsh/scripts/dsh_run.sh" \
  "$base/work" "$base/followup.txt" "$base/runs/second" "$sid"
```

沿用相同的模型和强度设置，等前一进程完全退出再续聊。原生参数是 `--session-id "$sid"`。新主题省略 ID。不要从全局目录按时间猜“上一次”。

## 取回、验证与失败处理

- 普通模式分开重定向两个流即可取答案。启用推理时 stderr 可含多行 `dsh: reasoning:`；不要合流、截最后一行或向用户转述推理。脚本使用 NDJSON，核对进程退出 0、首尾 session ID 一致、结束事件为 `final`、`reason.kind == "completed"` 且答案非空。
- `answer.txt` 是可呈现的答案。`session-id` 供续聊。`events.jsonl` 与 `stderr.log` 可包含推理、输入材料和工具结果，按私有记录保存。核对运行时只提取需要的字段。`exit-code` 记录受监督进程状态；解析失败时脚本另返回 65。
- dsh 完成一轮后仍可能有失败工具。Claude 应核对工具结果、引文和关键事实，再把候选意见及证据呈现给用户。明确哪些操作成功，哪些只得到模型建议。
- `MISSING_CREDENTIAL` 表示该 provider 在启动环境中没有取得密钥。常见原因是变量没有 export、非交互 shell 没有加载配置。确认已获授权的交互环境能把非空变量传给子进程。脚本启动预检缺失返回 78，dsh 自身遇到缺凭据实测返回 1。诊断只报告有无，不打印值、不读取凭据库。
- 退出 124 表示脚本达到时限。未知 ID、cwd 不匹配、审批不可用或输出不完整时保留记录、报告阻断。不要自行扩大权限、换模型或补跑。
- 按任务预算记录新任务、续聊、重试和冒烟。每启动一次都登记；底层一次任务可有多个模型步骤，读文件后作答实测用了两步。脚本关闭自动 LLM 重试和标题生成。若预算按模型请求计，需给工具后续步骤留额；脚本没有请求次数硬上限。
