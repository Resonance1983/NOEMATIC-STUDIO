## Noematic Studio v1.0.0

面向 **Google Antigravity** 的轻量多智能体工程协作插件首个正式版本。零第三方依赖、无常驻后台进程、代码与本机个人数据彻底分离。

### 核心功能一览
- **智能模型与成本顾问**：结合权威模型能力评分、任务复杂度、订阅余量、按量计费单价与多中转站倍率，自动生成 Manager / Architect / Executor / Auditor 分工建议表；支持展示名自动映射与健康订阅优先、低水位自动切备用中转站。
- **跨模型独立验收**：强制 Auditor 与 Executor 使用不同模型，杜绝作者自审；Manager 侧内置 2 轮返工止损与 P2 滞后记账机制。
- **跨项目个人偏好本**：本机纯 Markdown 维护（`~/.agents/global/PREFERENCES.md`，3–5 分类 × 每类上限 5 条），对话内轻询问沉淀，跨项目与跨 Agent（Antigravity / Codex / Claude Code）通用。
- **日常零打扰、工程有护栏**：无契约对话零干扰；接入契约项目自动守卫禁写目录、核心敏感文件、高危 Git 与终端管道陷阱，并附带上下文水位提醒、图片收件箱自动清理与跨会话秒级交接。
- **安全与隐私边界**：中转站配置强制剥离任何 API Key / Token / 内网 URL 字段；本机数据全部隔离在 `~/.agents/global/`，永不写入项目仓库或插件本体。

### 安装方式
1. 下载下方 `noematic-studio-v1.0.0.zip`，将压缩包内的 `noematic-studio/` 文件夹解压到 `~/.gemini/config/plugins/`（Windows 为 `C:\Users\<你的用户名>\.gemini\config\plugins\noematic-studio`）；
2. 在 Antigravity 的 **Customizations → Installed** 中启用 **Noematic Studio**；
3. 新建对话输入 `/noematic-studio-init` 完成首次初始化即可使用。

> 附件包含 `SHA256SUMS.txt` 可供校验包体完整性；本项目基于 **MIT License** 开源。
