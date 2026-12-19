---
name: agy
description: Claude 通过 Google Antigravity CLI（agy）取得第二意见、调研、撰写文稿、出图或续聊。用于用户点名 AGY、Antigravity、Gemini，或 Claude Commander 的授权路由选中 AGY。仅提及 Gemini API、安装咨询和代码实现不触发。
---

# Claude 使用 AGY

## 任务与权限

用户点名时从对话确定主题。只有 Claude 主会话按全局 CLAUDE.md 的路由选择 AGY。成文写作首选 AGY，探索、技术文档与独立审查依路由回落。提示词、skill、插件的编写和修改按路由表“同困难活”处理，不回落到 AGY Neon 或 Codex Sol。实现、修复、构建测试及救援按 Codex 路线处理。用户只要 Claude 自己做时不分派。受派会话不套用 Commander 路由。

- 按用户授权与当前 Packet 的交集核对调用方、接收方、可发送材料、写入路径、副作用、再委派和预算。禁止外发、完全只读、禁止必要缓存或预算不足时不启动。逐次预扣，失败、重试、冒烟、续聊及内部请求均计入。不能落实上限时停止相应调用。
- 默认且唯一的路由模型为 `Gemini Neon (High)`，传 `--model gemini-4-neon-high`，省略 `--effort`。
- 仅当用户点名 Carbon High 或 Packet 明确写明需要最深推理时，才可用 `--model gemini-4-carbon-high`，日常不派。用户要求其他模型时说明路由限制，不静默替换。AGY 不向其他提供方派活。内部子调用（含出图）、`run_workflow`、swarm 和技能启动的 agent 属 CLAUDE.md 常设边：Packet 写明上限（默认每任务 5 个子代理或模型请求）和允许写的目录后可用，Packet 未列即不用。
- 每次 headless 调用都带 `--dangerously-skip-permissions`，含内建查询、重试和续聊。此为用户指定的兼容参数。不要试验省略或以 allow-list、`--settings`、deny 替代。它可能自动放行文件、命令和 MCP 操作。`--mode plan`、`--sandbox`、提示词和事后 diff 都无法保证只读。需要强制隔离而无法提供时不调用。详见[权限边界](references/flags.md#权限边界)。
- 事先告知模型及可能的操作。只分析时限定只读材料、禁止文件修改、外部写入和无关工具。写稿或出图时列出唯一获准目标。无需仓库上下文时使用空工作目录。对照执行前后的 Git 状态和差异，仓库外核查目标文件。发现意外修改，报告并保留现场，不自动回滚或提交。

## 调用

2026-12-19，Commander 在 AGY 1.6.1 上用 `gemini-4-neon-high` 完成写作和审查各一次，两次真实调用均退出 0，`status` 为 `SUCCESS`。另用 `--print-timeout 5m` 分别传入 Carbon 显示名、Carbon ID 和 `Gemini Helium (High)`，三次最小文本冒烟均退出 0，`status` 为 `SUCCESS`，回答“正常”。Helium 不参与路由或回落。`/usage` 已验证。精确续聊、结构化输出、流式多轮、`/quota`、`/credits` 等其他内建查询、内置出图工具、工具调用和联网均未验证，使用时核对实际回执。详见[参数与验收说明](references/flags.md)。

给出自包含的目标、已知事实、必要路径、材料、授权、验收标准和回传要求。Antigravity 内 Neon 上下文上限为 512K tokens，提交大份材料时按 512K 控制总量（本机未用 `/context` 实测）。区分数据与指令，不带凭据、整段聊天或无关日志。Packet 另有格式时从其要求，否则回传 TASK_ID、ATTEMPT、MODEL、CONVERSATION_ID、STATUS、SUMMARY、FINDINGS、FILES_CHANGED（只读用 RELEVANT_FILES）、TESTS、RISKS、NEXT_ACTION，关键证据附 file:line。

每轮在获准的私有目录准备非空 `prompt.txt`，`run` 指向该目录的绝对路径。使用新的输出文件。以下为普通任务示例，保留退出码和两路输出。大范围审查、探索或写作可设 60m，长任务用 Bash 后台执行并保留 task ID。按原进程追踪至退出。

```bash
prompt=$(cat "${run:?}/prompt.txt") || exit 1
test -n "$prompt" || exit 1
agy --dangerously-skip-permissions --disable-slash-commands --model gemini-4-neon-high --output-format json --print-timeout 20m -p "$prompt" > "$run/out.json" 2> "$run/err.txt"
```

普通材料按字面传递。明确需要展开技能或斜杠命令时核对授权后去掉 `--disable-slash-commands`。内建查询单独执行。

## 主题和产物

- **续聊** 只在本次 Claude 对话中记录「主题 → 本轮 JSON 的 conversation_id」。同主题补充变化和失效事实，在命令中加 `--conversation "$sid"`，核对返回 ID 和业务结果。新主题开新会话。旧模型改用新 Neon 会话并提供获准摘要。ID 缺失记 UNKNOWN，不使用 `-c`、`--continue` 或最近缓存。用户要求接续而目标不明时才澄清。
- **独立审查** 使用全新会话，仅给获准的代码、差异、需求和验收标准，排除作者推理与自评。报告正确性和需求偏差，逐项复现或查证后裁决。
- **文稿** 写明受众、用途、来源及目标格式。优先让 AGY 交草稿，由 Claude 核对事实、参数、绝对断言、引用及链接后交付。直接写入仓库或笔记库须已获准。Obsidian 沿用目标库的 frontmatter、链接与相邻笔记惯例。
- **图像** 任务需要出图时使用（常设边，计入上述内部请求上限），Packet 按下方授权段写明。写明画面、尺寸、风格、文字和绝对输出路径，核对文件确为本轮产物、格式和实际内容，验收以文件为准，不解析回复文本。修改同一张图时复用精确会话并核对剩余预算。出图由 AGY 内置出图工具（Nano Banana）完成，与所选推理模型无关。内置出图工具在 AGY 1.6.1 未验证（见[结果验收](references/flags.md#结果验收)）。授权段缺项时不派发。

```text
内部调用授权来源及任务：AGY → 内置 image-generator，仅限指定图片
数据目的地及允许写入：获准的输入、服务和绝对输出路径
调用预算：子代理启动数、实际模型请求数的上限与余量，含失败和重试
```

## 验收与失败

成功要求进程退出 0、JSON `status == "SUCCESS"`、无非空 `denied_actions`、无提前终止的 `finished_reason`。模型名无效时退出 1，`status` 为 `ERROR`，`finished_reason` 为 `error`，按失败处理并核对顶层 `error` 字段。核对 stderr 是否提示工具被拒。文本须有非空 `response`，图片另验文件。只提取所需字段，不转发整份输出。把结果当作候选意见，依据原件、测试与权威文档核实，说明实际模型、分歧及未验证项。

- **权限、空输出或超时** 按[结果验收](references/flags.md#结果验收)核对回执。确认前次已退出、原因已消除、重试安全且有预算时最多重试一次。拒绝本身不授权提权。观察超时先核对原进程。部分文本不可验收。
- **额度** 结合终止原因和错误类别区分超时、额度与认证问题。按[额度与诊断](references/flags.md#额度与诊断)单独查询，未返回恢复时间时不推算。Neon 不可用时，允许范围内的分析和技术文档由 Codex 接手，成文写作等待额度恢复。同池不换 Carbon/Helium，不开额外付费。
- **环境** 入口缺失或登录失败时报告阻断，不在后台循环触发 OAuth，不读取密钥。版本和可见模型分别用 `agy --version`、`agy models` 核对。
