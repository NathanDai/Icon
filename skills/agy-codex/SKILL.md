---
name: agy-codex
description: Codex 使用 AGY（Google Antigravity CLI）处理给定材料的简单提取、明确规则校验和成文写作，或检查 AGY 版本、额度与能力。代码、复杂分析、调研、排障和审查只在用户对当前任务明确指定 AGY 时外派。
---

# Codex 使用 AGY

## 选择任务和权限

普通提取、校验和写作由 Codex 提供必要材料、判据与交付格式。代码开发、调用链、架构、复杂分析、外部研究、根因排查、代码审查及技术文档中的事实判断默认由 Codex 完成。材料多、上下文长或需要第二意见都不自动扩大分工。最终判断留给 Codex。

- 核对用户允许的模型、数据目的地、读写范围、工具和剩余预算。被 Claude 委派时还须当前 Packet 明确允许 Codex → AGY。禁止外发、完全只读、禁止必要认证或缓存、预算为零时不发起模型任务。每次预扣，失败、冒烟、重试、续聊、回落和内部请求均计入。无法落实硬上限时不启动相应步骤。
- 默认且唯一的路由模型为 `Gemini Neon (High)`，传 `--model gemini-4-neon-high`，省略 `--effort`。
- 仅当用户点名 Carbon High 或 Packet 明确写明需要最深推理时，才可用 `--model gemini-4-carbon-high`，日常不派。保留用户已授权的可见功能范围，不继承其他 Agent 的路由。专项功能须本次明确要求。禁止反向启动 Claude Code、绕过 AGY 换入口、擅改认证、订阅或付费设置。
- 每次 headless 调用必须带 `--dangerously-skip-permissions`，包括内建查询、冒烟、重试、续聊、图片和 stream-json。遵守用户指定的兼容方式，不研究省略该参数，不以 allow-list、`--settings` 或 deny 规则替代。该参数可能自动批准操作，仍可能遇到系统拒绝。保持已有权限、沙箱和信任设置。`-p`、`--mode plan`、`--sandbox`、提示词和状态对比都不能证明只读隔离。需要隔离却无法落实时由 Codex 继续获准工作。
- 按任务核查调用前后的 Git 状态和 diff，仓库外用目标摘要。意外改动报告用户并保留现场，不自动回滚。状态对比无法证明远程无副作用。拒绝时报告受阻资源和未验证范围，不主动提权。

## 普通调用

2026-12-19，Commander 在 AGY 1.6.1 上用 `gemini-4-neon-high` 完成写作和审查各一次，两次真实调用均退出 0，`status` 为 `SUCCESS`。另用 `--print-timeout 5m` 分别传入 Carbon 显示名、Carbon ID 和 `Gemini Helium (High)`，三次最小文本冒烟均退出 0，`status` 为 `SUCCESS`，回答“正常”。Helium 不参与路由或回落。`/usage` 已验证。精确续聊、结构化输出、流式多轮、`/quota`、`/credits` 等其他内建查询、内置出图工具、工具调用和联网均未验证，使用时核对实际回执。详见[当前版本验证与验收说明](references/validation.md)。

每轮在已授权的私有目录准备 `prompt.txt`，用 `run` 指定其绝对路径。提示词只含必要片段、目标、已知事实、绝对路径、授权边界、验收标准和返回要求。Antigravity 内 Neon 上下文上限为 512K tokens，提交大份材料时按 512K 控制总量（本机未用 `/context` 实测）。不要转发整段聊天、凭据或无关日志。只分析时明确禁止增删改项目文件、写库、SSH 写入、对象存储写入、通知等操作，限定只读命令。文字工作限定草稿路径。禁止未获准的子代理、workflow、swarm，纯文本冒烟禁用工具。

```bash
prompt=$(cat "${run:?}/prompt.txt") || exit 1
test -n "$prompt" || exit 1
agy --dangerously-skip-permissions --disable-slash-commands --model gemini-4-neon-high --output-format json --print-timeout 5m -p "$prompt" > "$run/out.json" 2> "$run/err.txt"
```

