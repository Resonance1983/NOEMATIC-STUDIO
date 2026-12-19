> 本文为运维参考。日常操作和本机授权优先以[当前说明](../README.md)为准。

# 运维与功能参考

## 新装插件：30 秒完成项目初始化

新安装插件或首次将仓库接入 AGY-Studio 时，推荐直接初始化项目脚手架：

- **方式 A（对话内交互引导，推荐）**：在聊天中输入 **`/agy-studio-init`**，Agent 会自动执行初始化脚本、只读勘察项目技术栈，并一步步引导你按需定制角色通道（`subagent` / `host` / `external_cli` / `mcp_cli`）、禁写目录、受保护红线与 CodeGraph 索引范围。
- **方式 B（命令行一键脚本）**：在插件目录下运行（幂等安全，不覆盖已有契约、不静默改其他 Agent 配置）：
  ```powershell
  # 预览将要创建与检查的内容（零写入）
  node .\scripts\init-project.mjs "C:\path\to\project" --dry-run

  # 创建 .agents/agy-studio/{images,history,contract.json}、写入 .git/info/exclude、检查依赖与 L1 同步状态
  node .\scripts\init-project.mjs "C:\path\to\project"

  # 需要顺带建本地 CodeGraph 索引时（大型仓库/Monorepo 建议加 --graph-dir 聚焦核心源码子目录）
  node .\scripts\init-project.mjs "C:\path\to\project" --with-graph --graph-dir "packages\core"
  ```

---

## 为什么使用 AGY-Studio？（核心优势）

| 痛点 | AGY-Studio 的解法 | 带来的直接收益 |
| :--- | :--- | :--- |
| **直接聊天改代码容易跑偏** | 先只读调研 + L1/L2 预规划 + 开工确认表，批准前绝不改文件 | 架构、范围、版本边界在写第一行代码前完全对齐 |
| **文档约定长对话后容易失效** | **项目机器契约（`contract.json`）+ `PreToolUse` 守卫 + `cli-brain`** | 校验外部 CLI 请求参数、检查受监控工具的写入路径和已识别的高风险 Git 命令 |
| **小改动走重流程太慢太贵** | **三档车道**（绿/黄道由 Manager 决策，红道走预规划和审批） | 原生编辑与受监控的 agy-fast 编辑命中禁写目录时拒绝；主会话修改受保护路径时默认请求确认 |
| **AI 自己写代码自己说通过** | 代码/测试作者与 **Auditor** 严格分离（支持 `subagent` / `host` / `external_cli` / `mcp_cli`） | 杜绝“自卖自夸”，不可用 shell 的子代理误派外部/MCP CLI 审计时会被自动拦截提醒 |
| **长对话与贴图导致 Token 暴涨** | **实时上下文水位守卫**（A/B/C 档默认 150k/220k）+ **全轮次主会话禁读图（默认阈值 `0`）** | 第 1 轮起主会话直读图片即转交宿主内置 `research` 子代理并提示用户收件箱用法，避开缓存击穿 |
| **提效注入与大仓库索引太慢** | **精准 Ponytail 注入 + 大型仓库扫描优化**（`[INJECT-PONYTAIL]` / `[NO-PONYTAIL]` 按需控制） | 默认跳过只读 Auditor，Manager 可按性价比对动态 `define_subagent` 开关注入；CodeGraph 自动跳过常见构建与缓存目录 |
| **新开对话冷启动忘事 + 跨端踩坑复发** | **跨会话交接包（支持 Git Worktree）+ L1 全局避坑层（`~/.agents/global/`）** | 隔天新开纯文本对话秒级满血接管；通用避坑与 `shell-guard` 一键同步 Antigravity、Claude Code、Codex |

---

## L1 / L2 / L3 三层自动化与主动询问全景

插件严格区分 **“无感自动执行”** 与 **“高影响动作主动询问后执行”**，既防止遗忘，又绝不越权静默改配置：

