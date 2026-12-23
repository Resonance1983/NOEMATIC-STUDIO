# 命令行与高级配置参考

日常使用直接通过斜杠命令（`/noematic-studio`、`/noematic-studio-init`、`/noematic-studio-prefs`、`/noematic-studio-guard`）或在聊天中用自然语言指挥即可。本页仅面向习惯终端操作或需要批处理的进阶用户。

所有命令默认以已安装插件路径 `<plugin_root>`（通常为 `~/.gemini/config/plugins/noematic-studio`）为基准；个人配置均写入 `~/.agents/global/guard-config.json`（增量覆盖，不修改插件本体）。

---

## 1. 安装、同步与体检

```powershell
# 从源码仓安装 / 热更新到本地插件目录（加 --dry-run 可只读预览）
node scripts/install-local.mjs --force

# 初始化或同步 L1 跨端层（个人偏好本、本机避坑铁律、Claude Code / Codex 规则）
node "<plugin_root>/scripts/sync-agents.mjs" dry-run
node "<plugin_root>/scripts/sync-agents.mjs" sync

# 初始化单个项目目录与默认契约
node "<plugin_root>/scripts/init-project.mjs" "<项目绝对路径>"

# L1 / L2 / L3 全链路体检
node "<plugin_root>/scripts/context-guard.mjs" --doctor "<项目绝对路径>"
```

---

## 2. 模型顾问与计费模式

```powershell
# 查看权威评分缓存、各渠道计费/额度与中转站摘要
node "<plugin_root>/scripts/model-advisor.mjs" status

# 生成角色分工建议表（当某未锁定角色有 ≥3 个候选与第 1 名分差 ≤1.0 分时，自动附带候选实测算分表）
# --task: light | standard | heavy
# --budget: saver | balanced | quality
# --roles: 自由指定逗号分隔的角色子集（如 manager,executor 或 manager,frontend,auditor），不传则默认 4 角色
# 可选: --frontend --tester --refresh --refresh-quotas --refresh-authority --json
node "<plugin_root>/scripts/model-advisor.mjs" recommend --task standard --project "<项目目录>"
node "<plugin_root>/scripts/model-advisor.mjs" recommend --task light --roles manager,executor

# 分渠道设置计费模式：subscription（订阅）| payg（按量计费）| disabled（未开通过滤）
# 内置 25 模型矩阵中的 5 个国产渠道（kimi / qwen / glm / minimax / hunyuan）默认 disabled，按需开启或走中转站
node "<plugin_root>/scripts/context-guard.mjs" --set-channel antigravity=payg --set-channel claude=disabled --set-channel kimi=payg

# 设置预算倾向：saver（省钱优先）| balanced（均衡默认）| quality（效果优先）
node "<plugin_root>/scripts/context-guard.mjs" --set-budget saver
```

---

## 3. 中转站 / 企业网关配置

推荐使用 `--upsert-relay-file` 传入配置文件（Windows PowerShell 5.1 / macOS / Linux 通用，避免引号转义问题）。系统自动只保留 `{ id, name, enabled, allowModels, multipliers, aliases }`，强制剔除任何 `apiKey` / `token` / `baseUrl` / `url` 字段。

```powershell
# 示例：将官方未开通渠道禁用后，配置多个中转站自动比价
node "<plugin_root>/scripts/context-guard.mjs" --set-channel antigravity=disabled --set-channel codex=disabled --set-channel claude=disabled

@'
{
  "id": "corp",
  "name": "公司网关",
  "allowModels": ["claude-sonnet-5-5", "gpt-6.2-sol", "deepseek-v4.1-flash"],
  "multipliers": { "claude": 0.8, "default": 1.0 },
  "aliases": { "claude-sonnet-5-5": "corp/claude-sonnet-5.5" }
}
'@ | Set-Content -Encoding UTF8 relay-corp.json
node "<plugin_root>/scripts/context-guard.mjs" --upsert-relay-file relay-corp.json

# 查看 / 开关 / 删除中转站
node "<plugin_root>/scripts/context-guard.mjs" --list-relays
node "<plugin_root>/scripts/context-guard.mjs" --toggle-relay corp off
node "<plugin_root>/scripts/context-guard.mjs" --remove-relay corp
```

---

## 4. 个人偏好本与守卫开关

```powershell
# 个人偏好本管理（~/.agents/global/PREFERENCES.md）
node "<plugin_root>/scripts/preferences.mjs" list
node "<plugin_root>/scripts/preferences.mjs" validate
node "<plugin_root>/scripts/preferences.mjs" add --category "沟通与汇报口径" --text "结论先行，按编号分条说明"

# 上下文水位档位（A 省钱 / B 均衡 / C 宽松 / 自定义）
node "<plugin_root>/scripts/context-guard.mjs" --set-preset B
node "<plugin_root>/scripts/context-guard.mjs" --set-custom 140k 200k

# 独立开关各项守卫（on | off）
node "<plugin_root>/scripts/context-guard.mjs" --toggle-context on --toggle-image on --toggle-cleanup on --toggle-shell-guard on

# 查看全部可用参数
node "<plugin_root>/scripts/context-guard.mjs" --help
```

---

## 5. 开发测试与手动打包

```powershell
# 运行全量确定性单元测试（零联网、不碰真实配置目录）
node --test tests/*.test.mjs

# 本地打包纯净插件压缩包与 SHA256SUMS.txt（输出到 dist/）
node scripts/package-plugin.mjs
```
