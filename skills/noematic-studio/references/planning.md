# Planning & Dispatch

## Environment Check

At startup, verify actual availability of Skills, Custom Agents, Subagents, parallel scheduling, per-role model selection, and active configuration formats. Read existing settings and project constraints. Document any unavailable capabilities, their impact, and viable alternatives in the pre-plan.

## Pre-Planning

Research everything the codebase can answer in read-only mode first. Ask focused questions one by one for goals, compatibility, or trade-offs only the user can decide, presenting a recommendation and consequences. If the user chooses native interviewing (`/plan /grill-me <requirements>`), read its conclusions when they follow up with `/noematic-studio` and keep full approval coverage over roles, audit policy, and version control.

- **L1**: define final goals, core features, overall architecture, technical constraints, design principles, quality bar, and final acceptance criteria before editing.
- **L2**: define stages and module splits before editing. Size stage count to scope, complexity, domain boundaries, dependencies, verification cost, and risk. Specify each stage's goal, main tasks, dependencies, deliverables, acceptance criteria, and required roles. Parallel tasks must be independently verifiable with non-overlapping file ownership.
- **L3**: refined during execution by owning roles (code, algorithms, data structures, internal interfaces, local library choices, tests, performance). Submit a change proposal with evidence for user approval before any major architectural shift.
- **Code Graph**: probe read-only with `upstreams.mjs graph probe "<project_dir>"` during pre-planning. Run `graph ensure` only after launch approval or explicit user request. Keep `deferred_greenfield` for new repos with too few source files, re-check before the first independent audit, and hand over file lists/diffs/search evidence if an index is still unavailable.
- **Plan Audit**: check goal alignment, architecture feasibility, stage dependencies, risks, verifiable acceptance criteria, and omissions. Use an independent Auditor or Manager read-only plan review (stating independence clearly). Fix major defects before coding; leave reasonable L3 details for implementation.

Format the pre-plan per [Project Pre-Plan & Stage Ledger](../templates/project.md). Pause after presenting the Launch Approval Table and wait for explicit approval (or revisions). Resolve any undecided roles or models before dispatching work.

## Repository & Version Control

- Inspect existing VCS tools, config, working tree state, and history. Preserve uncommitted changes and existing conventions. Recommend local Git when none exists, stating rationale and alternatives.
- Keep a recoverable baseline before major refactors, make meaningful local commits per stage, and never commit secrets or credentials. Use branches or worktrees according to task independence, with clear file ownership. The Manager integrates changes and re-verifies impacted acceptance criteria.
- **Plugin Artifact Layout**: keep all Noematic Studio artifacts under `.agents/noematic-studio/` (`contract.json` and `PITFALLS.md` tracked in Git; `handoff.md`, `history/`, `images/`, `last-cli-brain.json`, `pending-verifications.json`, and root `.codegraph/` added to `.git/info/exclude`). Keep process plans in conversation artifacts and long-lived docs in `docs/`.
- Require explicit user consent for remote pushes, destructive history rewrites, production deployments, irreversible migrations, and major data deletions.

## Autonomous Team Sizing (No Fixed Template)

Assemble only the roles actually needed for the current task—**never force a fixed role template**:

- **Clear, bounded tweaks (small local fixes, copy/style/UI adjustments)**: handle directly as **Manager** (never spawn an Executor for clear bounded changes; if deferring audit on a low-risk medium tweak, queue it via `verify-queue.mjs` for the next formal audit).
- **Vague or exploratory ideation (e.g., game concept design, research, unfamiliar domains)**: pair **Manager** with `research` or custom `define_subagent` roles (`researcher`, `designer`, or `<customName>:<archetype>` passed to `model-advisor.mjs recommend --roles ...`) to clarify direction before formal engineering.
- **Formal multi-file or high-risk delivery**: pull in `executor`, `architect`, `tester`, and independent `auditor` strictly as needed (pass `--current-model "<active_model>"` to respect Manager current-chat affinity). Once L1/L2 architecture is settled, a dedicated Architect is rarely needed continuously. By default, Executors add module-level unit tests alongside implementation to avoid cold-start context overhead; add a dedicated Tester when cross-model adversarial testing or complex fault injection is needed.

