---
name: noematic-studio-init
description: 新装 Noematic Studio 插件或首次接入项目时，一键初始化项目目录（.agents/noematic-studio/，兼容既有 .agents/agy-studio/）、.git/info/exclude、默认契约、本机个人偏好本（~/.agents/global/PREFERENCES.md）与跨端 L1 状态检查。
---

# Noematic Studio 一键初始化

默认插件脚本路径：`<plugin_root>/scripts/init-project.mjs`。

## 操作流程

1. **运行初始化脚本（幂等、零破坏）**：
   ```text
   node "<plugin_root>/scripts/init-project.mjs" "<项目绝对路径>"
   ```
   （先预览加 `--dry-run`；不初始化本机全局个人层加 `--no-global`；需同步建本地代码图谱加 `--with-graph` 或 `--with-graph --graph-dir "<子目录>"`。）
   脚本自动完成：
   - 若项目已有 `.agents/agy-studio/` 则**原位沿用不破坏**；否则创建 `.agents/noematic-studio/{images,history}`；
   - 自动将运行期产物与 `.codegraph/` 写入 `.git/info/exclude`；
   - 若尚无 `contract.json` 则生成初始契约（已有契约绝不覆盖，只做校验）；
   - 自动初始化本机 `~/.agents/global/PREFERENCES.md`（空白 4 分类模板，已有不覆盖）与按当前 OS 裁剪的 `GLOBAL_PITFALLS.md`；
   - 只读巡检加速依赖与外部 Agent（Claude Code / Codex）同步状态（绝不未经同意修改其他 Agent 配置）。

2. **按需定制（可选）**：
   - 用 `ask_question` 询问是否立即定制执行/审计渠道、禁写目录（`forbiddenWriteRoots`）或受保护路径（`protectedPaths`）；
   - 若检测到本机安装了 Claude Code / Codex 且未同步，询问是否执行 `node "<plugin_root>/scripts/sync-agents.mjs" sync`；
   - 告知用户可随时用 `/noematic-studio-prefs` 编辑个人偏好本，或参考 `<plugin_root>/presets/developer-preferences.example.md` 挑选参考条目。

3. **体检收尾**：
   运行 `node "<plugin_root>/scripts/context-guard.mjs" --doctor "<项目绝对路径>"` 汇报 L1/L2/L3 健康状态。
