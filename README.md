# Noematic Studio (`v1.0.0`)

**轻量、零依赖、可开箱分享的 Antigravity 多智能体工程协作插件。**

把「权威模型与额度感知分工规划」「跨项目个人偏好记录本」「项目机器契约守卫」「独立只读验收」与「跨会话秒级交接」统一收拢为一个纯净的 Node.js 22+ 插件——**零桌面壳、零常驻后台进程、零 SQLite 数据库、零历史对话爬虫**。

> 历史归档：早期独立桌面端原型（`v4.13`）已完整封存于 Git 标签 `archive/desktop-v4.13` 与分支 `archive/desktop-v4`。

---

## 核心能力

| 能力 | 实现方式 | 价值 |
| :--- | :--- | :--- |
| **智能分工规划（Model Advisor）** | **7 天 TTL 权威评分基线 + 30 分钟 TTL 本机额度探针 + 任务复杂度 × 性价比分层**，仅在预规划/阶段切换/显式调用时单次运行 | 自动为 Manager / Architect / Executor / Auditor 推荐高性价比模型并标出低余量预警；强制 Auditor 与 Executor 异模型独立审计；断网或无探针时无缝降级不阻塞 |
| **个人偏好记录本（`PREFERENCES.md`）** | 存于各自本机 `~/.agents/global/PREFERENCES.md` 的纯 Markdown：**3–5 分类 × 每类上限 5 条**（≤ 25 条） | 对话内轻询问沉淀，满 5 条强制合并/替换抗膨胀；主会话 `SessionStart` 精炼注入；人类随时打开文件直接改，跨 Antigravity / Codex / Claude Code 通用 |
| **项目契约与无打扰守卫** | 项目 `.agents/noematic-studio/contract.json`（**100% 向下兼容既有 `.agents/agy-studio/` 项目**）+ `PreToolUse` Hook | 无契约的日常聊天零打扰；有契约项目机械守卫禁写目录、受保护路径、高危 Git 与外置 CLI 管道避坑 |
| **跨会话秒级交接与独立验收** | `handoff.md`（自动写 `.git/info/exclude`）+ 独立只读 `noematic-studio-auditor` / `cli-brain audit` | 新对话 1 次读取满血续接并检测 Git `HEAD` 漂移；杜绝作者自审 |
| **纯净可分享（代码与个人数据彻底解耦）** | 插件目录永远只含纯净代码与空白模板，绝不回写个人数据；按操作系统自动裁剪平台避坑 | 朋友 `git clone` 即可开箱安装，零个人隐私泄露风险 |

---

## 快速安装（自用 & 分享给朋友）

环境要求：**Node.js 22+** 与 **Git**（核心功能零 npm 依赖）。

```powershell
# 1. 克隆仓库（或解压朋友分享的源码包）
git clone https://github.com/Resonance1983/NOEMATIC-STUDIO.git
cd NOEMATIC-STUDIO

# 2. 预览将安装的纯净插件文件（零写入）
node scripts/install-local.mjs --dry-run

# 3. 一键安装到 Antigravity 全局插件目录（已有旧版会自动备份）
node scripts/install-local.mjs --force
```

> 在 Antigravity 的 **Customizations → Installed** 确认启用 **Noematic Studio** 后新建聊天即可使用。如同时装有旧版 `agy-studio`，建议停用旧版避免重复 Hook。

---

## 常用斜杠命令

| 场景 | 命令 |
| :--- | :--- |
| **首次初始化项目 + 个人偏好/L1 配置** | `/noematic-studio-init` |
| **启动任务预规划（自动附权威+额度分工表）** | `/noematic-studio 规划新任务：先调研并给出分工方案，等我确认后再动工` |
| **查看 / 整理跨项目个人偏好本** | `/noematic-studio-prefs` |
| **阶段收官保存交接 / 新对话秒级恢复** | `/noematic-studio 交接` · `/noematic-studio 恢复 [目录]` |
| **守卫开关、TTL 调节、全链路体检与跨端同步** | `/noematic-studio-guard` |

---

## 常用 CLI 诊断命令

```powershell
# 查看权威评分与本机额度缓存状态（只读零阻塞）
node scripts/model-advisor.mjs status

# 生成 4 角色工程分工建议表（支持 --task light|standard|heavy、--budget saver|balanced|quality、--refresh）
node scripts/model-advisor.mjs recommend --task standard --project "<项目目录>"

# 按量计费 / 混合渠道与预算偏好配置（仅写本机 ~/.agents/global/guard-config.json）
node scripts/context-guard.mjs --set-channel antigravity=payg --set-channel claude=disabled --set-budget saver

# 管理本机个人偏好记录本（~/.agents/global/PREFERENCES.md）
node scripts/preferences.mjs list
node scripts/preferences.mjs validate

# 跨端同步 L1 避坑与个人偏好到 Claude Code / Codex（先 dry-run 预览）
node scripts/sync-agents.mjs dry-run
node scripts/sync-agents.mjs sync

# L1 / L2 / L3 全链路体检
node scripts/context-guard.mjs --doctor "<项目目录>"

# 运行全量自动化单元测试
node --test tests/*.test.mjs
```

---

## 目录规范（代码与数据彻底解耦）

- **插件源码目录（纯净可分享）**：`plugin.json`、`hooks.json`、`rules/AGENTS.md`、`defaults/`、`presets/`、`agents/`、`skills/`、`scripts/`
- **本机个人 L1 层（仅留各自电脑）**：`~/.agents/global/`（`PREFERENCES.md`、`advisor-cache.json`、`guard-config.json`、`GLOBAL_PITFALLS.md`、`guard-policy.json`、`cli-brain` 运行时）
- **项目 L3 层**：`<项目>/.agents/noematic-studio/`（自动兼容旧项目 `.agents/agy-studio/`）
