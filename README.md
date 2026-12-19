# NOEMATIC-STUDIO

独立于具体 Harness 的桌面 AI 工程管理系统。针对 Gemini / Antigravity 和 ChatGPT / Codex 优先实现本地用量、任务、授权及跨 Harness 委托管理，后续覆盖 Claude 和 DeepSeek。

当前状态为 S0 技术验证及设计审阅，基于 AGY-Studio 0.7.0-preview.2 演进的工程和已验收 M3 源码。用户已确认新产品名称 NOEMATIC-STUDIO，早期产物中的 Studio Core / AGY-Studio 名称保留为历史版本和验证依据。

- [跨会话交接](HANDOFF.md) — 新会话的工作入口。
- [工程规范 v2](outputs/Studio-Core-Engineering-Spec.md) — 目标架构、产品原则、许可、隐私及验收保障。
- [工程预规划 v2](outputs/Studio-Core-Engineering-Preplanning-Report.md) — 阶段路线。
- [S0 UX 原稿](outputs/Studio-Core-S0-UX-Prototype.html) — Gemini Neon High 生成的可交互合成演示。
- [S0 验证报告](outputs/S0-阶段验收报告.md) — 已运行的测试和未验收事项。
- [归档索引](outputs/archive-index.md) — 冻结历史成果及本地保存范围。

## 源码与复现

`work/s0-baseline/m3` 为已验收 M3 ZIP 的 77 文件源码副本，按原结构保留，禁止将其历史能力视为新桌面产品验收。以 Node 24+ 运行 `node tests/run.mjs`（进入该目录后），不须真实会话、模型、联网或插件安装。

`work/s0-desktop` 为 Tauri 2 + Node 24 + SQLite 的技术验证源码，Cargo.lock、窗口、托盘、受限 IPC 与独立 core-only 探针。`work/s0-ccusage/probe.mjs` 使用合成样本验证 ccusage 20.1.3。`work/s0-agy` 保存 S0 专用固定模型调用器及非敏感设计提示词。真实调用需要新授权，早期授权不可复用。

初次克隆后没有 Rust 缓存、Node 可执行文件、官方 CLI、ccusage 二进制或任何登录信息。复现时从官方来源重新取得固定版本，或利用原工作区的本地隔离成果。桌面便携小样的两个 CMD 脚本与固定核心脚本已保存，但须与本机已构建可执行文件及 Node 运行时同目录。详见交接文件。

## 私有开发与许可

当前私有工程保存和迁移用途。原基线权利、第三方许可及服务协议尚待核实。公开或商业发布前须完成工程规范规定的许可、SBOM、认证、审计和数据保护工作，由用户确认发行范围。未经授权不得读取真实历史、外发解析、调用模型、执行付费任务或改动原插件及全局配置。
