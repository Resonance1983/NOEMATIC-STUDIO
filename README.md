# NOEMATIC-STUDIO

跨 Harness 个人工程知识与协作中枢。当前会话是 Manager，Studio 提供工程方法、显式交接、用量和选择依据。

接入后可用【/NOEMATIC-STUIO】或【/NOEMATIC-STUDIO】显式调用。详见 [各宿主命令](studio/S2-guide.md#显式调用-studio)。

**当前为 S2 实机联调检查点**。查看 [原生会话和真实委派](outputs/S2-native.md) 和 [本机接入指南](studio/S2-guide.md)。Windows 使用 Node 24 运行 `node studio/demo.mjs` 可离线体验。原生 Codex 终端通过会话级 MCP 读取交接和笔记，Codex 发往 AGY 的单次文本委派已通过本人批准和真实执行验收。

- [本地核心与复现](studio/README.md) · [交接](HANDOFF.md) · [进度与限制](outputs/S2.md)
- [产品定义](outputs/NOEMATIC-STUDIO-v3.0-Draft.md) · [架构](outputs/NOEMATIC-STUDIO-v3-Architecture.md) · [预规划](outputs/NOEMATIC-STUDIO-v3-Preplanning.md)
- [离线交互原型](outputs/NOEMATIC-STUDIO-S0-v3-UX.html) · [独审原文](outputs/S0-v3-independent.md) · [修复记录](outputs/S0-v3-close.md)

## 源码与复现

`work/s0-baseline/m3` 为已验收 M3 ZIP 的 77 文件源码副本，按原结构保留，禁止将其历史能力视为新桌面产品验收。以 Node 24+ 运行 `node tests/run.mjs`（进入该目录后），不须真实会话、模型、联网或插件安装。

`work/s0-desktop` 为 Tauri 2 + Node 24 + SQLite 的技术验证源码，Cargo.lock、窗口、托盘、受限 IPC 与独立 core-only 探针。`work/s0-ccusage/probe.mjs` 使用合成样本验证 ccusage 20.1.3。`work/s0-agy` 保存 S0 专用固定模型调用器及非敏感设计提示词。真实调用需要新授权，早期授权不可复用。

初次克隆后没有 Rust 缓存、Node 可执行文件、官方 CLI、ccusage 二进制或任何登录信息。复现时从官方来源重新取得固定版本，或利用原工作区的本地隔离成果。桌面便携小样的两个 CMD 脚本与固定核心脚本已保存，但须与本机已构建可执行文件及 Node 运行时同目录。详见交接文件。

## 私有开发与许可

当前私有工程保存和迁移用途。原基线权利、第三方许可及服务协议尚待核实。公开或商业发布前须完成工程规范规定的许可、SBOM、认证、审计和数据保护工作，由用户确认发行范围。未经授权不得读取真实历史、外发解析、调用模型、执行付费任务或改动原插件及全局配置。
