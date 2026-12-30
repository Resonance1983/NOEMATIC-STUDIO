## Noematic Studio v2.0.0

### English

- **▶ Pre-Work Confirmation Gate.** Confirm the Manager’s plan before edits or write-capable delegation. Read-only work can start immediately. Choosing Hold keeps writes locked, and a new marked card requires a fresh confirmation.
- **Simpler project contracts.** Version 2 removes the Three-Lane workflow and legacy compatibility shims. Migrate v1 contracts to schema v2. Model advice now uses a single provider list for subscriptions, pay-as-you-go APIs, and gateways.
- **Audit fixes across P0, P1, and P2.** The advisor preserves concurrent cache updates and can plan with local data when live feeds fail. The write guard checks confirmation before protected-path rules and applies the strictest decision across a batch. Shell checks use the command’s working directory, including for Git push and `cli-brain exec`.
- **Six-file standalone global sync.** Optional sync installs `core.mjs`, `i18n.mjs`, `contract.mjs`, `verify-queue.mjs`, `cli-brain.mjs`, and `shell-guard.mjs` under `~/.agents/global/`.
- **Full bilingual support.** CLI help, hook notices, and upstream diagnostics are available in English and Simplified Chinese. The system locale sets the default, and `--set-language` lets you choose.

Install or upgrade from the v2.0.0 release archive, then enable Noematic Studio under **Customizations → Installed** in Antigravity. See the [setup guide](README.md).

### 简体中文

- **▶ 动工确认。** 修改文件或派发可写任务前，先确认主控给出的计划。只读工作可以直接开始。选择暂缓会继续锁定写入，打开新的标记确认卡时需要重新确认。
- **简化项目契约。** v2 移除三车道工作流及旧版兼容层。v1 契约需迁移到 v2 格式。模型顾问使用同一份配置管理订阅、按量付费 API 和网关。
- **修复 P0、P1、P2 审计问题。** 模型顾问会保留并发写入的缓存数据，在线数据源不可用时也能用本地数据完成规划。写入守卫先检查动工确认，再对整批修改应用最严格的保护决定。Shell 守卫按命令实际工作目录检查 Git 推送和 `cli-brain exec`。
- **六文件独立全局同步。** 可选的全局同步会将 `core.mjs`、`i18n.mjs`、`contract.mjs`、`verify-queue.mjs`、`cli-brain.mjs` 和 `shell-guard.mjs` 安装到 `~/.agents/global/`。
- **完整中英双语支持。** 命令帮助、守卫提示和上游依赖报错均支持简体中文和英文。默认跟随系统语言，也可用 `--set-language` 切换。

从 v2.0.0 发布包安装或升级，然后在 Antigravity 的 **Customizations → Installed** 中启用 Noematic Studio。详见[中文安装指南](docs/README.zh-CN.md)。
