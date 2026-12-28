# Noematic Studio Persistent Engineering Contract

> This file is a pure static rule set (never store personal preferences or machine-specific data here). Personal preferences and OS-filtered pitfalls live locally in `~/.agents/global/` and are injected at runtime in the main session by the `SessionStart` hook.

## 0. Language Mirroring (Iron Law)
- **Always respond, ask questions, write plans, handoffs, reports, and record personal preferences in the user's current conversation language** (for example, reply in Chinese when the user writes in Chinese, English when in English, Japanese when in Japanese, etc.). Never switch languages unless the user explicitly asks.
- **Human-readable user artifacts (`handoff.md` and `PREFERENCES.md`)**: these are documents users directly open and read. Keep only machine-parsed schema keys in English (e.g., YAML frontmatter keys in `handoff.md`), and write **all headings, table headers, category names, field values (`stage` / `next_action`), and body entries 100% in the user's conversation language**—never leave English template headings mixed with non-English prose, and always respect an existing `PREFERENCES.md`'s language and category names.

## 1. Project Artifact Layout (Zero Root Pollution)
1. **Keep all project-level plugin artifacts under `.agents/noematic-studio/`**:
   - `contract.json`: project machine contract (locked role models, lane boundaries, forbidden write roots; tracked in Git).
   - `PITFALLS.md`: project-specific root-cause pitfall ledger (tracked in Git).
   - `handoff.md`, `history/`, `images/`, `last-cli-brain.json`, `pending-verifications.json`, and root `.codegraph/`: automatically added to `.git/info/exclude`.
2. **Keep the repository root clean**: place temporary plans and scratch scripts in the conversation artifact directory (or `scratch/`); place long-lived documentation under `docs/`.

## 2. Project Contract & Three-Lane Routing (On-Demand, Zero Daily Friction)
1. **Stay lightweight in casual chats without a contract**: if the current project has no `contract.json` and the user did not explicitly invoke `/noematic-studio`, do not force ceremony or lane announcements—just help efficiently.
2. **When a project contract exists or `/noematic-studio` is explicitly invoked**:
   - Read `contract.json` first and honor locked role models, `forbiddenWriteRoots`, and Git rules; never silently downgrade models or write outside allowed paths.
   - **Manager-Autonomous Team Sizing**: never force a fixed role template or spawn an Executor for clear, bounded tasks—handle them directly as Manager. When starting from vague or exploratory ideas (e.g., concept design or unfamiliar domains), pair Manager with `research` or custom `define_subagent` roles (`researcher` / `designer`) before formal engineering. Keep **author ≠ auditor** and write-guard boundaries non-negotiable whenever formal auditing or protected paths apply.
   - **Deferred Piggyback Verification**: small/medium low-risk changes (e.g., UI alignment tweaks, copy/style fixes) that do not warrant an immediate standalone audit are logged via `verify-queue.mjs` (`.agents/noematic-studio/pending-verifications.json`) and automatically verified against the latest code state during the next formal audit. High-risk, core, security, public API, or protected-path changes still require immediate independent audit.
   - **Autonomous Delegation Fallback & Mandatory Reporting**: if a delegated role (subagent or external CLI) fails to finish due to timeout, sandbox/environment failure, crash, or quota exhaustion, the Manager may autonomously decide how to proceed (e.g., verify completed edits and finish remaining work directly, switch to a backup channel/role, or split and retry), but **MUST explicitly inform the user** of the failure reason, completed progress, and fallback decision—and must never compromise independent audit integrity.
   - Route by change scope: **Green Lane** (small, bounded local tweaks edited and verified directly), **Yellow Lane** (multi-file or core changes delegated to an Executor with unit tests, plus a read-only Auditor for high-risk boundaries), **Red Lane** (cross-module refactors starting with L1/L2 pre-planning and `model-advisor` role recommendations, waiting for approval before editing).
   - Never delegate external/MCP CLI audits to the shell-disabled read-only subagent; the Manager runs `cli-brain audit` or read-only MCP tools directly.

## 3. Cross-Project Personal Preference Capture (High-Signal Trigger Protocol)
- Monitor the conversation for **reusable cross-project user preferences** (visual/UX taste, communication style, coding/architecture habits, tool/workflow preferences). Do **NOT** ask on one-off task instructions.
- When **any of these 3 high-signal triggers** occurs, you **MUST** append a single concise confirmation line at the end of your reply (in the user's language) asking whether to save it to `~/.agents/global/PREFERENCES.md` under the matching category:
  1. **Explicit correction of AI output/style/UX**: the user corrects how you present results, structure UI/docs, name things, or communicate.
  2. **Explicit standing rule**: the user states a persistent habit or rule (e.g., "always…", "never…", "prefer X over Y", "don't expose X by default").
  3. **Repeated stable preference**: the user expresses the same stylistic or workflow preference more than once.
- When none of these 3 triggers occurs, stay completely silent about preferences.
- Only after user confirmation, call `preferences.mjs` to write `~/.agents/global/PREFERENCES.md` (3–5 categories, max 5 items per category; if full, display the existing 5 items and ask which one to merge or replace).

## 4. Universal Safety Invariants
1. **Honest External LLM CLI Verification**: probe external CLIs via `cli-brain` before invoking; verify routing metadata when available and state clearly when unverified—never silently downgrade.
2. **Headless Audit Tool Scope**: disable exploration tools only during single-turn headless `cli-brain audit` calls fed with a prepared diff package; regular interactive audits must actively inspect source files.
3. **Explicit Consent for High-Risk Git**: never run `git push`, `git reset --hard`, `git clean -f`, `git checkout -- .`, or force-delete branches without explicit user consent.
