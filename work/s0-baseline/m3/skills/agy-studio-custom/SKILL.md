---
name: agy-studio-custom
description: 查看、设置或撤销项目授权，管理模型池与预算。配置和开关 AGY-Studio 的上下文水位提醒（A/B/C 档位与自定义阈值）、图片收件箱守卫、跨会话交接包嗅探、CodeGraph & Ponytail 自动提效、项目契约/通道/红线守卫（contract-guard）、Shell 避坑守卫（shell-guard），以及跨 Agent 全局经验同步（sync-agents）。用于用户想调节阈值、开关任意守卫或同步经验到 Claude Code / Codex 时。
---

# AGY-Studio 自定义

> M1 只运行 `node scripts/studio.mjs /agy-studio-custom --status`。不写配置或授权。下文为原版设计参考，M1 到此停止。

无参数时只汇总本机授权、上下文、图片清理、工程守卫和跨端状态，不改设置。涉及授权、模型池、费用或 Token 预算时按[本机项目授权](../agy-studio/references/delegation.md)办理并返回。其余需求只处理指定项。

用于查看和调整本插件的 `context-guard.config.json` 与 `hooks.json` 独立开关。脚本路径：`<插件根目录>/scripts/context-guard.mjs`（默认全局路径：`~/.gemini/config/plugins/agy-studio/scripts/context-guard.mjs`）。

## 操作流程

1. **查看当前状态**：运行 `node "<plugin_root>/scripts/context-guard.mjs" --status`，向用户简明展示当前档位、阈值、图片守卫开关、收件箱路径及自动清理状态。
2. **明确调整项**：
   - 若用户尚未指定要改哪项，用 `ask_question` 提供清晰选项：
     - **压缩提醒档位**：
       - `B 均衡档：150k 软提醒 / 220k 强提醒 (Recommended)`
       - `A 省钱档：120k 软提醒 / 160k 强提醒`
       - `C 宽松档：200k 软提醒 / 280k 强提醒`
       - `自定义阈值（如 100k / 150k）`
       - `关闭 / 开启上下文水位提醒`
     - **图片守卫**：
       - `开启 / 关闭图片守卫`
       - `显式初始化当前项目的图片收件箱`
       - `开启 / 关闭收件箱识别后自动清理（默认开启，子代理读完后由 Hook 自动删除）`
       - `调整主会话读图拦截阈值（默认 0 全轮次强制子代理读图，如改为 150k 等）`
       - `修改收件箱目录（默认 .agents/agy-studio/images）`
     - **跨会话交接包**：
       - `开启 / 关闭新会话自动嗅探交接包（.agents/agy-studio/handoff.md）`
     - **自动提效引擎（CodeGraph & Ponytail）**：
       - `开启 / 关闭子代理自动注入 Hook（agy-studio-auto-accelerate）`
       - `开启 / 关闭子代理契约模型自动注入（contractAutoInject）`
       - `开启 / 关闭 CodeGraph 三态自动初始化（graph ensure）`
       - `开启 / 关闭 Ponytail 自动注入子代理，或切换 compact（精简 ~180 Token） / full（完整上游原文）`
     - **项目契约与 Shell 守卫**：
       - `开启 / 关闭项目契约守卫（agy-studio-contract-guard：通道红线 + 禁止写目录 + 根目录产物卫生）`
       - `开启 / 关闭主会话受保护红线与可选绿道阈值守卫（laneGuardEnabled）`
       - `开启 / 关闭 Shell 避坑与 Git 高危守卫（agy-studio-shell-guard）`
       - `运行 L1/L2/L3 全链路一键体检（--doctor）`
       - `同步全局避坑铁律与 cli-brain 到本机其他 Agent（Claude Code / Codex）`
3. **执行修改**：调用对应命令（会自动同步 `context-guard.config.json` 与 `hooks.json`）：
   - 切换推荐档位：`--set-preset A|B|C`
   - 自定义阈值：`--set-custom <softK> <hardK>`（例如 `--set-custom 100k 160k`）
   - 开关上下文提醒：`--toggle-context on|off`
   - 开关图片守卫：`--toggle-image on|off`
   - 开关自动清理：`--toggle-cleanup on|off`
   - 开关跨会话交接包嗅探：`--toggle-handoff on|off`
   - 开关自动提效 Hook：`--toggle-accelerate on|off`
   - 开关 CodeGraph 自动初始化：`--toggle-codegraph-auto on|off`
   - 开关 Ponytail 自动注入：`--toggle-ponytail-auto on|off`
   - 切换 Ponytail 注入档位：`--set-ponytail-mode compact|full`
   - 开关子代理契约模型自动注入：`--toggle-contract-inject on|off`
   - 开关项目契约与写红线守卫：`--toggle-contract-guard on|off`
   - 开关主会话受保护红线与可选绿道阈值守卫：`--toggle-lane-guard on|off`
   - 开关 Shell 避坑与 Git 高危守卫：`--toggle-shell-guard on|off`
   - 调节主会话读图拦截阈值：`--set-image-threshold <tokens>`（默认 `0` 全轮次拦截，可设为 `150k` 等）
   - L1/L2/L3 一键体检：`--doctor "<workspace>"`
   - 跨 Agent 一键同步：`node "<plugin_root>/scripts/sync-agents.mjs" sync`（或 `status` / `add-pitfall "<条目>"`）
   - 修改收件箱相对/绝对路径：`--set-inbox <dir>`
   - 初始化当前项目 `.agents/agy-studio/` 目录与 `.git/info/exclude`：`--init-inbox "<workspace>"`（或使用 `/agy-studio-init` / `node "<plugin_root>/scripts/init-project.mjs" "<workspace>"` 一步完成目录、默认契约、依赖检测与 L1 巡检）
4. **回显结果**：向用户确认生效的新配置，并附上插件管理页入口 `[AGY-Studio](customization://agy-studio)`。
