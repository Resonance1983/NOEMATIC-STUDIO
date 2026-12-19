---
name: agy-studio
description: 个人开发者的通用工程入口。用自然语言提出需求、排查问题、改代码、评估方案或查询历史成本。Manager 在项目授权内自主规划、派发、验证并交付。
---

# 工程入口

> M1 离线工作副本仅使用 `node scripts/studio.mjs /agy-studio <项目根> <试算 JSON>`。显式要求保存时才追加 `--save-plan <ID>`。不执行派发、授权、历史采集或结算。下文为原版设计参考，M1 到此停止。

默认由当前会话担任 Manager。用户描述目标即可。不要要求选择车道、团队规模、模型名称或输入其他命令。保留验收证据，默认只展示对用户有用的结论。

1. **判断意图**。询问、评估、仅规划时只读，不因 AUTO 开工。询问实际历史费用时运行 `node "<plugin_root>/scripts/team.mjs" stats "<项目根>"`，说明数据缺口。初始化、交接或恢复、自定义分别沿用[初始化](../agy-studio-init/SKILL.md)、[交接](../agy-studio-handoff/SKILL.md)、[设置](../agy-studio-custom/SKILL.md)流程。
2. **调查**。核对实际仓库、用户改动、契约、错题、可用模型及测试。按需查询索引与依赖，不因规划安装依赖。读取[组队与结算](references/team.md)及[授权规则](references/delegation.md)。每次实施前用 team.mjs plan 对完整阶段试算，含测试和返工预留，使用本机 policy 中对应的稳定通道 ID。不得复用演示模型。
3. **决定是否开工**。以 authorization.decision 为准。AUTO 且用户要求实施时，说明目标和验证方法后直接执行。不重新确认团队，不把临时模型选择写回契约。ASK 仅询问超出范围的决定，明确批准本次可执行，不自动扩大持久授权。BLOCKED 先处理硬约束并重算。工具失败、结果缺失时不自动开工。用户要求先确认时始终等待。
4. **执行**。按[规划与派发](references/planning.md)分工，简单任务由当前会话完成。给每个执行者独占文件和验收标准。外部 CLI 使用 cli-brain。任务范围、可用模型、风险或费用发生变化时重新判断。遵循[依赖说明](references/acceleration.md)与图片、上下文守卫。
5. **验收与交付**。依[审核规则](references/review.md)核对实际差异、命令、结果和遗留风险。需独立验收时禁止作者自审。获准结算的任务按实际结果执行 record，失败也纳入。简洁交付改了什么、怎么验证、还有什么风险，费用已知时附简报。用户需要时再展开[详细报告](templates/final-report.md)。
