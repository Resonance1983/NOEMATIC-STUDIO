# 审核、裁决与错题本

## 审核

审计覆盖预规划、关键技术方案、重要阶段交付、实际变更、测试、集成和最终成果。Auditor 直接查看文件、相关调用方和版本对应的验证证据。对于阻断项给出文件和行号或失败的验证命令、触发条件、影响和修复方向。代码或集成版本变化后复评受影响项。最终交付用[最终报告](../templates/final-report.md)复核原始目标、交付物、质量、验证、版本记录及遗留风险。

Manager 委派时必须附项目绝对路径、已批准验收项、基线、受审版本、贡献者、完整变更文件清单和可直接读取的差异或证据。Git 项目提供 `git status --short` 和基线对应的 `git diff --stat`，覆盖已暂存、未暂存、未跟踪文件和阶段提交。其他版本管理提供对应证据。无版本管理时给出当前文件清单及能取得的前后版本对照，证据缺口如实记录。

- **独立检索。** 已有索引时，Auditor 在自己的会话用 `noematic-studio_codegraph` 的 `codegraph_explore` 查询当前项目路径，再用 `read_file` 核对调用点。已加载 agy-fast 时，也可用它的 `batch_search`、`quick_outline`、`read_slices`。审计期间用现有索引，创建索引由 Manager 按批准范围另行安排。通用 MCP 入口如由宿主注入，Auditor 只调用这些只读工具。
- **懒加载 Schema。** Manager 将工作区范围写明，并注明仅允许 Auditor 读取宿主明确指定的已选只读 MCP 工具 Schema JSON。这个读取用于调用参数校验。若用户另有明确限制或宿主拒绝访问，按证据交接路径继续。
- **裸目录或索引覆盖不足。** Manager 在派发前准备文件清单、搜索范围和匹配结果（含路径及行号）、基线差异或相关版本快照。Auditor 用 `read_file` 直接复核证据和源码；材料不足时向 Manager 索取补充证据。仍无法核实的项目记为 `pending`，强制项待验证会阻止放行。经 Manager 提供的检索应在回报中注明。

Executor 先跑本模块验证（含随改动补齐的模块级单元测试），Tester 或 Manager 再跑与影响面相称的集成验证，设定合理范围和时限。自动化测试应显式区分 **Tier-1 无外部依赖确定性测试**（可随时反复运行）与 **Tier-2 依赖本机外部工具或正式目录的实机集成测试**（按标签隔离，执行前冻结基线快照并在 `finally` 强制回滚断言零残留）。相关调用方和回归路径用 CodeGraph 或源文件核查。Auditor 必须独立于业务代码与测试代码作者（防止按偏差实现编写的测试掩盖缺陷），复用受审版本一致的证据，对不足证据提出补验要求。审查可覆盖已有能力复用、架构和接口、正常及异常状态、输入与类型边界、测试覆盖，以及**事务写回与回滚的归属边界**（共享目录回滚清理必须严格限定为本事务追踪文件及直接 sidecar，严禁无条件删除并发新增的无关文件）。维度按工程约束选择。

Manager 从原审批记录取出获批阶段的验收项，按[验收清单样例](../templates/approved-stage.json)保存为 JSON。然后运行 `node "<插件路径>/scripts/workflow.mjs" verdict "<审计.json>" "<已批准验收项.json>"` 计算裁决。按真实参与者填 `auditor` 和所有 `authors`，身份及证据的真实性由 Manager 核对。审批与审计记录沿用项目文档或聊天工件目录。

```json
{
  "stage": "billing-export",
  "revision": "本次受审核的 commit 或可定位的工件版本",
  "auditor": "auditor-api",
  "authors": ["executor-api"],
  "round": 1,
  "checks": [
    {"id": "AC-1", "required": true, "status": "pass", "evidence": "测试命令和对应输出"}
  ],
  "findings": []
}
```

验收项状态为 `pass`、`fail` 或 `pending`。发现包含 `severity`（`blocker`、`major`、`warning`）、`summary`、`evidence`、`action`。获批清单中的强制项漏报或未通过、有证据的 blocker 或 major 均判 `FAIL`。可在预规划批准百分制评分维度和门槛，将门槛填为清单中的 `minimumScore`，由 Auditor 在审计报告中填 `score` 并附评分依据。缺分或低于获批门槛时判 `FAIL`。仅有非阻断问题时为 `PASS WITH WARNINGS`。输出的 `warningChecks` 列出未通过或漏报的非强制项，`warningFindings` 列出告警摘要。

