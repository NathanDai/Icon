# SessionEnd 清理与恢复

跨目录清理只处理事件中已结束的会话，按启用插件版本定位状态。钩子核对会话、工作区、终态、进程、存档及报告归属，只把符合条件的专属进度日志记为 `cleanup-candidate-retained`，不删除任何文件，索引、结果、日志和 broker 全部保留。脱敏清理记录位于 Claude 配置目录的 `logs/cross-cleanup.jsonl`。原生插件的 SessionEnd 另按自身规则执行。

## 会话结束前

先保存回执、结果及必要的恢复信息。以下两种风险是改为只记录候选的原因。需要删除日志时由用户单独授权，先按原回执核对再处理。

- **P1 活跃日志引用**　另一活跃 job 的索引已指向新日志，存档仍引用待清理日志时，清理可能删除仍在使用的日志。核对活跃 job 的索引和存档是否一致、是否共享引用。
- **P1 结果线程错配**　索引和存档属于线程 A，结果载荷属于线程 B 时，清理仍可能删除 A 的诊断日志。用原回执精确查询，核对各处线程和审查类型。

两种情况在旧版本中均会被删除；现已停用删除，`test_cleanup_retention.py` 分别验证两种场景下日志保留。若将来恢复删除，须先让 `requireExclusiveProgress` 检查其他活动作业的存档、`usableReview` 核对三处线程归属，并联动更新钩子摘要。

## 依赖恢复

钩子依赖 Node.js，在加载前核对 Icon 仓库 `skills/review-cycle/scripts/` 中 `cleanup.mjs`、`plugin.mjs`、`report.mjs` 的 SHA-256。依赖校验失败时返回非零，保留插件状态，记录脱敏原因与恢复提示。

收到 `dependency-missing` 或 `dependency-version-mismatch` 时，核对钩子固定的摘要和 CC Switch 链接。修复链接、恢复对应版本或联动更新外部钩子均须有相应授权。恢复后在临时 Claude home 运行外部钩子仓库的 `test_cross_cleanup.py`，不要向真实会话重放 SessionEnd。两仓分开检出时可将 `RC_TEST_REVIEW_CYCLE_DIR` 指向 Icon 的 `skills/review-cycle`，测试用临时链接和假插件。
