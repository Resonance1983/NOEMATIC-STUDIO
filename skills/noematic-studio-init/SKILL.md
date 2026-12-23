---
name: noematic-studio-init
description: 新手一键引导认识 Noematic Studio 并交互式配置（订阅/中转站 API、CodeGraph 外挂、个人偏好与跨端同步），或老用户接入新项目时自动复用已有全局配置并秒级初始化项目层。
---

# Noematic Studio 智能引导与一键初始化

默认插件脚本目录：`<plugin_root>/scripts/`（核心脚本：`init-project.mjs`、`config-cli.mjs`、`upstreams.mjs`、`sync-agents.mjs`）。

## 第一步：1 次只读快照并自动分流（必做）

先对当前项目运行 1 次只读预览，零副作用拿到完整现状：
```text
node "<plugin_root>/scripts/init-project.mjs" "<项目绝对路径>" --dry-run
```
根据返回 JSON 中的 `onboarding.globalConfigured`（以及用户是否显式说「重新引导 / 介绍插件」）自动选择分支：

---

## 分支 A：首次使用（`globalConfigured === false` 或用户要求重新引导）→ 完整新手引导模式

1. **大白话讲清插件能做什么（精简两段，不堆术语）**：
   - **核心能力（Core · 零外部依赖、默认开启）**：
     - **智能挑模型与分工规划**：结合权威评分、官方订阅余量（支持 Codex 及已装 `agy` CLI 时的 Antigravity Gemini/Claude 双池）、按量 API 或公司中转站价目表，自动推荐合适模型并拒绝作者自审；
     - **跨项目个人偏好本**：本机 `~/.agents/global/PREFERENCES.md`（3–5 分类 × 每类上限 5 条），记住你的沟通/代码/审美习惯；
     - **项目契约守卫与跨会话交接**：日常聊天零打扰，接入项目后守卫敏感路径与高危 Git，长对话一句 `/noematic-studio 交接` 换窗口秒级续接。
   - **可选增强外挂（Extras · 按需启停、不强制依赖）**：
     - **CodeGraph 本地代码图谱**（适合中大型代码仓快速定位调用关系，默认关闭按需开启）；
     - **图片收件箱守卫**（截图丢入 `.agents/noematic-studio/images/` 自动派轻量小代理看图不撑爆主会话）；
     - **跨 Agent 规则同步**（把偏好与避坑同步给本机已装的 Codex / Claude Code 等）。
   - 用 2–3 行顺带列出快照中检测到的本机现状（当前供给、已检测外部 Agent、当前项目状态）。

2. **分步交互引导（优先使用 `ask_question`，允许用户一键用默认跳过）**：
   - **问题 1 · 模型供给与中转站 API**：询问用户平时使用哪些渠道（Antigravity 订阅默认含 Gemini + Claude 双池 / Codex 订阅 / 独立 Claude Code / DeepSeek 按量 / **公司或个人中转站 API**），以及展示币种（默认人民币 `CNY`）和预算倾向（省钱 / 均衡 / 画质）。若用户有中转站，提示可直接发来价目表（倍率或单价）或模型列表，由你写入 `config-cli.mjs --upsert-provider-file`（**严禁写入任何 API Key、Token 或内网 URL**；不给价目表则默认 `1.0×` 保底）。
   - **问题 2 · 可选增强外挂**：询问是否需要：
     - 为当前项目启用/建立 **CodeGraph 本地代码图谱**（说明仅建议中大型代码仓开启，首次会下载索引工具）；
     - 将个人偏好与避坑同步到本机已检测到的外部 Agent（仅列出 `detectedExternalAgents` 中为 `true` 的项，按需传 `sync-agents.mjs sync --targets <选中列表>`）；
     - 保留或关闭图片收件箱守卫（关闭时可顺手 `--sync-hooks` 彻底停用 Hook）。
   - **问题 3 · 落盘范围**：选择「初始化本机个人层 + 当前项目（默认）」或「仅初始化本机个人层（传 `--global-only`）」。

3. **一键落地 + 体检 + 4 行速查卡**：
   - 按用户选择依次调用 `init-project.mjs`（选了 CodeGraph 则加 `--with-graph`）、`config-cli.mjs`、必要时 `sync-agents.mjs sync --targets ...`；
   - 运行 `node "<plugin_root>/scripts/config-cli.mjs" --doctor "<项目绝对路径>"` 确认健康；
   - 末尾附一张 4 行日常速查表（`/noematic-studio` 开工规划、`/noematic-studio 交接/恢复`、`/noematic-studio-prefs` 偏好本、`/noematic-studio-guard` 随时调参）。

---

## 分支 B：老用户接入新项目（`globalConfigured === true` 且未要求重新引导）→ 极速静默复用模式

1. **绝不重复科普、绝不重复问全局配置**：用 1 行简洁回显已自动复用的本机全局层摘要（来自 `onboarding.advisorSummary` 与 `l1Sync.preferencesCount`，例如已启用供给源、中转站数量、币种与偏好条数）。
2. **仅轻量询问 1 个项目专属可选项**（若用户已直接说“直接初始化”则跳过提问直接落地）：
   - 是否为**这个新项目**建立 CodeGraph 代码图谱索引，或配置项目专属禁写目录（默认均跳过）。
3. **秒级落盘与体检收尾**：
   - 运行 `node "<plugin_root>/scripts/init-project.mjs" "<项目绝对路径>"`（幂等创建 `.agents/noematic-studio/`、`.git/info/exclude` 与默认 `contract.json`，绝不覆盖已有契约与全局配置）；
   - 运行 `node "<plugin_root>/scripts/config-cli.mjs" --doctor "<项目绝对路径>"` 汇报结果，并提示一句：随时可用 `/noematic-studio-init 重新引导` 重走完整向导，或用 `/noematic-studio-guard` 调整全局配置。
