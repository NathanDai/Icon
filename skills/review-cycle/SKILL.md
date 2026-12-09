---
name: review-cycle
description: 由 Claude 主动编排的独立代码审查流程：派 Codex / Grok 只读审查（review、adversarial-review、critique），按 id 追到终态取结果，Claude 逐条核实后分级输出；在已授权的开发/修复任务里继续完成"核实 → 范围内修复 → 测试 → 验收"。用于按全局 CLAUDE.md Writer/Reviewer 规则需要独立审查一个 diff 时，或用户要求 Codex/Grok 审查、挑战方案时。AGY 的第二意见走 agy skill；用户手动输入的 /codex:review、/grok-build:review 等原生命令按插件自身规则执行，不走本流程。
---

# review-cycle

原生 `/codex:*`、`/grok-build:*` 命令设了 `disable-model-invocation`，Claude 调不起；本 skill 通过白名单入口 `~/.claude/skills/review-cycle/scripts/rc.sh` 直调插件脚本。入口只开放审查与查询，`cancel`/`stop`/`task`/`run`/`--write`/`--resume` 都会被拒绝——终止任务和写入型委派不属于自动编排。入口核对启用设置、安装登记及 manifest 版本。升级后，旧回执保持原映射，版本有变化时查询返回 UNKNOWN。

## 先定模式

从原始任务的授权判断，不从审查结果推断：

- **纯审查**（用户只要审查意见）：Reviewer 只读，Claude 核实后输出分级结果，不改任何文件。
- **已授权开发/修复**（用户已让 Claude 实现或修复）：审查是交付前的一步，确认的问题在原授权范围内修，测试通过后由 Claude 验收。

插件里 `codex-result-handling`、`grok-run-output` 的"列完审查结果必须 STOP 问用户"约束的是原生命令的结果呈现，本流程不加载它们。纯审查模式下行为本来就一致（不改文件）；开发模式下是否修由原任务授权决定，下面的边界仍然适用。

## 选 Reviewer

按全局 CLAUDE.md「Writer / Reviewer」选第一个可用的异构 Reviewer，并记下实际用了谁（含模型）。默认请求模型以 `scripts/review.mjs` 为准。Codex review 入口未显式指定 effort，实际档位由生效的配置层决定；缺少可核对的运行证据时记 UNKNOWN。

- 设计取舍、并发、安全、数据正确性等复杂问题，在常规 review 之外加一次挑战审查：Reviewer 是 Codex 时用 `codex-adv`，是 Grok 时用 `grok-critique`。二者通常只选一个。
- 非高风险的单点小改动（几行、能一句话说清 diff）由 Claude 验收 diff，可以不派外部审查；高风险的小改动（数据正确性、安全、并发、金额/单位、生产写入路径）仍按全局 CLAUDE.md 至少派一次独立 review，可不加挑战审查。

## 派发与追踪

在目标 Git 工作区执行。沿用任务现有的 Task ID 和 attempt 时，分别设置 `RC_TASK_ID`、`RC_ATTEMPT`。将 `RC_EVIDENCE_DIR` 设置为已授权、位于工作区外的证据目录绝对路径。目录由 Commander 持有，权限为 0700，排除在各 worker 的写入范围之外。入口在该目录为每个精确 job ID 独占写入一份派发原件，绑定 provider、插件版本及入口、工作区、namespace、会话、审查类型、路径、基线、内容指纹与本次插件输出摘要。查询时固定使用同一目录，先核对原件再使用 stdout 回执。缺少可信原件的历史回执须另行对账，查询返回 UNKNOWN。启用 Bash 宿主后台执行时，同时保存 handle 与 stdout 回执。派发过程失联先对账。

```bash
RC=~/.claude/skills/review-cycle/scripts/rc.sh
receipt=$("$RC" codex-review --scope working-tree --path src/foo.py --path tests/test_foo.py) || exit
id=$(printf '%s' "$receipt" | jq -er '.jobId') || exit
printf '%s' "$receipt" | "$RC" codex-status "$id" --receipt -
printf '%s' "$receipt" | "$RC" codex-result "$id" --receipt -
```

