# NOEMATIC-STUDIO v4.6 技术方案（Codex 审计 P0 闭环 · 施工基线）

> 版本：v4.6（已闭环 [v4.5-codex-audit.md](v4.5-codex-audit.md) 全部 12 项 P0，平衡日常低摩擦体验）  
> 工作区：`D:\GameDevelop\Project\NOEMATIC-STUDIO`  
> 契约分工：Antigravity 主控 / 架构与视觉终审 / 阶段验收；核心编码实现锁定 `codex`（`gpt-6.2-sol`，`high` 档位）；`work/s0-baseline` 只读保护。

---

## 一、日常使用哲学与四层跨 Harness 执行架构

### 1. 显式调用、日常零摩擦（解决“限制过多影响干活”）
- **显式入口驱动**：日常开发以用户显式调用 **`/noematic-studio`**（Antigravity）、**`$noematic-studio`**（Codex）或通用 **`【/NOEMATIC-STUDIO】`** 为主入口（亦支持自然语言明确提及 Studio）；不唤起时不打扰普通写代码。
- **一次轻确认即绑定（P0-06）**：绝不仅凭进程 `process.cwd()` 静默绑定未知项目；当新目录首次被显式唤起或在桌面点「+ 添加项目」时，确认一次（核验规范路径 + Git 工作树身份）即按默认「标准」模式（表现记录 + 偏好沉淀全开）永久绑定，后续零重复询问。
- **轻量化阶段约束（P0-04）**：日常绿道小改零审批仪式；仅当任务进入红道大重构或显式要求阶段验收时，才写入 `plan_revisions`（方案版本、批准范围、验收 Git/产物散列）。

### 2. 四层跨 Harness 真实执行责任与能力矩阵（P0-01 / P0-02）
彻底区分「统一配置」与「实际拦截能力」，杜绝跨平台伪安全承诺：

| 层级 | 真实责任 | 生效边界 |
|---|---|---|
| **H · 宿主原生强拦截** | 宿主自身沙箱 / `PreToolUse` / 原生 Hook 拦截文件写入或命令 | 仅对经实机验证的特定宿主版本与工具路径生效，绝不跨宿主假设等价 |
| **C · Core / 受控桥接硬底线** | 隐私隔离、项目工作树校验、短事务幂等、受控跨端委派与预算拒绝、独立验收登记 | 对所有经 Studio MCP / Core / `cli-brain` 发起的操作 100% 强制生效 |
| **S · Skill 统一工作协议** | 显式 `/noematic-studio` 触发、L1/L2/L3 规划、Manager 选型、交接规范 | 跨所有宿主统一分发，依靠模型遵循 + 事后漂移检测 |
| **U · 暂不支持 / 待实测** | 宿主未暴露或尚未通过实机验证的能力（如非 Hook 宿主实时上下文水位） | UI 明确展示为「暂不支持自动监测 / 待验证」，绝不虚报生效 |

#### 策略优先级（P0-03 · 下层绝不放宽上层）
```text
操作系统与宿主权限 > Studio Core 不可绕过底线 > 项目契约红线(contract.json) > 阶段批准 > 全局默认守卫 > 普通个人偏好
```
桌面普通守卫开关仅调整全局默认或非红线提醒，**不得静默解除**项目契约中已锁定的 `forbiddenWriteRoots` 与 `allowPush: false`；修改红线须走显式契约修订。

---

## 二、统一模块拓扑与进程生命周期（P0-10）

统一收拢至 `studio/v4/`（增量复用既有 `studio/core.mjs` 的路径校验、工作树指纹、短事务幂等回执与 `work/s0-baseline/m3/core/protocol.mjs`），杜绝双套持久化规则：

