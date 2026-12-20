---
schema: noematic-studio-handoff/v1
project: NOEMATIC-STUDIO
repository: https://github.com/Resonance1983/NOEMATIC-STUDIO
branch: main
stage: S2 双端实机联调
status: pending_integration
next_action: S2 原生 AGY 2.42 Stop Hook 扁平格式修复与两轮实测已通过（s2-native-chat hub.view 已记录 1 条归因第 1 轮的隐性反馈：修改意图/希望改进，测试目录已恢复正式托管 hooks.json）。下一步由用户通过 Open-Studio-S2-Native-Results.cmd 核验桌面展示并决定继续 S2 剩余实机联调或收口 S2；勿自动进入 S3，勿擅自发起额外模型调用。
---

# NOEMATIC-STUDIO 交接

用户已认可 v3 工程规划及 UX 方向，授权 S0 独审和分阶段推送到 S2。S0 本机探针、独审及缺陷修订见 [S0](outputs/S0-v3-close.md)。S1A、S1B、S2 及近期联调成果依次见 [接续](outputs/S1A.md)、[知识](outputs/S1B.md)、[协作](outputs/S2.md)、[项目接入](outputs/S2-Hub.md) 与 [连续对话反馈](outputs/S2-Turns.md)。先查看 git status、log 和远端，再读 [本地核心](studio/README.md) 与 [预规划](outputs/NOEMATIC-STUDIO-v3-Preplanning.md)。不要把合成验证当成实机验收。S0 的外部调用授权不自动延续到新调用。

以下内容保留为旧版本历史。旧阶段和待办已被上述进展取代。

## v3 设计历史（下方为旧记录）

本节优先于下文旧路线及恢复步骤。用户已审阅旧设计并指出审计感过重。Studio 是跨 Harness 的个人知识和工程方法中枢，当前 Harness 担任 Manager。显式提及 Studio 交接，公开参考与个人反馈分列。用户已认可 L1/L2，授权继续 S0 及指定模型 UX 修订。v2 技术与安全基线保留，桌面主动调度方向已取消。

先读 [产品定义](outputs/NOEMATIC-STUDIO-v3.0-Draft.md)、[L1 架构](outputs/NOEMATIC-STUDIO-v3-Architecture.md)、[L2 预规划](outputs/NOEMATIC-STUDIO-v3-Preplanning.md)。分期及职责边界已认可。H01–H12 为待测方案。S0 桌面实机仍待完成，独审必须等用户审阅设计后另行授权。未正式验收前不启动 S1。

### S0 v3 交互设计已交付，等待用户反馈

优先审阅 [v3 交互 HTML](outputs/NOEMATIC-STUDIO-S0-v3-UX.html)。旧原型只留作对照。经 cli-brain 确认 gemini-4-neon-high，探活 11938 tokens，首次设计 300 秒超时，用量未知，重试成功 69974 tokens，工具步骤 0，实际账单未知。见 outputs/S0-v3-agy-*.json。原稿保存在本轮工作目录 work 中。交付版仅修正评分撤销时个人标签的回退。静态检查和 LinkeDOM 模拟交互通过，涵盖交接步骤、角色、评分撤销、用量筛选与数据模式。内置浏览器禁止 file 协议，真实视觉、键盘、窄屏和桌面实机仍待验收。没有调用独立审计，不自动复用授权。

## 1. 工程坐标与授权边界

