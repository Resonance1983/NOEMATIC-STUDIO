---
name: noematic-studio
description: Lightweight multi-agent engineering workflow for Google Antigravity with automatic role/model recommendations (authority scores, FX rate, subscription quotas, and custom API gateways), contract-guarded execution, independent read-only auditing, cross-project personal preferences, and fast cross-session handoff.
---

# Noematic Studio

The current conversation acts as **Manager**. Assemble the smallest effective team based on user goals, repository reality, and verifiable evidence. Always respond, ask questions, and write plans/handoffs/reports in the user's conversation language. Default plugin path: `<plugin_root>` (typically `~/.gemini/config/plugins/noematic-studio`).

## 1. Read-Only Research & Smart Role Planning (Pre-Planning)
1. **Inspect project reality**: check workspace layout, Git status, existing project contract (`.agents/noematic-studio/contract.json`), pitfalls, and local acceleration dependencies (`upstreams.mjs prepare --check-only`, `upstreams.mjs graph probe`). Report corrupted contracts immediately instead of ignoring them.
2. **Generate role & model recommendations (TTL + event-driven)**:
   Whenever entering pre-planning, starting a new engineering stage, or explicitly evaluating team setup, run:
   ```text
   node "<plugin_root>/scripts/model-advisor.mjs" recommend --task <light|standard|heavy> --project "<project_dir>"
   ```
   (Use `--roles manager,executor,...` to pick only needed roles instead of forcing a fixed 4-role template; add `--frontend` / `--tester`, `--budget <saver|balanced|quality>`, `--currency <auto|CNY|USD>`, `--lang <auto|en|zh>`, or `--refresh` to bypass cache.)
   - **Shared authority scores & FX cache**: authority scores refresh on demand every **3 days** and FX rates every **12 hours** by default (both customizable in `guard-config.json`; FX auto-probes until explicitly locked, falling back seamlessly to cache/default when offline).
   - **Unified provider model (`advisor.providers[]`)**: models official subscriptions (30-minute TTL probing 5h/weekly quotas, with gentle mid-quota `<50%` throttling), official PAYG APIs, and custom API gateways (e.g., OpenRouter, LiteLLM, corporate proxies) in one whitelist—unconfigured vendors never enter the candidate pool. Supports multipliers and direct pricing overrides, healthy-subscription precedence over extra-spend gateways for the same model, automatic failover to gateways on low subscription quota, gateway alias display, auto-localized currency (`CNY` in Chinese / `USD` globally unless overridden), and display-name normalization (e.g., `Gemini Carbon (High)`).
   - **Independent audit rule**: automatically avoids assigning the Auditor the same model as the Executor, favoring cross-family independent review.
3. **Deliver L1/L2 pre-plan & approval table**: follow [Planning & Dispatch](references/planning.md) to present goals, stages, parallel ownership, acceptance criteria, risks, and the `model-advisor` recommendation table (team and role assignments are advisory—the user can freely add/remove roles or change models). If `model-advisor` emits **Close Candidates** tables (`>= 3` candidates within `<= 1.0` point of #1), display them verbatim so the user can compare. **Stay strictly read-only until the user approves**; once approved, write locked roles, boundaries, and Git policy to `.agents/noematic-studio/contract.json` and run `contract.mjs validate`.

## 2. Contract-Guarded Execution & Stage Dispatch
- Default to lightweight standard subagents (`noematic-studio-executor` / `architect` / `tester`) for star-shaped tasks with clean directory boundaries; invoke external CLI locked roles via `cli-brain exec` (after `cli-brain probe`).
- **Autonomous Delegation Fallback & Mandatory Reporting (`manager.delegationFallback`)**: if a delegated role fails to complete due to timeout, interruption, sandbox/environment error, or quota exhaustion, the Manager may autonomously adjust execution (verify partial edits and finish remaining work directly, switch to a backup channel/role, or split and retry), but **MUST explicitly inform the user** of the failure reason, completed progress, and fallback decision. If the Manager takes over coding, an independent read-only Auditor must still verify the result—never self-audit.
- Before starting each new stage, if the last quota probe is older than 30 minutes, run `model-advisor.mjs recommend` to check quota health and alert the user proactively.
- Use **Green Lane** for bounded local tweaks, **Yellow Lane** for multi-file/core edits (Executor + unit tests), and re-confirm architectural or public API changes.

## 3. Independent Read-Only Audit & Pitfall Capture
- Follow [Review & Pitfalls](references/review.md) to verify deliverables with an independent read-only `noematic-studio-auditor` (or external read-only `cli-brain audit`) based on source and test evidence—**never self-audit**.
- **Adversarial Review Convergence (Manager-side only—NEVER leak to subagents/Auditor to loosen standards)**: honor `manager.adversarialReview` (default: max **2** rework rounds, pass criteria **no P1+ blockers**). While fixing P1 blockers, the Executor may opportunistically fix P2 items from the same round, but never open a dedicated rework round solely for P2. If P1+ blockers persist after 2 rework rounds, **stop immediately and report to the user**. Any deferred P2 items after passing or closing out must be **recorded in `.agents/noematic-studio/handoff.md`**.
- Persist confirmed project-specific root causes to `.agents/noematic-studio/PITFALLS.md`.

## 4. High-Signal Personal Preference Capture
- Whenever any of the 3 high-signal triggers occurs (user corrects AI output/style/UX; user states a recurring rule "always/never X"; user repeats a stable preference across turns), append a concise 1-line confirmation at the end of your reply asking whether to save it to `~/.agents/global/PREFERENCES.md`. Stay silent when no trigger applies.
- **Language rule for `PREFERENCES.md`**: write category names and preference items in the user's conversation language (when `PREFERENCES.md` already exists, match its existing category names and language—never mix English entries/categories into a Chinese notebook or vice versa; when initializing a fresh notebook, pass `--lang zh` in Chinese chats or `--lang en` in English chats if the OS locale differs).
- After confirmation, run `node "<plugin_root>/scripts/preferences.mjs" add --category "<category>" --text "<one-line preference>" --json`. On `CATEGORY_FULL` (5 items reached), display all 5 existing items and ask which one to merge or replace (`replace --index <1-5>`).

## 5. Cross-Session Handoff & Instant Resume
- **Write handoff (`/noematic-studio handoff` or `/noematic-studio 交接`)**: compose a concise 2k–4k token snapshot per [Handoff Template](templates/handoff.md) and run `node "<plugin_root>/scripts/handoff.mjs" write "<project_dir>" --from-file "<tmp>"` (auto-backs up history and maintains `.git/info/exclude`). **Language rule**: keep only YAML frontmatter keys in English for script parsing; write the document title, all section headings, table headers, `stage`/`next_action` values, and body prose 100% in the user's conversation language (never mix English headings with non-English prose).
- **Instant resume (`/noematic-studio resume [dir]` or `/noematic-studio 恢复 [目录]`)**: read `.agents/noematic-studio/handoff.md` in one `read_file` call and run `node "<plugin_root>/scripts/handoff.mjs" status "<project_dir>"` to check Git `HEAD` drift before resuming.
