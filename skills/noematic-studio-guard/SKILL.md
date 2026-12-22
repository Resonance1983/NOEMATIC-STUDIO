---
name: noematic-studio-guard
description: 配置和开关 Noematic Studio 的守卫策略、上下文水位档位、图片收件箱、模型顾问 TTL（权威评分 7 天 / 额度 30 分钟）、L1/L2/L3 全链路体检、跨 Agent 同步与本地安装更新。
---

# Noematic Studio 守卫与维护设置

所有个人配置覆盖均写入本机 `~/.agents/global/guard-config.json`，**永不脏化插件源码目录**。

## 常用操作

1. **查看当前状态与全链路体检**：
   - `node "<plugin_root>/scripts/context-guard.mjs" --status`
   - `node "<plugin_root>/scripts/context-guard.mjs" --doctor "<项目绝对路径>"`
   - `node "<plugin_root>/scripts/model-advisor.mjs" status`（只读查看权威评分与额度缓存年龄/是否过期）

2. **调节守卫开关与阈值**：
   - 上下文水位档位：`--set-preset A|B|C` 或 `--set-custom <softK> <hardK>`，开关 `--toggle-context on|off`
   - 图片收件箱守卫：`--toggle-image on|off`、`--toggle-cleanup on|off`、`--set-image-threshold <tokens>`、`--set-inbox <dir>`
   - 交接包与自动提效：`--toggle-handoff on|off`、`--toggle-accelerate on|off`、`--toggle-codegraph-auto on|off`、`--toggle-ponytail-auto on|off`、`--set-ponytail-mode compact|full`
   - 契约与 Shell 守卫：`--toggle-contract-guard on|off`、`--toggle-lane-guard on|off`、`--toggle-shell-guard on|off`

3. **模型顾问计费模式、多中转站、预算倾向与缓存刷新**：
   - 分渠道设置计费模式：`node "<plugin_root>/scripts/context-guard.mjs" --set-channel <antigravity|codex|claude|deepseek>=<subscription|payg|disabled>`
   - 设置预算倾向：`node "<plugin_root>/scripts/context-guard.mjs" --set-budget <saver|balanced|quality>`
   - **配置 1 个或多个中转站（公司网关 / 第三方 API 中转）**：当用户直接发来中转站价目表或模型列表时，由 Agent 提取非敏感结构 `{ id, name, allowModels?, multipliers?, aliases? }`（**严禁写入任何 API Key、Token 或内网 URL**；不给价目表时默认全模型 `1.0×` 保底），调用：
     - 新增/更新：`node "<plugin_root>/scripts/context-guard.mjs" --upsert-relay-file "<tmp.json>"`（Windows PowerShell 5.1 优先用文件传参避免引号剥离；bash/zsh 也可直接用 `--upsert-relay '<json>'`）
     - 查看/开关/删除：`--list-relays`、`--toggle-relay <id> on|off`、`--remove-relay <id>`
   - 手动刷新顾问缓存：`node "<plugin_root>/scripts/model-advisor.mjs" recommend --task standard --refresh`（可加 `--budget saver|balanced|quality` 临时覆盖，或单独 `--refresh-quotas` / `--refresh-authority`）

4. **跨 Agent 同步（Claude Code / Codex / Gemini CLI）**：
   - 预览：`node "<plugin_root>/scripts/sync-agents.mjs" dry-run`
   - 同步：`node "<plugin_root>/scripts/sync-agents.mjs" sync`（按当前 OS 同步全局避坑与个人偏好区块，绝不回写插件本体目录）
   - 追加通用环境避坑：`node "<plugin_root>/scripts/sync-agents.mjs" add-pitfall "<条目>"`

5. **从源码仓库安装/更新到本地插件目录**：
   - 预览：`node "<源码仓库>/scripts/install-local.mjs" --dry-run`
   - 安装/覆盖（自动备份旧版）：`node "<源码仓库>/scripts/install-local.mjs" --force`