- 正式名称 NOEMATIC-STUDIO。用户已确认私有个人 GitHub 仓库 `Resonance1983/NOEMATIC-STUDIO`，授权本轮首次提交及 push。原工程工作区保留不动，新仓库用隔离的白名单副本。恢复先 `git status --short --branch`、`git log -1 --oneline`、`git remote -v`；若发现实际分支/HEAD/工作区漂移，核对后继续。
- 权威文件 [工程规范](outputs/Studio-Core-Engineering-Spec.md)、[预规划](outputs/Studio-Core-Engineering-Preplanning-Report.md)、[本轮验收报告](outputs/S0-阶段验收报告.md)。原 v1 规范未找到，v2 从用户决策和恢复的 v1 预规划重建，R01–R24 追踪已保留。新方向已确认并启动 S0，未批准 S1。
- 只在隔离工作副本实施，严格保持授权边界。用户对真实历史、外部付费模型、云存储及原版插件/全局配置的授权适用本次指定目的和范围，不能自动延用。全部高危 Git 操作依 AGENTS.md。GitHub 目前为私有源码仓库；禁止将真实对话、凭据、历史库及账号数据提交或云存储。发布许可未审清，等待 S5 和用户确认。

## 2. 已拍板的产品原则

- 目标为独立桌面 AI 工程管理产品，覆盖 Google、OpenAI、Anthropic、DeepSeek 的 CLI/Harness；S1/S2 优先 Antigravity/Gemini + ChatGPT/Codex，S4 再扩展 Claude/DeepSeek。以成熟 ccusage 为用量统计底座，其他路径补工程任务、用时、授权、状态、父子委托等；成本区分订阅、额度、API 等效估值、实际账单，支持用户修正、未知、时间和来源证据。跨 Harness 父子 Run 以可靠调用标识或人工确认关联，时间重合不足以确认。禁止重复计量。
- 桌面 Tauri 2 + Node/SQLite 方案，复用 M1–M3 代码，必要重构/淘汰获用户许可。借鉴 DeepSeek SuperAgent 的事件、授权、执行、事务恢复和待人处理思想，避免重写及无界 Agent。默认本地，成熟组件按固定版本、许可和实际能力接入。
- 三种隐私模式：**本地离线**（本地脚本提取关键词及统计）；**受控解析**（默认，用户指定一个 API，结构化脱敏字段入库）；**个人知识库**（多个批准入口、允许本地加密脱敏摘要，S6 可选用户自有云的客户端加密备份/恢复）。首次默认模式不意味着授权。历史冷启动可获明确授权，先选范围/目的/字段/期限并预览、可停止撤回及删除。原始对话、秘密和凭据不得上传为存储；脱敏内容的模型发送须目的地/数据范围授权。S0–S5 不依赖云，S6 单独确认。
- 前端审美、UX、用于沟通的 HTML 和第三方独立审计统一 Gemini Neon High (`gemini-4-neon-high`)，经 cli-brain 实际模型探活、锁定指定模型；每次真实调用须获授权，禁止静默替换。设计和审计独立会话，固定上下文优先无工具直出。用户偏好可离线打开的交互 HTML。用户具有最终批准权。

## 3. 已完成成果与准确暂停点

| 阶段 | 状态 |
|---|---|
| M0–M3 旧路线 | Windows 离线范围经用户验收；M3 账本及授权工作流可复用。历史一次性本机脱敏对账授权已结束 |
| M3.1–3.1.3 | Hook 已实际触发，最终 `WRONG_PATH`/qualified=0，真实自动计量未通过。暂停旧路线 |
| 新路线 S0 | 原 M3 基线复核 68 测试（66 通过、2 跳过）；ccusage 两源合成计量范围/重复/缺失根验证通过；Tauri 构建、可移动 Node/SQLite 核心通过；Gemini 探活和设计成功，HTML 静态/合成 DOM 检查通过 |
| S0 待验收 | Windows 真实用户桌面的窗口、托盘、IPC 与正常退出；HTML 真实浏览器/用户审美反馈；独立审计。沙箱运行 GUI 初始化阻塞，不能宣称实机通过。用户要求先审阅设计，暂不调用审计模型 |
| S1+ | 未启动 |

Gemini 两次已授权调用：官方 AGY CLI 1.6.1，模型 `gemini-4-neon-high`，工具步骤 0；探活 11,948 total tokens、设计 31,720，实际账单未知。独立审计调用未获授权。AGY 官方 OAuth 在原实验目录（非仓库）由用户手动授权，wincredman 在 sandbox 失败后 CLI 文件回退；切勿读取、迁移、推送或将整个实验目录归档到 Git。需要后续调用时先获明确许可并核对官方认证状态。

