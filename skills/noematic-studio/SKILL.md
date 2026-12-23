---
name: noematic-studio
description: 面向 Google Antigravity 的轻量多智能体工程协作流：结合权威评分（默认 3 天 TTL）、汇率（默认 12 小时 TTL）、订阅额度（默认 30 分钟 TTL）、任务复杂度与个人供给成本自动推荐角色分工，按批准契约分工执行、独立只读验收、跨项目个人偏好沉淀与跨会话秒级交接。
---

# Noematic Studio

当前对话担任 **Manager**。以用户目标、项目实况和可核实证据为准，动态组织最小有效团队。默认插件路径：`<plugin_root>`（通常为 `~/.gemini/config/plugins/noematic-studio`）。

## 1. 只读调研与智能分工规划（Pre-Planning）
1. **核对项目实况**：检查工作区、Git 状态、既有项目契约（`.agents/noematic-studio/contract.json`）、错题本与本地加速依赖（`upstreams.mjs prepare --check-only`、`upstreams.mjs graph probe`）。损坏的现有契约应先报告，不可静默忽略。
2. **自动生成角色与模型推荐（TTL + 事件触发）**：
   每次进入预规划、开启新工程阶段或显式评估分工时，运行一次轻量顾问脚本：
   ```text
   node "<plugin_root>/scripts/model-advisor.mjs" recommend --task <light|standard|heavy> --project "<项目目录>"
   ```
   （支持按需用 `--roles manager,executor,...` 自由指定参与角色，不强制套用固定 4 角色；或基于默认角色加 `--frontend` / `--tester`、临时切换预算加 `--budget <saver|balanced|quality>`、跳过缓存重测加 `--refresh`。）
   - **公共权威评分与汇率缓存**：权威评分默认每 **3 天**、汇率默认每 **12 小时**按需刷新一次（均可在 `guard-config.json` 中自由调整 TTL；汇率在用户显式锁定前自动探测，断网时无缝沿用本地缓存与默认兜底）；
   - **统一供给模型（`advisor.providers[]`）**：个人配置将官方订阅（30 分钟 TTL 探测 5h/周余量，中水位 `<50%` 自动温和节流）、按量 API 与多中转站统一建模（天然白名单，未配置的厂商不会进入候选池）；支持倍率与直接实价覆盖、同模型健康订阅优先于中转站、官方低余量自动切中转站、输出中转站别名与按个人币种实时渲染价格，并兼容展示名自动规范映射（如 `Gemini Carbon (High)`）；
   - **独立审计硬规则**：自动回避让 Auditor 使用与 Executor 相同的模型，优先跨模型家族独立审查。
3. **提交 L1/L2 预规划与开工确认表**：按 [规划与派发](references/planning.md) 列出目标、阶段切分、并行边界、验收标准、风险，以及由 `model-advisor` 生成的角色分工建议表（团队与角色配置均为推荐方案，用户可任意增减角色或改选模型）；若 `model-advisor` 对某些角色附带了**候选实测算分表**（与第一名相差 ≤ 1.0 分且总数 ≥ 3 个），必须原样一并展示给用户便于横向比选。**在用户明确批准前严格停在只读调研阶段**；获批后将锁定的角色、红线与 Git 策略写入项目 `contract.json` 并执行 `contract.mjs validate`。

## 2. 按批准契约执行与阶段调度
- 目录边界清晰的星型任务默认使用轻量常规 Subagent（`noematic-studio-executor` / `architect` / `tester`），外部 CLI 锁定角色统一经 `cli-brain exec` 调用（先 `cli-brain probe` 核验）。
- **派活异常自主决策与必报（`manager.delegationFallback`）**：当外派角色因超时、中断、沙箱/环境故障或额度耗尽未能完整执行完毕时，Manager 可自主判断并调整执行决策（如核对已有改动后直接接管补齐收尾、切换备用通道/角色重派或拆小重试），但**必须明确告知用户**异常原因、已完成部分与变动决定（严禁静默顶替不报）；若 Manager 接管改码，仍须由独立只读 Auditor 验收，绝不作者自审。
- 每个新工程阶段开工前，若距上次额度探测已超 30 分钟，可顺手运行一次 `model-advisor.mjs recommend` 检查额度预警并动态提醒用户。
- 局部小修走绿道直修验证；多文件联动或核心改动走黄道派发 Executor 补单测；架构/公共接口变更重新确认。

## 3. 独立只读验收与错题沉淀
- 按 [审核与错题本](references/review.md) 由独立只读 `noematic-studio-auditor`（或外置只读 `cli-brain audit`）按源码与测试证据验收，**严禁作者自审**。
- **对抗性审查返工收敛（仅 Manager 侧执行，严禁透传给子代理/Auditor 放宽标准）**：遵循项目契约 `manager.adversarialReview`（默认最多返工 **2 轮**、以**无 P1 及以上阻塞**为放行标准）；因 P1 返工时可顺手一并修复本轮 P2，但绝不单独为 P2 开启额外返工；超过 2 轮返工后仍有 P1 立即**停止并汇报给用户**；已达无 P1 放行或收口时仍遗留 **P2**，则**刷新并记入项目 `handoff.md` 封存滞后处理（记录在案）**。
- 复审中发现的项目级根因坑经确认沉淀至项目 `PITFALLS.md`。

## 4. 个人偏好轻询问沉淀
- 协作过程中若用户提出跨项目通用偏好（审美/交互/沟通/代码风格/工具习惯），在回复末尾轻问一句是否记入 `~/.agents/global/PREFERENCES.md`。
- 获同意后调用 `node "<plugin_root>/scripts/preferences.mjs" add --category "<分类>" --text "<一句话偏好>" --json`；若返回 `CATEGORY_FULL`（该类已满 5 条），展示现有 5 条请用户决定合并或替换哪一条（`replace --index <1-5>`）。

## 5. 跨会话交接与秒级续接（Handoff & Resume）
- **写交接（`/noematic-studio 交接`）**：按 [交接包模板](templates/handoff.md) 整理 2k–4k Token 精炼交接单，调用 `node "<plugin_root>/scripts/handoff.mjs" write "<项目目录>" --from-file "<tmp>"`（自动备份历史并维护 `.git/info/exclude`）。
- **秒续接（`/noematic-studio 恢复 [目录]`）**：1 次 `read_file` 读取项目 `handoff.md`，并运行 `node "<plugin_root>/scripts/handoff.mjs" status "<项目目录>"` 核对 Git `HEAD` 漂移即可无缝接管。
