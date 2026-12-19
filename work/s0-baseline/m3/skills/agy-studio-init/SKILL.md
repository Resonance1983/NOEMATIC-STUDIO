---
name: agy-studio-init
description: 新装 AGY-Studio 插件或首次接入新项目时，一键初始化项目目录（.agents/agy-studio/）、.git/info/exclude、默认项目机器契约（contract.json）、加速依赖检测与 L1 跨端同步检查，并引导按需定制契约与 CodeGraph 索引。
---

# AGY-Studio 新装与项目一键初始化

> M1 只运行 `node scripts/studio.mjs /agy-studio-init <项目根> --dry-run`。不写项目、不安装或同步。下文为原版设计参考，M1 到此停止。

用于新安装本插件或首次将新项目接入 AGY-Studio 工作流。默认全局脚本路径：`~/.gemini/config/plugins/agy-studio/scripts/init-project.mjs`（若插件安装于项目内或自定义目录，使用实际 `<plugin_root>`）。

## 操作流程

1. **执行一键初始化脚本（零破坏、幂等安全）**：
   运行：
   ```text
   node "<plugin_root>/scripts/init-project.mjs" "<项目绝对路径>"
   ```
   （先预览可加 `--dry-run`；如需同时初始化/同步本地图谱索引可加 `--with-graph`，大型仓库或 Monorepo 可加 `--with-graph --graph-dir "<核心源码子目录>"` 避免全仓索引耗时过长。）
   脚本会自动完成：
   - 创建 `.agents/agy-studio/`、`.agents/agy-studio/images/` 与 `.agents/agy-studio/history/`；
   - 自动将运行期产物（`images/`、`handoff.md`、`history/`、`last-cli-brain.json`、`.codegraph/`）写入 `.git/info/exclude`（兼容常规 `.git` 目录及 Worktree/Submodule），零污染 Git 工作树；
   - 若项目尚无 `.agents/agy-studio/contract.json`，生成一份可用初始契约（已有契约则保持原样不覆盖，并执行校验）；
   - 调用 `upstreams.mjs prepare` 检查 CodeGraph、Ponytail 与 `agy-fast` 状态；
   - 只读检测 L1 `~/.agents/global/` 全局跨端同步状态（**绝不**未经同意修改其他 Agent 配置）。

2. **给出一份可接受的建议**。先看本机已有授权。扫描技术栈、敏感目录和测试。依[本机项目授权](../agy-studio/references/delegation.md)提出一份便于理解的建议，已有有效授权时直接沿用。仅初始化也可以暂不授权。高级配置统一收进自定义，不逐一询问。不得默认启用外部付费服务或改其他工具的设置。

3. **校验与收尾**：
   - 若期间修改了 `.agents/agy-studio/contract.json`，运行 `node "<plugin_root>/scripts/contract.mjs" validate "<项目绝对路径>"` 确认有效；
   - 运行 `node "<plugin_root>/scripts/context-guard.mjs" --doctor "<项目绝对路径>"` 检查 L1/L2/L3 全链路健康状态；
   - 向用户汇报初始化清单、已生成/保留的产物路径与后续推荐入口（`/agy-studio` 开始规划、`/agy-studio-custom` 调节守卫开关），并附上 `[AGY-Studio](customization://agy-studio)`。
