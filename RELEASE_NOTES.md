## Noematic Studio v1.3.0

面向 **Google Antigravity** 的轻量多智能体工程协作插件结构精简与体验升级版。本次理清 **Core 核心主干 / Optional Extras 可选增强** 分层，拆解巨型脚本、加速日常 Hook、合规接入官方 `agy` CLI 实时额度探测，并上线**双路径智能引导初始化**与**派活异常自主决策必报机制**。

### v1.3.0 主要更新
- **统一配置中心拆分 & Hook 零浪费提速**：
  - 将原先近千行的 `context-guard.mjs` 拆分为独立配置与体检中心 **`scripts/config-cli.mjs`**（旧入口 100% 透明兼容）与精简至 485 行的 **`scripts/context-guard.mjs`**；
  - `context-guard.mjs` 实现**顶层零重业务模块导入快路径**，普通文本文件 `read_file` 直接放行不加载配置模块；新增 `config-cli.mjs --sync-hooks`，按需关闭守卫后可同步停用对应 Hook 组（同时保护 `SessionStart` 与 `PreInvocation` 共享能力）。
- **官方 `agy` CLI 合规额度探测 & 供给归属修正**：
  - `quotas.mjs` 严格仅通过官方文档化命令 **`agy usage --json`** 读取 Antigravity 内置 **Gemini** 与 **Claude/3P** 双配额池（自动识别默认路径、跳过 `disabled` 桶、准确识别 `0%` 触发低余量避让，未装 `agy` CLI 时静默降级不刷告警，绝不碰未公开内部端口）；
  - 默认供给拆分为 `antigravity`（Gemini）与 `antigravity-claude`（Antigravity 内 Claude），独立 `claude`（Claude Code）改为默认关闭；
  - 模型顾问输出顶部新增 `> 数据状态：` 紧凑摘要行，直观展示权威分/汇率/额度来源与新鲜度，内置静态基线超 90 天自动发出陈旧提醒。
- **Core / Optional Extras 分层 & 智能双路径 `/noematic-studio-init`**：
  - `codegraphAutoInit` 默认改为 `false`（按需开启，避免新用户被静默装包打断）；`sync-agents.mjs` 新增 `--targets` 精准同步并修复 Gemini CLI 误检；`install-local.mjs` 覆盖备份迁出 `plugins/` 至 `~/.agents/global/backups/`（最多保留 3 份，不再产生重复加载的 `.bak-*` 插件）；
  - 升级 **`/noematic-studio-init`** 为智能双路径向导：**首次使用**大白话介绍插件并分步引导配置订阅/中转站 API、CodeGraph 外挂与跨端同步；**老用户接入新项目**自动复用已有全局配置，不重复提问、秒级初始化项目层（亦支持 `--global-only`）。
- **派活异常兜底机制 & `cli-brain` PATH 修复**：
  - 项目契约新增 `manager.delegationFallback`（`allowManagerDecision` / `mustNotifyUser` / `preserveAuditIndependence`）并在 `SessionStart` 提醒主控：外派角色因超时、沙箱异常或额度耗尽未执行完时，Manager 可自主判断决策变动但**必须明确告知用户**且严守独立审计底线；
  - `cli-brain.mjs` 启动外部 CLI 子进程自动将当前 `node` 目录注入 `PATH` 并在超时时记录结构化 `incomplete` 回执。

### 安装 / 升级方式
1. 下载下方 `noematic-studio-v1.3.0.zip`，将压缩包内的 `noematic-studio/` 文件夹解压覆盖到 `~/.gemini/config/plugins/`（Windows 为 `C:\Users\<你的用户名>\.gemini\config\plugins\noematic-studio`）；
2. 在 Antigravity 的 **Customizations → Installed** 确认已启用 **Noematic Studio**（若未刷新，重启一次客户端即可）；
3. 新装用户直接发 `/noematic-studio-init` 按引导完成配置；老用户已有 `~/.agents/global/` 配置与项目契约 100% 自动兼容。

> 附件包含 `SHA256SUMS.txt` 可供校验包体完整性；本项目基于 **MIT License** 开源。
