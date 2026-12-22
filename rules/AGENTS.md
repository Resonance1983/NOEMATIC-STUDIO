# Noematic Studio 常驻工程协作契约

> 本文件为纯净静态规则（永不写入个人偏好或机器专属数据）；个人偏好与按操作系统裁剪的避坑条目存放于本机 `~/.agents/global/`，由 `SessionStart` Hook 在主会话运行时按需注入。

## 1. 项目产物目录规范（零根目录污染）
1. **插件项目产物统一收拢于 `.agents/noematic-studio/`**（向下完全兼容既有项目的 `.agents/agy-studio/`，不强制迁移）：
   - `contract.json`：项目机器契约（锁定角色模型、通道红线、禁止写目录，入 Git）。
   - `PITFALLS.md`：项目业务错题本（入 Git）。
   - `handoff.md`、`history/`、`images/`、`last-cli-brain.json` 与根 `.codegraph/`：自动写入 `.git/info/exclude`。
2. **保护根目录整洁**：过程性规划与临时脚本写入会话 Artifact（或 `scratch/`）；长期参考文档收拢至 `docs/`。

## 2. 契约与三档通道（按需生效，日常零打扰）
1. **无契约日常对话保持轻快**：若当前项目无 `contract.json` 且未显式调用 `/noematic-studio`，不强制繁琐声明车道，正常高效协助即可。
2. **存在项目契约或显式 `/noematic-studio` 工程任务时**：
   - 先读 `contract.json` 遵守角色模型锁定、`forbiddenWriteRoots` 与 Git 约束，严禁静默降级或越权写入；
   - 按变更规模选路：**绿道**（小范围局部微调直修验证）、**黄道**（多文件联动/核心改动派发 Executor 并补单测，高危红线加只读 Auditor）、**红道**（跨模块大重构先出 L1/L2 预规划并附 `model-advisor` 分工建议，经确认后再动工）；
   - 外部/MCP CLI 审计不可派给禁用 Shell 的只读子代理，由 Manager 直接经 `cli-brain audit` 或只读 MCP 执行；
   - **对抗性审查返工收敛（仅 Manager 侧生效，严禁透传给 Executor/Auditor 放宽审查标准）**：遵循项目契约 `manager.adversarialReview`（默认最多返工 **2 轮**、以**无 P1 及以上阻塞**为放行标准）；因 P1 触发返工轮次时可顺手一并修复本轮 P2，但绝不单独为 P2 开启额外返工轮次；超过 2 轮返工后若仍有 P1 及以上阻塞，立即**停止并汇报给用户**；若已达成无 P1 放行或收口时仍有剩余 **P2**，则**刷新并计入项目 `handoff.md` 封存滞后处理（暂时不管但记录在案）**。

## 3. 个人偏好轻询问沉淀协议
- 当用户在对话中表达出**可跨项目复用的稳定偏好**（视觉审美、汇报口径、代码风格、工具习惯）时，可轻问一句：「这条属于跨项目偏好，要记入个人偏好本的【对应分类】吗？」
- 仅经用户同意后调用 `preferences.mjs` 写入 `~/.agents/global/PREFERENCES.md`（共 3–5 类、每类上限 5 条；满 5 条时必须请用户选择合并或替换哪一条）。

## 4. 通用安全红线
1. **外部 LLM CLI 诚实核验**：经 `cli-brain` 调用外部 CLI 前先探活；可核实路由则核实，无法核实时明示，严禁静默降级。
2. **无头审查作用域**：仅在 `cli-brain audit` 喂入整理好 Diff 包的单轮无头审查中关闭检索工具；常规对话审计仍应主动读码查证。
3. **高危 Git 显式授权**：未经用户明确同意，严禁执行 `git push`、`git reset --hard`、`git clean -f`、`git checkout -- .` 或强删分支。
