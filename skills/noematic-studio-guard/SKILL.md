---
name: noematic-studio-guard
description: 配置和开关 Noematic Studio 的守卫策略、上下文水位档位、图片收件箱、模型顾问供给与 TTL（默认权威评分 3 天 / 汇率 12 小时 / 额度 30 分钟，均可自定义）、L1/L2/L3 全链路体检、跨 Agent 同步与本地安装更新。
---

# Noematic Studio 守卫与维护设置

所有个人配置覆盖均写入本机 `~/.agents/global/guard-config.json`，**永不脏化插件源码目录**。

配置与体检统一使用 `scripts/config-cli.mjs`，旧入口 `scripts/context-guard.mjs` 继续完全兼容。

## 常用操作

1. **查看当前状态与全链路体检**：
   - `node "<plugin_root>/scripts/config-cli.mjs" --status`
   - `node "<plugin_root>/scripts/config-cli.mjs" --doctor "<项目绝对路径>"`
   - `node "<plugin_root>/scripts/model-advisor.mjs" status`（只读查看权威评分与额度缓存年龄/是否过期）

2. **调节守卫开关与阈值**：
   - 上下文水位档位：`--set-preset A|B|C` 或 `--set-custom <softK> <hardK>`，开关 `--toggle-context on|off`
   - 图片收件箱守卫：`--toggle-image on|off`、`--toggle-cleanup on|off`、`--set-image-threshold <tokens>`、`--set-inbox <dir>`
   - 交接包与自动提效：`--toggle-handoff on|off`、`--toggle-accelerate on|off`、`--toggle-codegraph-auto on|off`、`--toggle-ponytail-auto on|off`、`--set-ponytail-mode compact|full`
   - 契约与 Shell 守卫：`--toggle-contract-guard on|off`、`--toggle-lane-guard on|off`、`--toggle-shell-guard on|off`
   - 同步已安装插件 `hooks.json` 开关（关掉守卫即彻底零进程启动，不修改源码仓）：`--sync-hooks`

3. **模型顾问个人供给（`providers[]`）、汇率/币种、预算倾向与自定义 TTL**：
   - 统一供给源管理（官方订阅 / 按量 API / 中转站）：当用户发来价目表或模型列表时，提取非敏感结构 `{ id, name, kind, allowModels?, multiplier?, multipliers?, pricing?, aliases? }`（**严禁写入任何 API Key、Token 或内网 URL**；支持倍率或直接填单价 `pricing` 覆盖），调用：
     - 新增/更新：`node "<plugin_root>/scripts/config-cli.mjs" --upsert-provider-file "<tmp.json>"`（PowerShell 5.1 优先用文件传参；bash/zsh 也可 `--upsert-provider '<json>'`）
     - 查看/开关/删除：`--list-providers`、`--toggle-provider <id> on|off`、`--remove-provider <id>`（旧 `--set-channel` / `--upsert-relay(-file)` 等命令保留兼容）
   - 预算、展示币种与汇率：`--set-budget <saver|balanced|quality>`、`--set-currency <CNY|USD>`、`--set-fx-rate <数字|auto>`（显式锁定汇率后跳过自动探测，`auto` 恢复按 TTL 刷新）
   - 自定义刷新周期（TTL）：`--set-ttl authority=3d`、`--set-ttl fx=12h`、`--set-ttl quota=30m`（支持 `m`/`h`/`d` 单位）
   - 手动刷新顾问缓存：`node "<plugin_root>/scripts/model-advisor.mjs" recommend --task standard --refresh`（支持单独 `--refresh-authority` / `--refresh-quotas` / `--refresh-fx`）

4. **跨 Agent 同步（Claude Code / Codex / Gemini CLI）**：
   - 预览：`node "<plugin_root>/scripts/sync-agents.mjs" dry-run`
   - 同步：`node "<plugin_root>/scripts/sync-agents.mjs" sync`（按当前 OS 同步全局避坑与个人偏好区块，绝不回写插件本体目录）
   - 追加通用环境避坑：`node "<plugin_root>/scripts/sync-agents.mjs" add-pitfall "<条目>"`

5. **从源码仓库安装/更新到本地插件目录**：
   - 预览：`node "<源码仓库>/scripts/install-local.mjs" --dry-run`
   - 安装/覆盖（自动备份旧版）：`node "<源码仓库>/scripts/install-local.mjs" --force`