| 层级 | 载体 | 自动执行（零心智负担） | 主动询问后执行（人机确认） |
| :--- | :--- | :--- | :--- |
| **L1 机器与跨 Agent 通用层** | `~/.agents/global/`（`GLOBAL_PITFALLS.md`、`cli-brain`、`shell-guard`、`guard-policy.json`） | `SessionStart` 自动巡检跨端同步健康度（已同步时 0 Token 静默）；`PreToolUse(run_command/Bash)` 双协议硬拦截 CLI 管道死锁、`--permission-mode plan`、非受控参数漏判与无 `--tools ""` 审计；`cli-brain` 用 OS 文件句柄直喂 stdin 并清理临时文件 | 新机器首次启动或检测到脚本/Claude Code/Codex 配置漂移时，**主动询问**是否执行 `sync-agents.mjs sync`；踩到新的通用环境/CLI 坑时，**主动询问**是否沉淀并同步全端 |
| **L2 插件编排与守卫层** | 本插件（`hooks.json`、`rules/AGENTS.md`、`scripts/*`） | `PreInvocation` 仅在主会话监测实时 Token 水位、聊天框直贴图片（纯用户提醒改走 `user_markdown` 零模型 Token）与图片收件箱（增量去重）；`PreToolUse(read_file)` 默认全轮次拦截主会话读图并引导改派宿主内置 `research` 子代理；`PostToolUse(read_file)` 在开启自动清理时于子代理读取完成后自动删除收件箱原图；`PreToolUse(invoke_subagent)` 自动注入契约/CLI + CodeGraph + 按需 Ponytail（支持 `[INJECT-PONYTAIL]`/`[NO-PONYTAIL]`/`[HOST-PREAUDIT-ONLY]`），并拦截外置/`mcp_cli` 审计误派无 Shell 子代理；`PreToolUse(edit_file/write_file/apply_edits/call_mcp_tool)` 检查已注册编辑工具的禁写目录与根目录产物，对受保护红线默认弹窗 `ask`；`graph ensure` 三态建库/同步 | 预规划开工前与项目初始化定制时**必经用户确认**；`git push`（无禁止契约时）与破坏性 Git（`reset --hard`/`clean -f`/`branch -D`）触发 `force_ask` 确认；上下文达标或直接贴图通过 `user_markdown` 内联提醒 `/compact` 或 `/agy-studio-handoff 交接`；全部守卫可在 `/agy-studio-custom` 独立开关 |
| **L3 项目契约与业务沉淀层** | 目标项目 `.agents/agy-studio/`（`contract.json`、`PITFALLS.md`、`handoff.md`） | `SessionStart` 仅在主会话自动嗅探 `handoff.md`（含 Git `HEAD` 漂移）、`contract.json`（注入锁定角色与方案 A 车道摘要）；`cli-brain` 按契约校验 `external_cli` 请求并输出 `last-cli-brain.json`；运行期文件与 `.codegraph/` 自动写入 `.git/info/exclude`（含 Git Worktree/Submodule），零污染 Git | `/agy-studio-init` 初始化时不覆盖已有 `contract.json`；预规划获批或调整团队模型后**仅经用户确认按差异更新 `contract.json`**；阶段结束**经确认写 `handoff.md`**；复审发现项目业务根因时更新 `PITFALLS.md` |

---

## 常用命令速查

| 使用场景 | 直接输入的命令 |
| :--- | :--- |
| **新装插件 / 新项目一键初始化** | `/agy-studio-init`（或命令行运行 `node "<插件目录>/scripts/init-project.mjs" "<项目目录>"`） |
| **启动新任务 / 重构规划** | `/agy-studio 规划新任务：先调研项目并出方案，等我确认后再改代码` |
| **复杂需求先访谈再规划** | 先 `/plan /grill-me <你的想法>` → 结束后 `/agy-studio 根据访谈结论做工程预规划` |
| **阶段收官 / 准备换新对话** | `/agy-studio-handoff 交接：整理交接记录，方便新开对话接着做`（简写：`/agy-studio-handoff 交接`） |
| **新对话秒级续跑上次工程** | `/agy-studio-handoff 恢复：读取上次进度与项目契约，核对现状后接着往下做`（简写：`/agy-studio-handoff 恢复 [路径]`） |
| **守卫开关、省费档位、全链路体检与跨端同步** | `/agy-studio-custom`（A/B/C 或自定义阈值、读图阈值、`--doctor` 一键体检、同步 Claude Code / Codex） |
| **检查本地加速依赖状态** | `/agy-studio 检查外部依赖`（检测 CodeGraph、Ponytail、agy-fast） |

> 用 `/agy-studio-init` 创建收件箱后，把截图放到 **`.agents/agy-studio/images/`**。主会话默认请 `research` 子代理读取并返回文字。默认开启读后自动清理（`PostToolUse(read_file)` 在读取完成后自动删除收件箱原图），可在 `/agy-studio-custom` 切换为保留原图。

---

## 项目内产物目录规范（零仓库污染）

AGY-Studio 在目标项目内的所有自有产物统一收拢于 `.agents/agy-studio/`，绝不向根目录散落杂项文件（并由 `contract-guard` 机械防呆）：

