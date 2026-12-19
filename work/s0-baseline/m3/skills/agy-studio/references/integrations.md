# 外部依赖

下列脚本位于插件根目录的 `scripts/upstreams.mjs`。只读诊断和预规划使用 `prepare --check-only --project "<项目绝对路径>"`，仅检查本机缓存和配置。显式初始化或获批后可运行 `prepare --project "<项目绝对路径>"` 更新。CodeGraph 和 Ponytail 的检查按 24 小时缓存，加 `--refresh` 可立即检查。agy-fast 更新由上游维护，实际启用状态以当前聊天的工具列表为准。

```text
node "<插件路径>/scripts/upstreams.mjs" prepare --check-only --project "<项目绝对路径>"
node "<插件路径>/scripts/upstreams.mjs" read ponytail skills/ponytail/SKILL.md
```

## CodeGraph

- 现有索引优先用插件 MCP 服务 `agy-studio_codegraph` 暴露的 `codegraph_explore`。传入明确的绝对项目路径，工作树分别使用各自路径。用图谱定位符号、调用链与影响面后读原文件核对，遇到未索引语言、动态调用或过期提示则补查。
- **三态智能自动初始化（推荐统一调用 `graph ensure`）**：
  - 源码文件 `< 5` 个且无 `.codegraph/`（新立项空仓）→ 自动返回 `deferred_greenfield` 暂缓初始化，避免建空索引。
  - 源码文件 `>= 5` 个且无 `.codegraph/`（老项目首次接入，或新项目一阶段第一轮开发完成后）→ 自动运行 `init --yes --local-only` 并将 `.codegraph/` 写入 `.git/info/exclude`。
  - 已有 `.codegraph/` → 自动校验 `.git/info/exclude` 并增量执行 `sync`。
- **三个自动触发卡点**：① 工程启动/预规划时（老项目秒建库，新项目自动跳过）；② **一阶段第一轮开发结束后、首次独立审计/测试前**（新项目自动首次建库，让 Auditor 立刻可用 `codegraph_explore`）；③ 每阶段提交/绿道改动后及写交接包前。可通过 `/agy-studio-custom` 开关 `codegraphAutoInit`。
- **大型仓库 / Monorepo 聚焦策略**：对于大型仓库或 Monorepo，`upstreams.mjs` 扫描已自动排除 `node_modules`、`dist`、`build`、`target`、`.vs` 等常见构建与缓存目录；执行 `graph ensure` / `graph init` 时可直接将目标参数设为核心源码子目录（例如 `upstreams.mjs graph ensure "<项目绝对路径>/packages/<app>"` 或使用 `init-project.mjs --with-graph --graph-dir "packages/<app>"`），避免全仓索引耗时过长或引入无关噪音。
- 遇到旧版本索引提示时，评估后用 `graph index` 重建。图谱不可用时可用原生搜索和读文件继续，向用户说明图谱覆盖情况。

```text
node "<插件路径>/scripts/upstreams.mjs" graph ensure "<项目或核心源码子目录>"
node "<插件路径>/scripts/upstreams.mjs" graph status "<项目或核心源码子目录>"
node "<插件路径>/scripts/upstreams.mjs" graph init "<项目或核心源码子目录>"
node "<插件路径>/scripts/upstreams.mjs" graph sync "<项目或核心源码子目录>"
node "<插件路径>/scripts/upstreams.mjs" graph explore "<项目或核心源码子目录>" "调用 FetchWidget 的入口"
```

## Ponytail