设计 [HTML](outputs/Studio-Core-S0-UX-Prototype.html) 为 Gemini 原稿、虚构样本，保存以便用户审阅。Codex 首轮发现默认外发开关已开启、导入混用结构化/摘要、待审批任务展示已消费、归因证据与时间/费用口径、可绕过的审计展示等问题，详细见验收报告第 4 节。待用户反馈和批准设计修订/独审后收口，不能直接进入实现。

## 4. 关键文件与可复现实验

- `work/s0-baseline/m3`：完整 77 文件已验收 M3 源码，原 ZIP SHA-256 `B7576BF67777972ABC983004C02D699611E23F6A10BE059FBFE386B6A30E0D26`。`node tests/run.mjs`（在目录内，Node 24+，Windows PowerShell）为离线回归入口。
- `work/s0-desktop`：Cargo.toml/lock、Rust 与技术 HTML、托盘、IPC、固定 Node/SQLite 探针、离线 HTML 检查。`node work/s0-desktop/check-design.mjs` 测试设计静态条件和合成 DOM 状态。`--core-only` 三次测得 190/156/152 ms。Tauri 2.13.1 / Rust 1.100.1 / Node 24.24.0。当前 probe 是技术小样；真正 GUI 验收须交互桌面。当前 Cargo 工具链/源码缓存保存在原工作区的本地 `work/s0-toolchains`，实验 relay 仅用于 sandbox Schannel 问题，上游验证 TLS/校验和，正常环境优先官方 Cargo。
- `work/s0-ccusage/probe.mjs`：合成 AGY SQLite、Codex 累计事件及 scope。ccusage 20.1.3 原生运行时应从官方包获取、校验。输出不可统一盲加字段（AGY total 含额外推理，Codex normalized input 排除 cached）。真实两源统计待 S1 用户授权。跨 Harness 委托追踪待 S2。
- `work/s0-agy/cli-brain.mjs`：S0 专用委托脚本、设计 prompt，已有 probe/exec receipt 防重复授权调用。当前仓库没有 AGY 二进制或登录态，禁止为了复现擅自重新调用模型。
- 原本机归档：父级工作区 `outputs/` 保存 M1–M3.1.3 发布 ZIP、历史报告、完整测试日志，以及 `S0-Desktop-Technical-Probe` 可运行便携样例（无需安装）。原工作区路径见本轮会话项目；新仓库内 `outputs/archive-index.md` 记录档案哈希。仓库保留可复用源码及经筛查的证据，未迁移旧历史对账细节、真实日志、安装二进制或凭据。旧包未删除。

## 5. 新会话第一步

1. 读取本文件和 `AGENTS.md`，检查仓库 HEAD、工作区状态、远程及工程规范，汇报当前准确暂停点。
2. 优先向用户展示原 UX HTML，吸收用户反馈。必要使用原本机便携样例 `01-verify-desktop.cmd`（仅本机合成测试）验证窗口、托盘、IPC、退出；若失败保留日志，现有技术小样不可视为产品安装包。
3. 根据反馈安排指定 Gemini Neon High 的设计修订/独立审计，外部调用逐次授权。考虑 CLI 探活和可靠路由凭据，不复用旧授权，不能提交真实历史。完成 S0 报告，等待用户正式验收。
4. 用户确认 S0 后开始 S1：双平台本地看板、受控历史导入、本地数据保护、估值修正；S2 为规划执行、委托追踪、模型解析，S3 自适应，S4 两平台扩展，S5 发布许可及审计，S6 可选个人知识库云端加密备份。

后续每次阶段结束更新本交接、测试证据与已确认的设计原则，保留真实/合成边界和未验证项，用户确认后推进。