```text
<项目根目录>/
├── .agents/agy-studio/
│   ├── contract.json       # L3 项目机器契约（锁定角色模型、通道红线、禁写目录，入 Git）
│   ├── PITFALLS.md         # L3 项目业务错题本（默认入 Git，随仓库长期沉淀）
│   ├── handoff.md          # 最新跨会话交接包（自动写入 .git/info/exclude）
│   ├── history/            # 旧版交接快照备份（自动写入 .git/info/exclude）
│   ├── images/             # 显式初始化的本地图片收件箱（默认读取后自动清理）
│   └── last-cli-brain.json # 最近一次外部 CLI 调用回执（自动写入 .git/info/exclude）
└── .codegraph/             # CodeGraph 本地代码图谱索引（上游要求在根，自动写入 .git/info/exclude）
```

---

## 插件内部结构一览

```text
agy-studio/
├── plugin.json                  # 插件清单与推荐提示词
├── hooks.json                   # 6 条生命周期 Hook（上下文、图片、交接/契约/L1嗅探、子代理注入、契约写守卫、Shell守卫）
├── context-guard.config.json    # 全部守卫开关与省费阈值配置
├── upstreams.json               # CodeGraph / Ponytail / agy-fast 上游依赖清单与基线版本
├── rules/AGENTS.md              # 常驻工程契约、方案 A 三档通道与同步的 L1 全局避坑铁律
├── agents/                      # 4 个内置子代理（architect / executor / tester / 只读 auditor；research 为宿主内置）
├── skills/
│   ├── agy-studio/              # 主工程协作工作流、规范参考与模板（含 contract.json / handoff.md 模板）
│   ├── agy-studio-init/         # 新装与新项目一键初始化交互技能（/agy-studio-init）
│   ├── agy-studio-handoff/      # 保存或恢复进度
│   └── agy-studio-custom/        # 守卫配置、阈值调节、--doctor 体检与跨端同步交互技能
└── scripts/
    ├── init-project.mjs         # 新装/新项目一键初始化脚本（目录、.git/info/exclude、默认契约、依赖与同步巡检）
    ├── contract.mjs             # L3 项目机器契约解析、路径发现与校验（支持 subagent / host / external_cli / mcp_cli）
    ├── cli-brain.mjs            # L1 统一外部 CLI 包装器（claude / codex，防管道死锁与只读卡死；mcp_cli 模式走直连命令/MCP）
    ├── codegraph-index.mjs      # 本地 SQLite 索引探测
    ├── contract-guard.mjs       # L2 PreToolUse 写守卫（禁写目录、受保护红线、根目录卫生、call_mcp_tool 解包）
    ├── shell-guard.mjs          # L1/L2 双协议 PreToolUse Shell 守卫（Antigravity + Claude Code 通用）
    ├── auto-accelerate.mjs      # L2 PreToolUse 子代理契约模型 + 按需 Ponytail + CodeGraph 自动注入
    ├── context-guard.mjs        # L2 上下文水位、全轮次图片守卫、全局开关与 --doctor 一键体检
    ├── handoff.mjs              # L2/L3 交接包管理 + SessionStart 三合一嗅探（兼容 Git Worktree/Submodule）
    ├── sync-agents.mjs          # L1 跨 Agent 同步器（~/.agents/global/ → Antigravity / Claude Code / Codex）
    ├── upstreams.mjs            # CodeGraph / Ponytail / agy-fast 本地依赖管理（自动跳过常见构建与缓存目录）
    ├── team.mjs                 # 组队和本地结算
    ├── demo.mjs                 # 离线模拟
    ├── workflow.mjs             # 独立审计裁决计算与 L3 项目错题本写入
    └── lock.mjs                 # 并发文件锁工具
```

---

## 内置加速引擎与外部依赖

插件通过 `upstreams.json` 自动管理本地提效依赖，首次检查按需下载缓存（24 小时复用，断网可降级沿用缓存）：

