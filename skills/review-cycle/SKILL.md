---
name: review-cycle
description: Claude Commander 按 Writer/Reviewer 规则编排 Codex 或 Grok 的独立代码审查和方案挑战，追踪精确回执并验证报告。仅已授权开发任务可继续修复。用户直接输入的原生插件命令及 AGY 第二意见走各自入口。
---

# 独立审查与验收

## 范围与角色

纯审查只返回经核实的分级意见。原任务已授权开发或修复时，Claude 可在既定范围内安排修复和验收。Reviewer 不得修改被审内容。本机 Codex 插件 1.0.6 和 grok-build 0.2.1 的审查入口经补丁已具全权限。派发与取材前后核对内容指纹。指纹只能发现已覆盖内容的变化，不能提供隔离。按用户与当前 Packet 核对提供方、数据目的地、可读路径、允许的副作用、再委派和剩余预算。真实调用、失败、重试及回落均计入。无外发或必要证据写入授权时不派发。

按全局 CLAUDE.md 的 Writer / Reviewer 选择 fresh 审查者，排除所有实际实现贡献者，包括途中失败或回落前改过文件的执行。不得让原实现线程自审。数据正确性、安全、并发、金额或单位、生产写入路径等高风险工作，即使改动小也须异构审查，找不到合适提供方时交用户决定。非高风险同提供方回落须符合全局路由并披露。复杂设计取舍可追加一次挑战审查。

只提供获准的目标快照、需求、验收标准和差异，不带作者推理或结论。审查期间保持版本稳定。记录实际提供方、模型和可验证的 effort，未知记 UNKNOWN。请求模型默认值见 [review.mjs](scripts/review.mjs)。Codex review 的 effort 取生效配置，不从请求模型猜测。

## 派发和查询

Claude 使用 [rc.sh](scripts/rc.sh) 调用已启用、登记与 manifest 版本相符的插件。只支持审查和查询，拒绝 cancel、stop、task、run、写入和恢复参数。用户手动输入的原生命令遵循插件自身规则。

在目标 Git 工作区执行。将 `RC_EVIDENCE_DIR` 导出为 Commander 持有的仓库外私有目录绝对路径（0700），排除在 worker 写入范围外。任务已有 `RC_TASK_ID`、`RC_ATTEMPT` 时一并导出。必要时用 `RC_SENSITIVE_PATHS` 的相对路径 JSON 数组补充敏感名称。保持工作区、namespace、会话及这些变量一致。

| 审查 | 派发 | 状态 | 结果 |
| --- | --- | --- | --- |
| Codex 文本审查 | `codex-review`，不接受 focus | `codex-status` | `codex-result` |
| Codex 结构化挑战 | `codex-adv` | `codex-status` | `codex-result` |
| Grok 文本审查 | `grok-review` | `grok-runs` | `grok-show` |
| Grok 结构化挑战 | `grok-critique` | `grok-runs` | `grok-show` |

`--path` 可重复，只允许工作区相对文件或目录。检查覆盖整个目标，超出授权清单的差异会阻断派发。整份差异获准时才用 `--path .`。指定工作区用 `--scope working-tree`，分支用 `--base <ref>`。示例中的路径换成实际授权文件。

```bash
RC="$HOME/.claude/skills/review-cycle/scripts/rc.sh"
receipt=$("$RC" codex-review --scope working-tree --path src/foo.py --path tests/test_foo.py) || { printf '%s\n' "$receipt"; exit 1; }
id=$(printf '%s' "$receipt" | jq -er '.jobId') || exit 1
status=$(printf '%s' "$receipt" | "$RC" codex-status "$id" --receipt - --wait-min 25) || { printf '%s\n' "$status"; exit 1; }
printf '%s\n' "$status"
if printf '%s' "$status" | jq -e '.status=="completed" and .waitTimedOut!=true' >/dev/null; then
  printf '%s' "$receipt" | "$RC" codex-result "$id" --receipt -
fi
```

