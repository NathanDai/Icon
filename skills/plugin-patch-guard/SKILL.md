---
name: plugin-patch-guard
description: 检查并按授权恢复本机 Claude Code 的 Codex 和 Grok Build 插件补丁。插件升级后、Codex 或 Grok 的行为像回到沙箱时，或会话开始时怀疑补丁丢失，就用此 skill。
---

# Claude Code 插件补丁检查

[补丁清单](patches/manifest.json) 的当前基线为 `codex@openai-codex` **1.0.6**（[openai/codex-plugin-cc](https://github.com/openai/codex-plugin-cc)，commit `db52e28`）和 `grok-build@xai-grok-build` **0.2.1**（[xai-org/grok-build-plugin-cc](https://github.com/xai-org/grok-build-plugin-cc)，commit `92b76a6`）。commit 取自 `installed_plugins.json` 的 `gitCommitSha`。从 `~/.claude/plugins/installed_plugins.json` 读取安装版本和路径，检查 Codex 写入与审查权限、Grok 审查沙箱参数和四项 Grok hotfix。

Grok 的 A4 省略审查沙箱参数，A5 将 review 和 critique 从 `explore` 切换到 `general-purpose`，开放 shell、文件写入和 MCP 工具。B2 按持锁进程的 PID 判断进程是否存活，仅在缺少有效 PID 时按锁龄判断。B4 将分支审查的 `git log` 和差异采集限定在已授权的变更路径内。

## 检查与恢复

在本 skill 目录下运行。默认执行只读 `check`。每项结果含安装版本 `version`、基线 `baselineVersion` 和是否一致 `versionMatch`。版本不一致时按插件发出警告（JSON 的 `warnings`），仍按文本锚点或统一 diff 判定补丁状态，退出码不受版本差异影响。

```bash
node scripts/patch_guard.mjs check --json
node scripts/patch_guard.mjs apply --dry-run --json
node scripts/patch_guard.mjs apply --json
```

获准修改插件后才执行 `apply`。它只恢复 `missing`，跳过含 `drift` 的整个文件，不更新基线。同一文件先打统一 diff，再做文本替换。同一版本首次修改文件前创建 `<文件>.orig-<已安装版本>`，已有备份不覆盖，仅供人工对照。

`apply` 在本次运行中首次修改某个文件前，将该文件的原始字节保存在内存中。修改过的 `.mjs` 须通过 `node --check`。若检查失败或该文件后续补丁应用失败，脚本用内存中的内容回滚该文件并报错，保留本次运行前已打的补丁。若回滚前检测到文件内容已被其他进程改动，脚本会报告恢复失败，避免覆盖并发修改。

- `0` 表示全部 `applied`。
- `1` 表示存在 `missing`，其余项均已打。
- `2` 表示存在 `drift` 或错误，例如文件缺失或插件登记异常。

出现 `drift` 时优先走已验证备份恢复：若插件目录存在 `<file>.orig-<已安装版本>` 备份，先用 `patch <备份> <补丁 diff> --dry-run` 验证备份是纯净原始版（能干净应用才算验证通过），通过后把备份复制覆盖 drift 文件，将 `drift` 降级为 `missing`，再走常规 `apply`，享受其备份、内存回滚和 `node --check` 安全轨道。未通过 dry-run 验证不得盲目恢复，以免覆盖并发修改；无可用备份时保留该文件，报告插件版本、文件和补丁 ID，按清单中的补丁说明人工移植，核实新版本的原始锚点或 diff 后更新补丁数据。

任何手工重打补丁之后（含插件重装后的恢复）必须立即运行 `check --json` 确认全部 `applied`。2026-11-19 重装后的手工重打只覆盖了 A1 和旧版 B2/B3，六项漏打且未复查，以 `missing` + `drift` 潜伏至 2026-12-23 才由本流程发现。

## 验收与更新基线

版本不一致时按以下顺序操作。

1. 运行 `check --json`。如有 `missing`，按授权执行 `apply`。如有 `drift`，先按上文处理。
2. 再独立运行 `check --json`，确认退出码为 `0` 且全部补丁均为 `applied`。
3. 获准使用模型调用预算后，对 Codex 和 Grok 各做一次小冒烟。两次均为真实调用，计入预算。
4. 两次冒烟均通过后，用 `node scripts/patch_guard.mjs baseline --dry-run --json` 预览，再运行 `node scripts/patch_guard.mjs baseline --json` 将清单基线更新为安装版本。同步更新本文开头的版本号和 commit。

`baseline` 会重新检查全部补丁。任一项未应用或安装版本不符合语义化版本格式时，预览和写入均拒绝并退出 `2`。离线测试可用 `PPG_INSTALLED_PLUGINS` 和 `PPG_PATCH_DIR` 指向临时登记文件和补丁目录。