普通输入按字面处理，明确需要且获准展开斜杠命令或技能时去掉 `--disable-slash-commands`。每轮分开保存 stdout、stderr 和退出码。显式设 `--print-timeout`，按任务规模调整。长任务使用执行工具的后台会话追踪原进程至退出。输出文字或观察超时均不足以判定终态。

## 验收与续聊

- 同时核对退出码 0、JSON `status == "SUCCESS"`、无提前终止的 `finished_reason`、无非空 `denied_actions`，以及 stderr 中的工具拒绝。模型名无效时退出 1，`status` 为 `ERROR`，`finished_reason` 为 `error`，按失败处理并核对顶层 `error` 字段。文本核对非空 `response`，结构化结果核对 `structured_output`、schema 和业务值。产物按实际文件验收。
- 提取和规则校验要求原文位置、命中和不确定项，复核漏项、关键数值、单位与边界。写作核对引用和事实。模型意见只作证据，分歧回到原件，必要时由 Codex 接手。按合同回传 STATUS、FINDINGS、RELEVANT_FILES 或 FILES_CHANGED、TESTS、RISKS、NEXT_ACTION 及关键 file:line，不回贴整份日志。
- 用本次 JSON 的非空 `conversation_id` 记录主题与 UUID，缺失记 UNKNOWN。续聊须历史及新增材料仍获准，使用 `--conversation "$sid"` 和增量说明，核对返回 ID 及本轮业务结果。禁用 `-c`、`--continue` 和最近会话缓存匹配。旧模型主题用获准摘要新开 Neon 会话。独立审查用新会话，不带作者推理。
- `print_timeout`、`interrupted`、`error` 或工具被拒均不验收。先核实原进程和副作用。确认原因已消除、重试安全且有预算时最多重试一次。429 或积分不足先查额度，同池不换模型。Neon 不可用时，允许范围内的分析和技术文档由 Codex 接手，成文写作等待额度恢复。同池不换 Carbon/Helium。受派时遵守原合同，不擅自安排定时恢复。

## 诊断和专项能力

用 `agy --version` 确认本机版本，`agy --help` 核对参数。1.6.1 的 `-v` 单独使用会因缺少参数退出 2。认证访问获准时 `agy models` 列出可见模型的 ID 和显示名，以制表符分隔，无法证明有额度或调用成功。遇登录等待或认证失败时停止查询，网络错误不能推断额度。只在用户要求实测且预算允许时发模型探针。

```bash
agy --dangerously-skip-permissions --print-timeout 1m --output-format json -p '/quota'
agy --dangerously-skip-permissions --print-timeout 1m --output-format json -p '/credits'
```

内建查询单独运行，不混入任务，不加 `--disable-slash-commands`。`/usage` 实测退出 0，`status` 为 `SUCCESS`，`num_turns` 为 0，`command.name` 为 `usage`。`command.data.groups` 有 `Gemini Models` 和 `Claude and GPT models` 两组，每组 `buckets` 含两个窗口（`window` 为 `weekly`、`5h`），均有 `remaining_fraction`。本次 Gemini 组有 `reset_time`，Claude/GPT 组满额时为 `null`。`/quota`、`/credits` 等其他内建查询未验证，使用时核对实际回执中的 `num_turns`、用量和会话 ID。查 `/usage` 或 `/quota` 时，若 `command.name` 为 `usage` 且有 `command.data.groups[].buckets[]`，按 `window` 分开报告各池的周和 5 小时额度。`remaining_fraction` 乘 100 得百分比。仅当 `reset_time` 非空时换算到用户时区，缺失或为 `null` 时注明未提供。所有适用窗口均有余量才可用。积分另看 `command.data.remaining_credits`。

内部调用默认关闭，例外须用户明确授权具体功能、目的地及调用上限，受派还须列入 Packet。无法约束内部模型和预算时不启动。出图由 AGY 内置出图工具（Nano Banana）完成，与所选推理模型无关。内置出图工具在 AGY 1.6.1 未验证。