**对抗性审查返工收敛规则（仅 Manager 侧记录与执行，严禁写入或透传给 Executor/Auditor 放宽审查标准）**：以项目契约 `manager.adversarialReview` 为准（默认 `maxReworkRounds: 2`、`passCriteria: "no_p1_blockers"`、`onExceedMaxReworkRounds: "stop_and_report_user"`、`p2Policy: "record_in_handoff_and_defer"`）。对抗性审查返工**最多两轮**，以**无 P1 及以上（P0/P1）阻塞**为放行标准；因 P1 阻塞触发返工时，可由原 Executor 顺手一并修复该轮发现的 P2 项后再独立送审，但绝不单独为 P2 开启额外返工轮次。若两轮返工后仍存在 P1 及以上阻塞，Manager 立即**停止推进并汇报给用户**（列出历次修复依赖的共同假设、阻塞证据与可选方案，交由用户裁决）；若已达成无 P1 放行或最终收口时仍遗留 **P2 项**，则**不再返工、先封存暂不处理**，但必须**刷新并计入项目 `handoff.md`（默认 `.agents/noematic-studio/handoff.md`，兼容 `.agents/agy-studio/handoff.md`）的滞后处理清单中记录在案**。依赖阶段在验收通过后启动，最终交付由用户验收。旧报告可单独运行 `verdict "<审计.json>"` 计算历史裁决，当前工程使用带获批清单的调用方式。

- **外部 / MCP CLI 独立审计（`cli-brain audit` / `mcp_cli`）**：若项目 `contract.json` 将 `roles.auditor` 锁定为 `external_cli`（如 `claude` / `codex`）或 `mcp_cli`（如独立 MCP 工具或本地 CLI 命令），由于内置 `noematic-studio-auditor` 子代理禁用 Shell（`commandExecutionPolicy: 'off'`），请勿将上述 CLI 审计派给它（`auto-accelerate` Hook 会自动拦截，仅注明 `[HOST-PREAUDIT-ONLY]` 时放行初审）；应由 Manager 整理好差异、受审源码与验收清单后，按契约调用 `cli-brain audit --project "<项目目录>" --input "<审计包文件>"`（并核验 `last-cli-brain.json` 回执）或直接调用契约指定的只读 MCP 工具 / `roles.auditor.command` 获取独立裁决。

## 错题本与分层经验沉淀（L3 项目 vs L1 全局）

复审或施工中踩到可重现、可复用的根因时，按影响范围分层沉淀：

- **L3 项目业务/架构错题（默认 `.agents/noematic-studio/PITFALLS.md`，兼容 `.agents/agy-studio/PITFALLS.md`，入 Git）**：启动时读取相关条目；有新根因时用稳定的 `domain/topic` 键写回（同键原位更新；合并淘汰旧键用 `retireKeys`）。执行 `node "<插件路径>/scripts/workflow.mjs" pitfall "<项目根目录>" "<记录.json>"`。
- **L1 通用 OS / Shell / CLI / 跨 Agent 避坑铁律（`~/.agents/global/GLOBAL_PITFALLS.md`）**：若踩到的是跨项目通用的环境/工具硬伤（例如 PowerShell 编码死锁、CLI 挂死参数），**主动询问用户**是否沉淀为全局铁律；获批后运行 `node "<插件路径>/scripts/sync-agents.mjs" add-pitfall "<精炼铁律>"`，自动同步至 Antigravity、Claude Code 与 Codex。

```json
{
  "key": "api/retry-idempotency",
  "rootCause": "重试路径沿用了无幂等键的写入入口",
  "prevention": "重复提交的回归用例应验证持久化副作用只发生一次",
  "evidence": "测试名或文件及行号与裁决记录"
}
```

L3 错题本中具名条目由命令维护，其他区域可保留手写内容；避免记录凭据、用户数据或一次性过程日志。发现并发写入时等待当前写者完成再重试。
