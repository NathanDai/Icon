# 插件脚本快照

这里保存 Codex 1.0.6 和 Grok Build 0.2.1 在应用 A1–A5、B1–B4 前的 6 个文件。测试只对临时副本打补丁和检查语法，不执行插件脚本，也不需要本机安装插件。

## 来源与生成方式

这 6 份快照生成于 2026-12-17 15:34:39（UTC+8）。下表的来源相对于 `~/.claude/plugins/cache/`，目标相对于本目录。按表逐字节复制，保留 `scripts/` 下的相对路径，去掉原件的备份后缀。不要添加文件头、格式化或转换换行符。

| 插件缓存中的来源 | 快照路径 |
| --- | --- |
| `openai-codex/codex/1.0.6/scripts/codex-companion.mjs.orig-1.0.6` | `codex/scripts/codex-companion.mjs` |
| `openai-codex/codex/1.0.6/scripts/lib/codex.mjs` | `codex/scripts/lib/codex.mjs` |
| `xai-grok-build/grok-build/0.2.1/scripts/grok-bridge.mjs.orig` | `grok-build/scripts/grok-bridge.mjs` |
| `xai-grok-build/grok-build/0.2.1/scripts/lib/git.mjs.orig` | `grok-build/scripts/lib/git.mjs` |
| `xai-grok-build/grok-build/0.2.1/scripts/lib/grok.mjs.orig` | `grok-build/scripts/lib/grok.mjs` |
| `xai-grok-build/grok-build/0.2.1/scripts/lib/state.mjs.orig` | `grok-build/scripts/lib/state.mjs` |

采集时 Codex 的 `scripts/lib/codex.mjs` 尚未应用 A3，因此直接复制该文件。更新快照时先确认各原件仍处于未打补丁状态。

Grok 的四份统一 diff 于 2026-12-17 15:42:22（UTC+8）用 `diff -u` 比较上述 `.orig` 和本机修复后的同名脚本生成。更新 B2、B4 时已核对四份快照均与 `.orig` 逐字节一致，回放各自的 diff 后也与当时的本机脚本逐字节一致。

## 离线验证

在本 skill 的 `tests/` 目录运行 `node --test`。三项快照测试分别在系统临时目录中创建插件树和登记文件，并复制 [清单](../../patches/manifest.json) 和四份 diff。

- 未打补丁的树应报告 9 项 `missing`。`apply` 后应报告 9 项 `applied`，6 个文件均通过 `node --check`，再次 `check` 退出码为 0。
- 另一棵树用系统 `patch` 和清单中的文本替换独立生成。直接运行 `check` 应报告 9 项 `applied`，退出码为 0。
- 已有其余 8 项补丁时应只补 A5。B1 插入 `sessionId` 的差异块将下文截到 `prompt,`，避免 A5 改动 agent 后导致 B1 反向检查误报漂移。
