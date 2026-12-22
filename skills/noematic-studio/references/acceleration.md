# 使用 agy-fast 合并操作

agy-fast 可由 Antigravity 加载为独立插件，也可由用户手动添加 MCP。开始任务时以会话发现的工具签名为准。原生插件的 eager 模式通常显示 `mcp_agy-fast_fast_<tool>`，lazy 模式在 `agy-fast_fast` 下查找工具。手动 MCP 可能有别名，按实际服务名称发现工具并核对签名。eager schema 要求 `toolSummary` 时填写一句具体操作说明。

| 当前任务 | 工具 |
| --- | --- |
| 同时搜索多个文本、路径或符号 | `batch_search` |
| 查看多份大文件结构或只读已知片段 | `quick_outline` / `read_slices` |
| 已批准的多文件、多处修改都属于当前 Executor，且不需要工具级逐块回滚 | `apply_edits` |
| 并行执行互不影响的构建、静态检查或测试 | `run_checks` |

CodeGraph 继续负责语义调用链和影响面，单文件读取优先用原生工具。只读预规划限用搜索、提纲和片段读取。执行期的写入和测试遵守批准范围、文件所有权、项目根目录及工具权限。检查命令存在依赖或共享可变状态时顺序执行。

## 子代理与 Swarm 统一加速路径

- **插件内置子代理（`noematic-studio-*`）**：默认继承用户插件与规则（`inheritUser: true`），直接优先调用已挂载的 `mcp_agy-fast_fast_*`（传 `toolSummary` 与 `cwd`），已知小文件（<=800 行）并行使用 `read_file`。
- **动态 `define_subagent` 角色**：定义时必须设置 `EnableMCPTools: true`，确保继承 `agy-fast_fast` 与 `noematic-studio_codegraph`。
- **Swarm Worker 或未挂载 MCP 的子上下文**：Antigravity 不会向 Swarm Worker 挂载 MCP/规则，Manager 派单时必须附带 CLI 速查并要求批量操作走 CLI：`agy-fast-mcp --cli <search|outline|slice|edit|check>`（或 `node "$env:USERPROFILE/.gemini/config/plugins/agy-fast/dist/mcp-server.mjs" --cli <search|outline|slice|edit|check>`，macOS/Linux 用 `~/.gemini/config/plugins/agy-fast/dist/mcp-server.mjs`）（只读角色限于 `search|outline|slice`）。
- **Auditor 边界**：保持只读权限与 `commandExecutionPolicy: 'off'`，仅调用只读 MCP（`batch_search` / `quick_outline` / `read_slices` / `codegraph_explore`）与 `read_file`，独立裁决参考实际文件与版本对应的验证证据。

## 项目守卫、上下文与跨会话交接

本插件自带 `hooks.json` + `defaults/guard-config.default.json`（个人覆盖写入 `~/.agents/global/guard-config.json`，所有守卫均可通过 `/noematic-studio-guard` 独立开关；新装/新项目可运行 `/noematic-studio-init` 或 `node "<插件路径>/scripts/init-project.mjs" "<项目目录>"` 一步初始化，运行 `node "<插件路径>/scripts/context-guard.mjs" --doctor "<项目目录>"` 可一键体检 L1/L2/L3 全链路）：
- **实时水位监测（`PreInvocation` · `context-guard.mjs`）**：仅在主会话触发（子代理自动静音）。读取 `transcript.jsonl` 最新 `PLANNER_RESPONSE` 的 `input_tokens + cache_read_tokens`，按档位（A `120k/160k`、B 默认 `150k/220k`、C `200k/280k` 或自定义）去重并以 `user_markdown` 内联提醒 `/compact`（零模型 Token）；强阈值或残留历史粘贴图片时，联动建议 `/noematic-studio 交接` 后新开纯文本对话。
- **项目内图片收件箱（`PreInvocation` + `PreToolUse/PostToolUse(read_file)` · `context-guard.mjs`）**：通过 `/noematic-studio-init` 或 `--init-inbox` 显式创建。`PreInvocation` 按文件签名增量去重提示主会话新增待读截图；`PreToolUse` 默认全轮次拦截主会话直接读图，交由轻量 `research` Subagent 返回纯文本；默认开启 `autoCleanupInbox`，由 `PostToolUse(read_file)` 在读取成功后自动删除收件箱原图（可通过 `/noematic-studio-guard` 调整读图阈值或关闭自动清理）。
- **跨会话交接 + 契约/L1 嗅探（`SessionStart` · `handoff.mjs`）**：仅在主会话触发（子代理 0 开销静默跳过）。新会话零盲扫自动嗅探 `.agents/noematic-studio/handoff.md`（向下兼容 `.agents/agy-studio/`，含 Git `HEAD` 漂移核验）、`contract.json`（摘要注入锁定模型/通道红线）、`~/.agents/global/PREFERENCES.md` 精炼摘要、Advisor 只读缓存状态以及 L1 跨端同步健康度。
- **子代理与契约自动注入（`PreToolUse(invoke_subagent)` · `auto-accelerate.mjs`）**：派发 `noematic-studio-*`（兼容 `agy-studio-*`）及动态 `define_subagent` 工程角色时自动注入契约锁定模型、`cli-brain` 或 `mcp_cli` 命令与 CodeGraph 提示（`Ponytail` 按 `ponytailTargetTypes` 默认仅对 executor/architect/tester 注入，排除只读 auditor，支持 `compact` ~180 Token 与 `full` 完整原文两种模式）；支持 Manager 控制标记（`[INJECT-PONYTAIL]`、`[NO-PONYTAIL]`、`[HOST-PREAUDIT-ONLY]`）；若契约锁定 `external_cli` 或 `mcp_cli` 审计且未附 `[HOST-PREAUDIT-ONLY]`，自动拦截误派给禁用 Shell 的 `noematic-studio-auditor`。
- **契约通道与写保护守卫（`PreToolUse(edit_file/write_file/apply_edits/call_mcp_tool)` · `contract-guard.mjs`）**：全角色强制拦截 `forbiddenWriteRoots` 与根目录散落产物；仅对主会话（自动放行 Executor 子代理）执行通道门禁（方案 A 默认 `protectedPaths` 为 `ask` 弹窗确认且优先级高于 `ignorePaths`，`onExceedGreenMaxFiles` 默认 `allow` 由 Manager 自主判断 `greenMaxFiles` 仅作参考，两者均可在契约中收紧为 `ask` / `force_ask` / `deny`）。
- **Shell 避坑与 Git 守卫（`PreToolUse(run_command / Bash)` · `shell-guard.mjs` + `cli-brain.mjs`）**：Antigravity 与 Claude Code 双协议通用，拦截 PowerShell 管道喂 `claude`/`codex`、无头 `--permission-mode plan`、未授权 `git push` 与破坏性 Git 重置。