- `studio/v4/db.mjs`：全入口共享的统一初始化（Windows 私有目录 ACL + 重解析点/Junction 校验 + 独占 schema 迁移锁 + WAL + `busy_timeout=5000`）与旧 S2 库隔离备份迁移器；
- `studio/v4/policy.mjs`：6 级策略优先级裁决、项目身份绑定（规范路径 + 工作树指纹）、隐私等级传播与三档模式状态保留；
- `studio/v4/scoring.mjs`：确定性评分引擎（7 维度 + 8 权威源容错 + 40/20/40 + 置信度 $C_k$ + 档位权重 + 模糊拆分权重 + Manager 资格过滤）；
- `studio/v4/daemon.mjs`：Tauri 托管的单实例常驻 NDJSON stdio 服务（含协议版本、请求 ID、大小上限、健康握手、`stderr` 独立日志、Windows Job Object 进程树优雅回收；关闭桌面绝不终止宿主的独立 MCP）；
- `studio/live/stdio.mjs`：全局 6 工具 MCP 入口（`studio_resume` / `studio_handoff_save` / `studio_notes` / `studio_note_save` / `studio_models` / `studio_capture`），通过受信项目上下文 + 工作树校验定位项目；
- `studio/v4/global-connect.mjs`：结构化读写 JSON/TOML 全局配置（状态机：`未接入 → 探测 → 预览 → 授权写入 → 等待宿主加载 → 发现验证 → 调用验证 → 生效`），变更前散列校验、失败原子回滚、卸载仅移除 Studio 托管段；
- `studio/v4/arbiter.mjs`：双采集 API 单向容灾与持久化队列（租约、退避、容量上限、过期清理、重试前重验隐私/暂停/端点授权、DPAPI 保护加密密钥）；
- `studio/v4/coldstart.mjs`：三层渐进式历史冷启动（Layer 1 分宿主版本化元数据扫描、Layer 2 本地筛选脱敏预览+分批提炼、Layer 3 30 秒人工快速初始化；全层共享 `batch_id` 一键可逆清除）。

---

## 三、完整 SQLite WAL 数据模型（P0-09 补全版）

存放于 `%LOCALAPPDATA%\NoematicStudio\studio-v4.sqlite`（与旧 S2 库物理隔离，绝不交替写入）：

| 表名 | 核心字段 | 关键约束 |
|---|---|---|
| `projects` | `id`, `root_path`, `worktree_fp`, `name`, `bound_at`, `privacy_mode`, `saved_perf`, `saved_pref`, `team_mode`, `locked_roles_json`, `stage`, `lane` | 切「静默」保留 `saved_perf`/`saved_pref` 记忆；切回时自动恢复原选择 |
| `handoffs` | `id`, `project_id`, `version`, `parent_version`, `from_host`, `goal`, `architecture`, `done`, `open_items`, `next_step`, `files_hash_json`, `git_state_json`, `created_at` | `(project_id, version)` 唯一乐观锁 |
| `notes` | `id`, `project_id`, `revision`, `title`, `body`, `deleted`, `updated_at` | 补齐版本化笔记表，支持 `studio_notes` / `studio_note_save` |
| `plan_revisions` | `id`, `project_id`, `level` (`L1`\|`L2`\|`L3`), `revision`, `scope_json`, `approval_id`, `approved_at`, `audit_hash`, `audit_verdict`, `auditor_session_hmac` | 轻量红道阶段状态机与独立只读验收绑定 |
| `role_runs` | `id`, `project_id`, `role`, `agent_label`, `host`, `requested_model`, `actual_model`, `mode`, `budget_reserved`, `tokens_spent`, `status`, `created_at` | 完整承接 6 角色执行与预算审计；支持同角色多子 Agent 实例（UI 默认仅展示已记录角色、折叠未记录角色；同模型多实例聚合为 `模型名 × N`，异构多实例聚合为 `多个子Agent` 并展示明细） |
| `dimensions` / `auth_sources` / `auth_scores` | 稳定 ID 维度、8 权威源状态、带 `raw_metric`/`unit`/`norm_method`/`model_version`/`verified` 的权威分 | 跨评测保留原量纲，离线源优先用有效期内缓存并标注时效 |
| `rating_events` + `model_ratings` | `event_id`, `model_id`, `host`, `origin` (`live`\|`import`\|`manual`), `effort` (`High`\|`Medium`\|`Low`\|`unknown`), `observed_at`, `recent_eligible`, `dim_id`, `score`, `split_weight`, `confidence`, `revoked`, `batch_id` | 事件级撤销防残留；同事件多维拆分 `Σ split_weight = 1`；历史导入 `recent_eligible=0` 永不进近期 5 条 |
| `preferences` + `preference_revisions` | `id`, `status` (`pending`\|`active`\|`paused`\|`ignored`), `privacy_class` (`standard`\|`project_only`), `category`, `text`, `rationale`, `source_project`, `batch_id`, `verified_at` | 改写保留修订历史；私密项目偏好标 `project_only` 严禁跨项目泄露 |
| `quota_snapshots` | `host`, `connected`, `billing_kind` (`subscription`\|`payg`\|`unknown`), `group_label`, `left_5h`, `reset_5h`, `left_week`, `reset_week`, `stale`, `error_code`, `fetched_at` | 严格区分有效读数 / 过期旧值 / 未知 / 按量，零值不与未知混淆 |
| `usage_entries` + `import_batches` | 幂等用量明细 + 批次范围、来源与一键撤回元数据 | 禁止跨口径盲加 |
| `collector_queue` | `id`, `event_id`, `privacy_class`, `allowed_channels`, `payload_enc`, `key_ver`, `policy_rev`, `endpoint_rev`, `attempts`, `next_retry_at`, `lease_until`, `expires_at`, `status` | 严格单向容灾 + 容量/过期上限 + 重试前重验权限 |
| `guard_capabilities` | `host`, `host_version`, `guard_id`, `level` (`H`\|`C`\|`S`\|`U`), `coverage`, `verified_at`, `reason` | 桌面 UI 如实呈现每平台实际守卫生效等级 |
| `settings` / `receipts` | 外观、权重、守卫参数、非密钥元信息 / 短事务幂等回执（回执不落明文敏感正文） | 统一事务边界 |