| 依赖 | 作用 | 生效方式 |
| :--- | :--- | :--- |
| **[CodeGraph](https://github.com/colbymchenry/codegraph)** | 本地语义代码图谱（调用链 / 影响面查询） | `graph ensure` 三态自动判断（已自动跳过常见构建产物与缓存目录，支持指定核心源码子目录聚焦建库），`.codegraph/` 自动忽略不污染 Git |
| **[Ponytail](https://github.com/DietrichGebert/ponytail)** | 最小改动与工程编码方法论 | `agy-studio-auto-accelerate` 默认对 `executor`/`architect`/`tester` 自动注入精简铁律（跳过只读 `auditor` 及非编码子代理）；Manager 可用 `[INJECT-PONYTAIL]` / `[NO-PONYTAIL]` 自主权衡 |
| **[agy-fast](https://github.com/INK-Q/agy-fast)**（可选） | 批量搜索 / 多文件原子编辑 / 并发验证 | 独立安装的原生插件，主会话与子代理优先调用 MCP，未挂载 MCP 的 Swarm Worker 自动走可移植 `agy-fast-mcp --cli` 兜底 |

---

## 规则出处与模板参考

- 完整工作流规范：[附件 1 原文](adaptive-multi-agent-engineering.txt) · [十三章条款对应表](../skills/agy-studio/references/attachment-coverage.md)
- 可复用模板：[项目契约](../skills/agy-studio/templates/contract.json) · [预规划与阶段记录](../skills/agy-studio/templates/project.md) · [跨会话交接包](../skills/agy-studio/templates/handoff.md) · [已批准验收项样例](../skills/agy-studio/templates/approved-stage.json) · [最终报告](../skills/agy-studio/templates/final-report.md) · [审计证据协议](../skills/agy-studio/references/review.md)

---

## 安装、初始化、体检与常用诊断命令

- **环境要求**：Node.js 22+（含 npm）与 Git；首次下载外部依赖需访问 npm 与 GitHub。
- **安装路径**：将 `agy-studio` 文件夹（根目录含 `plugin.json`）放入全局 `~/.gemini/config/plugins/agy-studio` 或项目 `.agents/plugins/agy-studio`，在 **Customizations → Installed** 确认已启用后新建聊天即可。
- **从 0.6.3 升级**：关闭 Antigravity 或停用插件并断开 CodeGraph MCP，然后替换插件文件（Windows 上常驻 MCP 可能占用旧目录）。0.6.4 起 `SessionStart` 与 `PreInvocation` 对子代理彻底静音、纯告知提示改走 `user_markdown` 零模型 Token 渲染，且 `autoCleanupInbox` 默认开启并由 `PostToolUse(read_file)` 在读取后自动删除收件箱原图。重启客户端并新建聊天；如使用本机全局 `cli-brain` / `contract.mjs`，请在确认后运行 `sync-agents.mjs sync`。保留自定义配置时，检查 `autoCleanupInbox` 是否符合预期。
- **守卫范围**：写入路径检查覆盖 `edit_file`、`write_file` 和受监控的 agy-fast `apply_edits`。通用 Shell、其他 MCP 与外部 CLI 的文件权限由宿主沙箱或操作系统控制。已有契约无效时，可在编辑器修复后运行 `contract.mjs validate`。
- **初始化、体检与诊断命令**（在插件目录下运行）：
  ```powershell
  # 1. 新项目一键初始化（支持 --dry-run / --with-graph / --graph-dir "<子目录>"）
  node .\scripts\init-project.mjs "C:\path\to\project"

  # 2. 一键体检 L1 全局跨端 + L2 插件守卫 + L3 当前项目契约/交接/图谱
  node .\scripts\context-guard.mjs --doctor "C:\path\to\project"

  # 3. 跨 Agent 一键同步全局避坑铁律、cli-brain 与 Claude Code PreToolUse Hook
  node .\scripts\sync-agents.mjs sync
  node .\scripts\sync-agents.mjs add-pitfall "新增一条通用环境避坑铁律"

  # 4. 外部 CLI 探活与项目契约校验
  cli-brain probe --cli claude --project "C:\path\to\project" --json
  node .\scripts\contract.mjs validate "C:\path\to\project"

  # 5. 上游加速引擎与交接包状态
  node .\scripts\upstreams.mjs prepare --check-only --project "C:\path\to\project"
  node .\scripts\upstreams.mjs graph probe "C:\path\to\project"
  # 获批后再更新依赖和索引
  node .\scripts\upstreams.mjs prepare --project "C:\path\to\project"
  node .\scripts\upstreams.mjs graph ensure "C:\path\to\project"
  node .\scripts\handoff.mjs status "C:\path\to\project"
  ```

[Antigravity 插件文档](https://antigravity.google/docs/plugins/) · [原生子代理](https://antigravity.google/docs/subagents/) · [原生 Swarm](https://antigravity.google/docs/swarm/) · [CodeGraph CLI](https://github.com/colbymchenry/codegraph#cli-reference)