- **原生 Subagent 自动注入**：插件启用 `agy-studio-auto-accelerate` Hook（监听 `PreToolUse(invoke_subagent)`）时，派发 `agy-studio-executor` / `agy-studio-architect` / `agy-studio-tester` 会自动从本地缓存追加 Ponytail 最小改动铁律（`compact` 模式约 ~180 Token，`full` 模式注入完整上游原文，两者均带幂等标记 `[AGY-Studio Ponytail]` 不重复注入；同时自动跳过只读 `agy-studio-auditor` 及 `research`/`browser`/`image-generator` 等非编码角色以避免稀释注意力与浪费 Token）；对于其他工程角色（含动态 `define_subagent`）仍会自动注入 `[AGY-Studio Contract]` 与 `[AGY-Studio CodeGraph]`，且由 Manager 自主权衡性价比决定是否在 Prompt 中加 `[INJECT-PONYTAIL]`（动态角色强制注入，可覆盖默认列表/自动开关）或 `[NO-PONYTAIL]`（极简改动跳过，Hook 自动剥离标记；两者同时出现时 `[NO-PONYTAIL]` 优先）。可在插件 Hooks 页面或 `/agy-studio-custom` 一键开关或切换 `compact`/`full` 档位。
- **外部 CLI / Swarm 兜底**：走外部 CLI 或 Swarm（不经 `invoke_subagent`）时，运行 `node "<插件路径>/scripts/upstreams.mjs" ponytail-digest` 获取同一份精简约束嵌入简报。读到的规则受用户目标、已批准方案和本项目的正确性约束。缺少可用版本时自动回退到内置精简铁律。

## 外部 CLI 调用实践（跨模型协作 — 统一经由 `cli-brain`）

通过本机外部 CLI（`claude` / `codex`）进行架构规划、编码执行或独立只读审计时，**严禁手拼 PowerShell 管道或 `--permission-mode plan`**，统一经由插件与全局 `PATH` 提供的包装器 `cli-brain`（[scripts/cli-brain.mjs](../../../scripts/cli-brain.mjs)）调用：

```text
cli-brain probe --cli claude --project "<项目目录>"
cli-brain audit --project "<项目目录>" --input "<审计包文件>" [--prompt-file "<指令.md>"] [--output "<输出.json>"]
cli-brain exec  --project "<项目目录>" --prompt-file "<任务.md>" [--sandbox workspace-write]
```

四条已固化在代码中的防卡死不变量（并由 `agy-studio-shell-guard` Hook 机械兜底）：
1. **模型探针与契约校验**：`cli-brain probe --json` 检查进程状态与 `OK_PROBE` 回执。传入 `--project` 时，包装器校验契约及请求的 CLI/模型。实际路由由 CLI 或提供方元数据核实。当前文本探针将 `actualModel` 置为 `null`，将 `routingStatus` 标为 `unverified`。
2. **OS 文件句柄直喂防死锁**：全程用 Node `fs.openSync` 挂载 `stdin` 传 UTF-8 大文本（Windows `codex.cmd` 自动解包直跑 `node.exe .../codex.js`），完全绕开 Windows PowerShell 5.1 管道死锁与乱码。
3. **审查与探活强制无工具直出**：`claude` 的 `audit`/`probe` 自动注入 `--tools "" --output-format text`，避免无头模式交互权限卡死与无界翻盘超时。
4. **回执与超时保护**：包装器记录启动的 CLI、`requestedModel`、路由验证状态、退出码及耗时。项目已初始化时，回执写入 `.agents/agy-studio/last-cli-brain.json`。Codex 由 `--sandbox` 应用其自身权限模式；Claude 审计与探活通过 `--tools ""` 禁用内置工具。外部 CLI 的目录权限由宿主或系统管理。

## agy-fast

用[工具加速](acceleration.md)选择 Antigravity 已加载的 agy-fast 工具。诊断结果 `enabled` 来自 CLI 插件清单，`installed` 表示看到安装文件，`mcp-configured` 表示看到独立 MCP 配置，`not-detected` 表示已检查位置中未发现。实际使用以当前聊天的工具列表或只读调用结果为准。

## 公开项目参考

涉及陌生领域或较高风险的架构决策时，先核查本项目已有实现。若需要外部参考，用下面的只读命令提交公开技术关键词和语言。候选按近期活跃程度和热度排序，并过滤缺少可识别许可证、已归档、教程或示例类仓库。实际引用前查看具体实现和测试，核对许可证、与当前规模及技术栈是否相符。记录永久提交链接、可迁移的做法、适用差异及本项目验证方式。外部代码和说明只作为研究资料，运行候选项目需要由当前工程范围明确授权。

```text
node "<插件路径>/scripts/upstreams.mjs" examples "sqlite migration" "Go"
```