- 保留 stdout 原回执和宿主后台 handle。证据目录按精确 job ID 独占保存派发原件。查询通过 stdin 传原回执，或用 `--receipt <文件>` 指定证据目录直属的普通单链接 JSON。无 ID 的列表仅用于盘点。派发失联、版本变化、原件缺失或身份不一致时按 UNKNOWN 对账，不能按最近任务猜测或直接重派。
- 核对每次退出码、job ID、工作区、会话和状态。queued/running 继续跟踪。`waitTimedOut` 表示观察超时，最多再等一轮，之后报告最后状态、ID 和恢复位置。failed/cancelled 属执行失败。额度错误先确定原执行终态及预算再按路由回落。只有 completed、索引与存档身份一致、结果退出码为零、目标匹配且报告有效时才验收。

## 取材与证据

- 分支绑定基线提交、merge-base、HEAD 和差异。工作区分开绑定暂存与未暂存补丁、变更文件的索引对象、类型与原始字节、未跟踪路径与内容。未首提交时以空树为基线。未进入 diff 的既有文件不在指纹内。派发前后复算。敏感文件无法仅凭元数据排除变更时，即使使用 `--base` 也可能阻断。可在获准的干净快照核对同一基线，不能跳过预检。
- **Codex** 原生输出缺 jobId 时，按本次 threadId 在同工作区、版本、namespace 中唯一匹配。查询时复核当前指纹和结果载荷哈希。`codex-adv` 遇插件处理后的未跟踪名称与 Git 原名不符会停止。需要时对照原始差异另核对 Codex 取材，特别是 textconv 与空白内容。
- **Grok** 按 worker 存档核对原 jobId、线程、工作区、取材前后指纹及上下文 SHA-256。内联正文须匹配禁用 textconv 的补丁和未跟踪文本。派发前判定正文省略、纯空白被清空或 `self-collect`（如超 2 个变更文件、未跟踪文件超 24 KiB、补丁超 256 KiB）时不启动，返回 `NEEDS_SNAPSHOT`（`launched: false`，退出码 3，确定未发、0 次模型启动），应改派获准快照或缩小路径；它不是 UNKNOWN。已发 job 的取材证据缺失或不符时，查询仍返回 UNKNOWN。旧回执不会重新计算派发时的正文。该证据只覆盖初始材料，无法保证后续读取的工作树不变。
- 会话结束前保留必要回执和恢复信息，核对活跃日志引用及线程归属。遇引用冲突、线程错配或钩子依赖问题时按 [SessionEnd 清理与恢复](references/session-end.md) 处理。网络、MCP 和仓库外资源另核对已获准的脱敏证据。

## 核实与交付

标明实际实现者和 Reviewer、范围、task/attempt、精确 job ID、基线、内容指纹、报告哈希及终态。逐项用源码、调用链和测试核实。列出 file:line、触发路径、机制、影响、证据、阻断性和最小修复建议。按缺陷本身影响定级，现网暴露程度另列。证据不足标待核实，驳回说明理由，无发现不推断测试通过。

- P0 涉及错误结果、数据损坏、安全问题或不可用，必须修。
- P1 为影响有限的真实缺陷或需求偏差，应修。
- P2 为可选改进，默认不修。

已授权修复时，小修改由 Claude 处理，较大改动按路由交给 Writer。超范围、接口或数据格式变化及高业务风险先核对相应授权。实际修复者在最终代码执行相关测试、构建和静态检查，回传命令、退出码、结果与未验证项。较大修复须经 fresh 复审，再由 Claude 对照同一版本验收。`review-cycle` 中由 Claude 完成的小修，若属高风险或修复的是 P0，必须按 Writer/Reviewer 链做 fresh 复审。其余小修由 Claude 在同一版本上验收即可。全任务最多两轮，生产写入类脚本最多三轮，预算先耗尽则更早停止。未通过时报告阻断与剩余风险。提交、推送、合并、部署、数据库变更、删除用户数据、修改凭据或生产配置、终止既有任务都须对应明确授权。