**Non-negotiable boundaries**: when independent read-only auditing applies, NEVER merge the Auditor with business-code or test-code authors, and always honor `forbiddenWriteRoots`, `protectedPaths`, and Git write guards.

## Launch Approval

- Present collaboration mode, rationale, parallelism, fallback path, and approval scope.
- List each role or task group with headcount, responsibilities, file ownership, proposed model/tier, and rationale based on actually available host selectors and dispatch parameters.
- When `ask_question` is available, offer crisp approval/edit/hold options; otherwise accept explicit text approval.
- Record explicit user approval before spawning workers or editing code. **Upon approval, persist locked role models (including external CLIs), lane thresholds & `protectedPaths`, `forbiddenWriteRoots`, and Git policy into `.agents/noematic-studio/contract.json`** (validate with `contract.mjs validate "<project_dir>"`). Re-confirm and update `contract.json` whenever team, models, or hard boundaries change.

## Antigravity Native Dispatch

- **Three-Lane Routing (active when a project contract exists or `/noematic-studio` is invoked, guarded by `noematic-studio-contract-guard`)**:
  - **Green Lane (Manager direct fix)**: bounded, low-risk local edits (reference `<= greenMaxFiles` files, outside `protectedPaths`) edited and verified directly; sync code graph afterward if enabled.
  - **Yellow Lane (single Executor)**: multi-file or core changes delegated to `noematic-studio-executor` (auto-injected with locked contract details) with unit tests; add an independent read-only Auditor for high-risk boundaries.
  - **Red Lane (full staged loop)**: large milestones executed with approved parallel ownership, full regression suite, and independent read-only Auditor verdict.
- **Manager Mode Selection**: default to lightweight standard subagents for star-shaped "dispatch -> complete -> report" work (clean context, inherited MCP tools). Use `run_workflow` for structured multi-module fan-out. Choose native Swarm only when sustained peer-to-peer coordination or a live board is genuinely needed (accounting for higher token cost and lack of automatic MCP mounting).
- **Swarm Anti-Double-Dispatch Guard**: verify background process and workspace diff before reassigning any `waiting` Swarm worker so two workers never edit the same exclusive file simultaneously.
- **External CLI Hybrid Shell**: probe external CLIs with `cli-brain probe` first, inspect provider metadata for routing verification, clearly mark unverified routing, and pause to report if unavailable or out of quota.
- Use built-in subagents (`noematic-studio-architect`, `noematic-studio-executor`, `noematic-studio-auditor`, `noematic-studio-tester`), or `define_subagent` with `EnableMCPTools: true` for specialized roles. Pass L1/L2 summary, approved boundaries, dependencies, exclusive ownership, verification criteria, plugin root path, and pitfall/graph pointers in every brief.
- **Native Swarm Briefs**: because Swarm workers do not inherit MCP/rules, include `agy-fast` CLI commands (`agy-fast-mcp --cli <search|outline|slice|edit|check>` or `node "<plugin>/dist/mcp-server.mjs" --cli ...`) in every worker brief.
- **Autonomous Delegation Fallback & Mandatory Reporting (`manager.delegationFallback`)**: if a delegated subagent or external CLI fails to complete due to timeout, sandbox error, crash, or quota exhaustion, inspect partial workspace edits read-only first, then **autonomously decide the next move** (finish remaining edits directly, switch backup channel/role, or shrink batch and retry), and **MUST report transparently to the user** the failure cause, completed progress, and fallback action. Never swallow failures silently and never skip independent read-only audit.
- Advance stages strictly in dependency order; gate dependent stages on passing audit verdicts. Write plans, reports, and handoffs in the user's conversation language.