- **范围。** `--path` 可重复，按原任务的授权列出工作区相对文件或目录。只有整份 diff 均可送给该 Reviewer 时才用 `--path .`。内置凭据、私钥和敏感配置名称检查可用 `RC_SENSITIVE_PATHS` 补充，其值为工作区相对路径的 JSON 数组，目录覆盖后代。派发与查询保持该变量一致。入口在读取差异前核对名称。清单外改动或敏感路径须先处理，跨范围任务可使用已授权的独立快照。审查时保持目标静止。
- **指纹。** `--base <ref>` 使用基线提交、merge-base、HEAD 和分支差异。`--scope working-tree` 分开计算暂存和未暂存补丁，绑定变更文件的索引对象、工作树类型和原始字节，另含未跟踪文件的路径、模式和内容。无首提交时使用 Git 空树基线，回执标记 `head: null`、`unborn: true`。派发前后复算。Codex 在查询时再次核对当前工作区；Grok 按下述 worker 存档核对派发版本。涉及网络、MCP、仓库外资源的高风险审查另核对已有授权的脱敏回执。
- **Codex。** `codex-review` 保留原生文本审查；`codex-adv` 可追加 focus 并返回结构化报告。前台耗时可交给 Bash 宿主后台执行。原生输出缺 jobId 时，入口用本次 stdout 的精确 threadId 在同工作区、同版本、同 namespace 内唯一匹配 job.id，并在取报告时核对该次 stdout 载荷哈希。无匹配或有歧义即 UNKNOWN。
- **Grok。** 用入队回执的 jobId 追踪 `grok-review` 或 `grok-critique`。用 `grok-runs "$id" --receipt - --wait-min 25` 等待，用 `grok-show "$id" --receipt -` 取报告。本机 Grok 后台取材补丁在 worker 收集上下文时归档 jobId、threadId、工作区、取材前后两份 Git 指纹以及实际差异文本的 SHA-256。受管 worker 在调用 CLI 前核对两次路径授权、Git 指纹及派发时的上下文摘要，失败原因记入 job。精确查询还要求内联正文完整；正文省略、旧回执缺少完整性证据或使用 `self-collect` 时返回 UNKNOWN。worker 证据只绑定最初传入的材料，模型后续读取工作树时仍可能看到变化；需要固定版本时使用已授权的只读快照。两家查询均可通过 stdin 传原回执，也可用 `--receipt <文件>` 读取证据目录直属的普通单链接 JSON。无 id 的列表仅用于盘点。
- **终态。** 验证每个查询的退出码、返回 id、workspace、状态和原回执身份。queued/running 继续跟踪；`waitTimedOut` 是观察超时，最多再有界等一轮，之后报告 id、最后状态及恢复位置。failed/cancelled 属该次执行失败。只有 completed 且 result/show 中索引与存档均指向原 id、结果退出码为零、目标指纹一致、有报告正文时才能记录审查结论。报告携带 jobId、内容指纹及报告哈希。发生额度错误先确定上一执行及预算，再按全局规则回落并记录新 Reviewer。
- **SessionEnd。** 跨目录清理只处理事件中已结束的会话。钩子按启用插件版本定位状态，逐条核对会话、工作区、终态、进程、存档及报告归属，清除相符的专属进度日志，保留共享索引、结果和 broker。脱敏清理记录在 Claude 配置目录的 `logs/cross-cleanup.jsonl`。原生插件自己的 SessionEnd 仍由其自身合同管理；会话结束前保存回执、结果及必要的恢复信息。

敏感的已跟踪文件若无法仅凭文件和索引元数据确认未动，入口会停止。原始字节绑定覆盖暂存或未暂存 diff 中的已跟踪文件。未进入这两类 diff 的既有文件超出指纹范围。

**恢复 SessionEnd 依赖。** 钩子需要 Node.js 和 Icon 仓库 `skills/review-cycle/scripts/` 中的 `cleanup.mjs`、`plugin.mjs`、`report.mjs`。钩子在加载前逐个校验脚本内固定的 SHA-256。收到 `dependency-missing` 或 `dependency-version-mismatch` 时，按钩子所列摘要恢复对应的 Icon 版本，通过 CC Switch 修复 Claude 技能目录的现有链接，并核对三个文件的 SHA-256。恢复后在临时 Claude home 运行 `test_cross_cleanup.py` 验证；不要对真实会话重放 SessionEnd。升级时同时审核并更新外部实现与钩子摘要。依赖校验失败会留下脱敏原因和恢复提示，返回非零，保留插件状态。

