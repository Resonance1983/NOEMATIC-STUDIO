# Review, Verdict & Pitfalls

## Independent Audit

Audit pre-plans, key technical designs, stage deliverables, actual diffs, tests, integration, and final releases. The Auditor inspects actual files, impacted callers, and revision-matched test evidence directly. Blocking findings must specify exact file paths and line numbers (or failing commands), trigger conditions, concrete impact, and fix direction. Re-verify affected criteria whenever code changes. Use [Final Report](../templates/final-report.md) for final handoff.

Manager audit briefs must include: absolute project path, approved acceptance criteria, baseline and target revision, all author identities, complete changed-file list, and readable diff/evidence (for Git repos: `git status --short` and `git diff --stat` covering staged, unstaged, untracked, and committed changes).

- **Independent Search**: when a CodeGraph index exists, the Auditor queries `noematic-studio_codegraph` (`codegraph_explore`) on the project path and verifies call sites with `read_file`. When `agy-fast` is mounted, use read-only `batch_search`, `quick_outline`, and `read_slices`. Never create indexes or write files during audit.
- **Lazy Schema Access**: when MCP tools are lazy-loaded, the Auditor may read only host-specified read-only MCP tool schema JSON files for argument validation; otherwise rely on Manager-provided evidence.
- **Unindexed Repos**: Manager supplies file inventories, search hits (path + line), and baseline diffs before dispatch. Auditor verifies directly with `read_file` and marks unverifiable items `pending` (blocking pass for required criteria).

Executors run module verification (including new deterministic unit tests) first; Tester or Manager runs impact-scoped integration checks. Separate **Tier-1 zero-external-dependency deterministic tests** (runnable anytime) from **Tier-2 live/external-tool integration tests** (tagged, snapshotted, and strictly rolled back in `finally`). Auditors must be independent of both business-code and test-code authors. Review scope includes reuse, architecture/interfaces, normal & error paths, input/type boundaries, test coverage, and **transactional rollback ownership** (cleanup must delete only tracked files/sidecars created by the transaction, never unrelated concurrent files).

Compute formal verdicts via `node "<plugin_root>/scripts/workflow.mjs" verdict "<audit.json>" "<approved-stage.json>"` using [Approved Stage Sample](../templates/approved-stage.json), recording real `auditor` and `authors`:

```json
{
  "stage": "billing-export",
  "revision": "target commit hash or artifact revision",
  "auditor": "auditor-api",
  "authors": ["executor-api"],
  "round": 1,
  "checks": [
    {"id": "AC-1", "required": true, "status": "pass", "evidence": "command and actual output"}
  ],
  "findings": []
}
```

Check statuses are `pass`, `fail`, or `pending`. Finding severities are `blocker`, `major`, or `warning` (with `summary`, `evidence`, `action`). Any missing/failing required check, any evidenced `blocker`/`major`, or a score below approved `minimumScore` yields `FAIL`. Only non-blocking issues yield `PASS WITH WARNINGS`.

**Adversarial Review Convergence Policy (Manager-side ONLY—NEVER expose to Executor or Auditor to loosen review standards)**: honor `manager.adversarialReview` in `contract.json` (defaults: `maxReworkRounds: 2`, `passCriteria: "no_p1_blockers"`, `onExceedMaxReworkRounds: "stop_and_report_user"`, `p2Policy: "record_in_handoff_and_defer"`). Allow at most **2** rework rounds targeting **zero P0/P1 blockers**. During a P1 rework round, the Executor may opportunistically fix same-round P2 findings, but never start a rework round solely for P2. If P0/P1 blockers remain after 2 rework rounds, **stop immediately and report to the user** with shared assumptions, blocking evidence, and options. Any P2 items remaining after passing or closing out must be **recorded in `.agents/noematic-studio/handoff.md`** as deferred follow-ups.

- **External / MCP CLI Audits (`cli-brain audit` / `mcp_cli`)**: when `contract.json` locks `roles.auditor` to `external_cli` (`claude` / `codex`) or `mcp_cli`, do NOT dispatch it to the shell-disabled `noematic-studio-auditor` subagent (`auto-accelerate` blocks this unless marked `[HOST-PREAUDIT-ONLY]`). Instead, Manager compiles the diff/evidence bundle and runs `cli-brain audit --project "<project_dir>" --input "<bundle>"` (verifying `last-cli-brain.json`) or the locked read-only MCP tool directly.

## Deferred Piggyback Verification

- **Immediate Audit vs. Deferred Piggyback**: changes touching high-risk paths, core business logic, security boundaries, `protectedPaths`, or public APIs always require immediate standalone audit. Small/medium low-risk changes that do not justify a standalone audit (e.g., UI alignment tweaks, copy/style fixes, non-critical polish) may be queued instead:
  ```text
  node "<plugin_root>/scripts/verify-queue.mjs" add "<project_dir>" --summary "..." --files "a.js,b.js" --risk "..." --self-check "..."
  ```
  (On Windows PowerShell 5.1, pass `--from-file "<item.json>"` to avoid quoting issues.)
- **Automatic Hook Injection**: items stored in `.agents/noematic-studio/pending-verifications.json` (auto-added to `.git/info/exclude`) are automatically appended (`[Noematic Studio Pending Verifications]`) to the next `noematic-studio-auditor` dispatch (`auto-accelerate`) and `cli-brain audit` invocation (opt out only with `--no-pending-verify`). `SessionStart` surfaces the pending count and nudges once `>= 5` items accumulate.
- **Verification & Resolution**: alongside the main audit, the Auditor inspects the **latest code state** against each queued item's risk focus and emits an explicit `pass` or `issue` verdict per `pv-xxx` ID. Once passed, Manager clears verified entries via `node "<plugin_root>/scripts/verify-queue.mjs" resolve "<project_dir>" --ids "pv-001,pv-002"` (or `--all`).

## Layered Pitfall Ledger (L3 Project vs L1 Global)

Persist reproducible, reusable root causes by scope:

- **L3 Project Business/Architecture Pitfalls (`.agents/noematic-studio/PITFALLS.md`, tracked in Git)**: read relevant entries at startup; record new root causes under stable `domain/topic` keys (`retireKeys` to merge/retire old keys) via `node "<plugin_root>/scripts/workflow.mjs" pitfall "<project_root>" "<record.json>"`.
- **L1 Universal OS / Shell / CLI Pitfalls (`~/.agents/global/GLOBAL_PITFALLS.md`)**: for cross-project environment traps (e.g., PowerShell pipe deadlocks, hanging CLI flags), **ask the user** before persisting via `node "<plugin_root>/scripts/sync-agents.mjs" add-pitfall "<concise rule>"` (auto-syncs to Antigravity, Claude Code, and Codex).

```json
{
  "key": "api/retry-idempotency",
  "rootCause": "Retry path reused a non-idempotent write entry point",
  "prevention": "Add regression test verifying duplicate submissions persist side effects exactly once",
  "evidence": "test name or file:line and audit record"
}
```

Never store credentials, personal user data, or one-off debug logs in pitfall files.
