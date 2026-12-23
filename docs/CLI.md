# 命令行与高级配置参考

日常使用直接通过斜杠命令（`/noematic-studio`、`/noematic-studio-init`、`/noematic-studio-prefs`、`/noematic-studio-guard`）或在聊天中用自然语言指挥即可。本页仅面向习惯终端操作或需要批处理的进阶用户。

所有命令默认以已安装插件路径 `<plugin_root>`（通常为 `~/.gemini/config/plugins/noematic-studio`）为基准；个人配置均写入 `~/.agents/global/guard-config.json`（增量覆盖，不修改插件本体）。

---

配置与体检统一使用 `scripts/config-cli.mjs`，旧入口 `scripts/context-guard.mjs` 继续完全兼容。

## 1. 安装、同步与体检

```powershell
# 从源码仓安装 / 热更新到本地插件目录（加 --dry-run 可只读预览）
node scripts/install-local.mjs --force

# 初始化或同步 L1 跨端层（默认仅同步本机已检测到的 Agent；可用 --targets 精准指定）
node "<plugin_root>/scripts/sync-agents.mjs" dry-run
node "<plugin_root>/scripts/sync-agents.mjs" sync --targets codex,claude

# 初始化单个项目目录与默认契约（--dry-run 预览引导快照，--global-only 仅初始化本机全局层，--with-graph 同步建 CodeGraph）
node "<plugin_root>/scripts/init-project.mjs" "<项目绝对路径>" --dry-run
node "<plugin_root>/scripts/init-project.mjs" "<项目绝对路径>"

# L1 / L2 / L3 全链路体检（含 Core / Extras 分组视图）
node "<plugin_root>/scripts/config-cli.mjs" --doctor "<项目绝对路径>"
```

---

## 2. 模型顾问、展示币种与自定义 TTL

```powershell
# 查看权威评分、汇率、各供给路由与 TTL 缓存状态
node "<plugin_root>/scripts/model-advisor.mjs" status

# 生成角色分工建议表（当某未锁定角色有 ≥3 个候选与第 1 名分差 ≤1.0 分时，自动附带候选实测算分表）
# --task: light | standard | heavy
# --budget: saver | balanced | quality
# --roles: 自由指定逗号分隔的角色子集（如 manager,executor 或 manager,frontend,auditor），不传则默认 4 角色
# 可选: --currency CNY|USD --frontend --tester --refresh --refresh-quotas --refresh-authority --refresh-fx --json
node "<plugin_root>/scripts/model-advisor.mjs" recommend --task standard --project "<项目目录>"
node "<plugin_root>/scripts/model-advisor.mjs" recommend --task light --roles manager,executor

# 预算倾向、展示币种与汇率（默认 12h 自动探测汇率，显式设定数字后跳过网络探测，传 auto 恢复自动）
node "<plugin_root>/scripts/config-cli.mjs" --set-budget saver --set-currency CNY --set-fx-rate auto

# 自定义三项刷新 TTL（默认: authority=3d / fx=12h / quota=30m，支持 m / h / d 单位）
node "<plugin_root>/scripts/config-cli.mjs" --set-ttl authority=3d --set-ttl fx=12h --set-ttl quota=30m
```

---

## 3. 个人供给路由配置（订阅 / 按量 API / 中转站统一管理）

公共模型库只存客观 7 维能力与官方公开牌价；你个人开通的订阅、按量 API 与中转站统一存在 `~/.agents/global/guard-config.json` 的 `advisor.providers[]` 白名单中（未配置的厂商不会进入推荐池）。推荐使用 `--upsert-provider-file` 传入配置，系统严格只保留 `{ id, name, kind, enabled, quotaHost, allowModels, multiplier, multipliers, pricing, aliases }`，强制剔除任何 `apiKey` / `token` / `baseUrl` / `url` 字段。

```powershell
# 快捷切换官方供给计费模式（兼容命令，底层直接更新 providers[]）
node "<plugin_root>/scripts/config-cli.mjs" --set-channel antigravity=payg --set-channel claude=disabled

# 示例：添加一个支持倍率 + 实价覆盖的公司中转站供给源
@'
{
  "id": "corp",
  "name": "公司网关",
  "kind": "relay",
  "allowModels": ["claude-sonnet-5-5", "gpt-6.2-sol", "deepseek-v4.1-flash"],
  "multipliers": { "anthropic": 0.5, "default": 1.0 },
  "pricing": { "claude-sonnet-5-5": { "input": 6, "output": 30, "currency": "CNY" } },
  "aliases": { "claude-sonnet-5-5": "corp/claude-sonnet-5.5" }
}
'@ | Set-Content -Encoding UTF8 provider-corp.json
node "<plugin_root>/scripts/config-cli.mjs" --upsert-provider-file provider-corp.json

# 查看 / 开关 / 删除供给源（旧 --list-relays / --toggle-relay / --remove-relay 保持兼容）
node "<plugin_root>/scripts/config-cli.mjs" --list-providers
node "<plugin_root>/scripts/config-cli.mjs" --toggle-provider corp off
node "<plugin_root>/scripts/config-cli.mjs" --remove-provider corp
```

---

## 4. 个人偏好本与守卫开关

```powershell
# 个人偏好本管理（~/.agents/global/PREFERENCES.md）
node "<plugin_root>/scripts/preferences.mjs" list
node "<plugin_root>/scripts/preferences.mjs" validate
node "<plugin_root>/scripts/preferences.mjs" add --category "沟通与汇报口径" --text "结论先行，按编号分条说明"

# 上下文水位档位（A 省钱 / B 均衡 / C 宽松 / 自定义）
node "<plugin_root>/scripts/config-cli.mjs" --set-preset B
node "<plugin_root>/scripts/config-cli.mjs" --set-custom 140k 200k

# 独立开关各项守卫（on | off），加 --sync-hooks 可将启停状态同步到本机已安装插件的 hooks.json 实现关闭即零进程开销
node "<plugin_root>/scripts/config-cli.mjs" --toggle-context on --toggle-image on --toggle-cleanup on --toggle-shell-guard on
node "<plugin_root>/scripts/config-cli.mjs" --toggle-image off --sync-hooks

# 查看全部可用参数
node "<plugin_root>/scripts/config-cli.mjs" --help
```

---

## 5. 开发测试与手动打包

```powershell
# 运行全量确定性单元测试（零联网、不碰真实配置目录）
node --test tests/*.test.mjs

# 本地打包纯净插件压缩包与 SHA256SUMS.txt（输出到 dist/）
node scripts/package-plugin.mjs
```