仅有两仓源码时，可将测试变量 `RC_TEST_REVIEW_CYCLE_DIR` 指向 Icon 检出中的 `skills/review-cycle`。测试会在临时 Claude home 建立链接并加载假插件。

## 已知缺口

- **P1 · 活跃日志引用。** 其他活跃 job 的索引若已指向新日志、存档仍引用待清理日志，SessionEnd 可能删除仍在使用的日志。Commander 在结束会话前对照活跃 job 的索引和存档，遇到矛盾或共享引用时先保全获准留存的日志。
- **P1 · 结果线程错配。** 索引和存档属于线程 A、结果载荷属于线程 B 时，清理仍可能删除 A 的诊断日志。Commander 在 SessionEnd 前用原回执精确查询，核对线程和审查类型，错配时先保全日志。
- **P2 · 显式分支审查。** 即使本地敏感文件未进入分支差异，工作树预检也可能阻断 `--base` 派发，两家 provider 均受影响。Commander 可在已授权的干净检出中核对相同 HEAD、基线及 merge-base 后派发。
- **P1 · 文件名边界空白。** 原生取材及自动选取目标仍用 `trim()` 处理清单，唯一名为一个空格的未跟踪文件可能被漏掉，首尾带空白的文件名也可能失真。Commander 用 `git ls-files --others --exclude-standard -z` 核对原名与实际收集清单，缺项时单独核验该文件并暂缓采信完整性标记。
- **P1 · 分支差异经 textconv 消失。** 两版正文经 textconv 转换后相同时，分支审查可能把空补丁标为完整。Commander 用同一 merge-base 和 HEAD 的 `git diff --no-textconv` 核对原始差异，补丁漏项时另审原始变更。
- **P2 · 纯空白正文。** 未跟踪文本仅含空格、制表符或换行时，取材器的 `trimEnd()` 会清空正文，完整性标记仍可能通过。Commander 按授权逐字节检查原件，单独记录空白变更。

## 核实与分级

Reviewer 的结论只是候选。每条都要对照实际代码、调用链和测试核实：能复现或有确凿代码证据才算确认，否则驳回并写一句理由。输出时每条带 `file:line`、证据和核实结论：

- **P0**：会导致错误结果、数据损坏、安全问题或不可用，必须修。
- **P1**：真实缺陷或需求偏差，影响有限，应修。
- **P2**：可读性、风格、可选改进，默认不修。

结果开头写明实际 Reviewer（工具和有证据的模型，未知写 UNKNOWN）、审查范围、task/attempt（如有）、精确 job/review ID、基线和内容指纹、报告哈希及终态。

## 已授权任务的修复闭环

- 确认的 P0/P1 在原任务范围内修：小修 Claude 直接改；较大的按 Router 交给 writer（Codex `task --fresh`，Task Packet 自包含），Reviewer 本身不动手。P2 不顺手做。
- 完成修复的 Worker 在最终文件上执行原任务的测试、构建及静态检查，回传准确命令、退出码、原始结果和未验证项；Commander 核对结果与最终代码、验收条件的一致性并裁决。由 Commander 直接修复时，其自行执行并核实这些验证。修复改动不小或涉及 P0 时，再派**一次** fresh review 只审修复 diff。最终改动涉及数据正确性、安全、并发、金额/单位或生产写入路径时，无论修复大小，都要再做一次 fresh review。整个任务最多两轮审查（生产写入类脚本可到三轮），达到上限时如实报告剩余验证缺口，仍有分歧就把问题和证据交给用户裁决，不进入无限修复循环。
- 修复要越出原任务范围、改动接口或数据格式、或涉及高业务风险时，先征求授权。

## 始终需要用户单独授权

git commit / push / merge；生产部署与发布；数据库数据或结构变更；删除用户数据或其他破坏性文件操作；修改凭据或生产配置；终止已有的 Codex/Grok 任务。