---

## 四、修正后的评分数学与 Manager 资格过滤（P0-08 / P0-11）

1. **行权重与桶内加权均分**：
   - 单条评价行权重：$w_i = w_{\text{effort}, i} \times w_{\text{split}, i} \times w_{\text{conf}, i}$；明确说明 `100/70/45` 为混合均分中的思考强度权重（未知档位记 `unknown`，默认 `60%` 权重，不冒充 High）。
   - 近期 5 条由 `recent_eligible = 1 AND revoked = 0` 按 `observed_at DESC` 动态取前 5 条；被挤出的实时评价自动滚入 `history` 桶；历史冷启动导入的评价 `recent_eligible = 0`，永远归入 `history` 桶。
2. **证据置信度防单样本失真**：
   - 每桶计算有效样本数 $n_{\text{eff}} = (\sum w_i)^2 / \sum w_i^2$，置信系数 $C_k = \min(1, n_{\text{eff}} / N_k)$（近期桶 $N=3$，历史桶 $N=5$，权威桶按健康来源占比给 $C_{\text{auth}} \in [0.6, 1]$）；
   - 最终生效权重：$W'_k = \frac{W_k C_k}{\sum_j W_j C_j}$；低样本模型显式标记「初步估计」并降低自动推荐排序优先级。
3. **Manager 选型两步法（先资格、后排序，严禁静默降级）**：
   - **第一步资格过滤**：优先遵守项目契约锁定（锁定模型不可用或未探活时直接报「指定模型不可用」，**严禁静默回退到其他模型**）；过滤掉未连接、无权限或与核心编码撞同模型的独立审查候选（强制保证编码与验收异构/独立只读会话）；
   - **第二步综合排序**：综合任务维度得分、证据置信度、以及 **5h 与周余量** 综合余量（同时避开 5h 或周余量 `<25%` 的紧张平台），输出主推荐 + 备选理由。

---

## 五、调整后的分阶段验收门槛（把隐私底线前置到 Phase 1）

| 阶段 | 核心交付 | 必过验收门槛 |
|---|---|---|
| **Phase 1** | `studio/v4/` 核心（WAL + 统一 ACL + 策略优先级 + 修正评分引擎 + 6 工具 MCP + 显式 `/noematic-studio` 全局接入器 + 兼容 `contract.json`） | 原 9 组回归 + Phase 1 新增单测全绿；**默认严禁任何未授权外发**；未知项目绝不静默绑定；独立 `auditor` 只读核验通过 |
| **Phase 2** | Tauri 2 极简托盘 + 常驻 `daemon.mjs`（Job Object 回收）+ React/TS/Tailwind 5 工作区桌面端（含逐平台守卫 H/C/S/U 诚实状态、5h/周/按量/未知/过期完整态、6 角色卡片） | 静态零外网构建 + `--check` + Windows 真机托盘/窗口/退出零残留验证 + Antigravity 视觉还原验收 |
| **Phase 3** | 双 API 单向容灾加密队列 + 三层历史冷启动 + 逐宿主实机验证 | 故障注入全通过；每个已接入宿主均需通过 8 项实机清单（全局加载、6 工具调用、跨 worktree 隔离、静默拒采、未授权拒绝、强拦截正反测、UI 诚实展示、中断与卸载恢复） |
