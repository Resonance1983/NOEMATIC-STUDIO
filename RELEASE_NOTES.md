## Noematic Studio v1.6.0

**Smarter Quota-Tier Modeling, Current-Chat Manager Affinity, Autonomous Team Sizing & Deferred Piggyback Verification**

v1.6.0 refines how Noematic Studio recommends models, sizes teams, and verifies everyday low-risk edits—putting output quality and value first while adapting smoothly to your real subscription tiers and workflow rhythm.

### What's New in v1.6.0
- **Subscription Tier Durability & 3P Sub-Pool Calibration**:
  - `scripts/quotas.mjs` now returns structured Codex plan tiers (`plus`, `pro`, `team`, `edu`, etc., filtering out `unknown`), while `scripts/config-cli.mjs` adds `--set-plan <id>=<plan|none>` and `--set-pool-weight <id>=<0.2-10|auto>` with strict localized validation.
  - `scripts/model-advisor.mjs` weights larger quota pools as a gentle tie-breaker (`[-0.8, +1.2]`) when models are comparable, keeps `<20%` / `<10%` low-quota hard safety rails intact, scales third-party sub-pools realistically (`HOST_PLAN_SCALE['antigravity-claude'] = 0.2`), and enforces `balanced` workhorse cost discipline so value workhorses (e.g., `gpt-6.2-sol`) anchor everyday coding while flagships stay reserved for high-leverage planning and independent auditing.
- **Current-Chat Host-Model Affinity for Manager**:
  - Added `--current-model "<model>"` (supporting display names and `vendor/model` prefixes) and `advisor.managerHostAffinityBonus` (default `+3.5`), favoring keeping the user's active dialog model as Manager when healthy and competitive while yielding to significantly stronger models when warranted.
- **Manager-Autonomous Team Sizing & Dynamic Role Archetypes**:
  - Removed the rigid fixed-headcount team template across `rules/AGENTS.md` and `skills/noematic-studio/`: clear bounded tweaks are handled directly by Manager without spawning an Executor, while exploratory or creative projects can pull in `research` or custom `define_subagent` roles before formal engineering.
  - Added non-coding archetypes (`researcher`, `designer`), `customRole:archetype` syntax (ASCII & CJK, blocking built-in role overrides so `author ≠ auditor` can never be bypassed), and task-aware default roles (`light` → `manager` only; `standard` → `manager, executor, auditor`; `heavy` → full team).
- **Deferred Piggyback Verification Queue (`scripts/verify-queue.mjs`)**:
  - Added a zero-dependency project queue (`.agents/noematic-studio/pending-verifications.json`, auto-added to `.git/info/exclude`) for small/medium low-risk changes that do not justify an immediate standalone audit (e.g., UI alignment tweaks or copy/style polish).
  - Queued items are automatically attached (`[Noematic Studio Pending Verifications]`) to the next formal audit—both `noematic-studio-auditor` (`auto-accelerate.mjs`) and external `cli-brain audit` (standalone-safe for `~/.agents/global/` sync; opt out with `--no-pending-verify`)—and surfaced at `SessionStart` (`handoff.mjs`, nudging once `>= 5` items accumulate).
- **v1.5.0 Deferred P2 Cleanup & Expanded Bilingual Tests**:
  - Defaulted standalone `scripts/authority.mjs --refresh` to `DEFAULT_AUTHORITY_FEED_URL`, refreshed active language within the same `--set-language ... --doctor` command, localized the remaining 4 secondary CLI errors, removed legacy `'presets'` from `scripts/install-local.mjs`, and expanded deterministic dual-locale coverage to **45/45 tests passing** in both `en` and `zh`.

---

### 中文更新摘要（v1.6.0）
- **订阅套餐耐用度与第三方子池校准**：`quotas.mjs` 自动提取结构化 Codex 套餐档位（排除 `unknown`、补齐 `edu`）；`config-cli.mjs` 新增 `--set-plan` 与 `--set-pool-weight` 严格校验配置；`Antigravity (Claude)` 第三方小池默认按 `0.2×` 折算避免虚标；套餐池大小作为温和决胜项（`[-0.8, +1.2]`），保持 `balanced` 档主力（如 `gpt-6.2-sol`）高性价比与高杠杆岗留给旗舰的平衡，低水位红线（`<20%` / `<10%`）硬避险不变。
- **当前对话框主控亲和加分**：新增 `--current-model`（兼容展示名与 `厂商/模型` 前缀）与默认 `+3.5` 分主控亲和，能力接近时稳留当前对话不来回切换，明显强模型仍果断建议切换。
- **取消固定团队编制，改由 Manager 自主组队 + 动态角色画像**：移除僵化的轻/中/重人数模板，边界清晰的小改由主控直做不派执行器，模糊立项/探索期可自由搭配调研/策划角色；算分新增 `researcher`、`designer` 画像与 `自定义角色:画像` 语法（禁止覆写内建角色防绕过作者≠审核），并按 `--task` 自动收缩默认角色。
- **无需即审的中小改动「待顺带校验队列」**：新增零依赖 `scripts/verify-queue.mjs`（`.agents/noematic-studio/pending-verifications.json`，自动排除出 Git），下次触发内置审核员或外部 `cli-brain audit` 时自动挂车顺带对照最新代码核查，并在开场静默提醒积压项（≥5 项温和提示）。
- **清零 v1.5.0 遗留 4 项 P2 润色与双语单测扩充**：补齐 `authority.mjs` 默认源回落、同条命令语言联动刷新、剩余 4 处本地化报错、移除过时 `presets` 项与 `cli-brain.mjs` 独立同步加固，中英文双语确定性测试均达到 **45/45 全绿**。

---

### Install / Upgrade
1. Download `noematic-studio-v1.6.0.zip` below and extract the `noematic-studio/` folder into your Antigravity plugins directory:
   - **Windows**: `C:\Users\<YourUser>\.gemini\config\plugins\noematic-studio`
   - **macOS / Linux**: `~/.gemini/config/plugins/noematic-studio`
2. Enable **Noematic Studio** in Antigravity **Customizations → Installed** (refresh or restart if needed).
3. New users can run `/noematic-studio-init` for guided setup; existing users' `~/.agents/global/` config and project contracts remain 100% compatible (run `node "<plugin_root>/scripts/config-cli.mjs" --set-plan antigravity=ultra` anytime to declare your subscription tier).

> `SHA256SUMS.txt` is included for archive integrity verification. Licensed under the **MIT License**.
