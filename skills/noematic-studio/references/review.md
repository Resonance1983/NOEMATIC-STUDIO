# Review & Pitfalls

## Independent Read-Only Audit

Audit high-risk work immediately, including core changes, security boundaries, protected paths, and public APIs. The Auditor must be independent of code and test authors. Review actual source, callers, diffs, and revision-matched tests. Inspect normal and failure paths, coverage, and ownership of rollback and cleanup.

The Manager provides the project path, baseline and target revisions, authors, acceptance criteria, changed files, and test evidence. Include staged, unstaged, untracked, and committed changes in the inventory as applicable. Run deterministic module checks first and integration checks where the change affects callers. Keep live integration checks isolated and clean up only what they create.

For interactive audits, use read-only file and search tools. Use CodeGraph when an index exists and confirm references in source. For a locked external auditor, the Manager probes and runs `cli-brain audit --project "<project_dir>" --input "<bundle>"` with a prepared evidence bundle. Verify the receipt and disclose unverified model routing. For a locked MCP auditor, the Manager calls the read-only MCP tool directly.

Record the actual Auditor and authors, reviewed revision, and each criterion's `pass`, `fail`, or `pending` status with evidence. For findings, give severity, file and line or failing command, trigger, impact, and fix direction. Pass only when required checks have evidence and the contract's blocking criteria are met. Recheck affected criteria after changes. Use the [Final Report](../templates/final-report.md) for delivery.

The Manager applies `manager.adversarialReview`. The defaults allow two rework rounds for P0/P1 blockers. Stop and report blocking evidence if those rounds are exhausted. Record deferred P2 findings in the project handoff. Keep the review brief focused on evidence and acceptance criteria.

## Deferred Piggyback Verification

After local checks, queue eligible low-risk fixes for review alongside the next formal audit. State the exact risk to check.

```text
node "<plugin_root>/scripts/verify-queue.mjs" add "<project_dir>" --summary "..." --files "a.js,b.js" --risk "..." --self-check "..."
```

Use `--from-file "<item.json>"` for content that is difficult to quote in Windows PowerShell 5.1. The next built-in audit or `cli-brain audit` receives the pending items. The Auditor checks each ID against the latest code and reports `pass` or `issue`. Resolve only verified IDs:

```text
node "<plugin_root>/scripts/verify-queue.mjs" resolve "<project_dir>" --ids "pv-001,pv-002"
```

## Pitfall Ledger

Record reusable project root causes in `.agents/noematic-studio/PITFALLS.md`:

```text
node "<plugin_root>/scripts/handoff.mjs" pitfall "<project_dir>" --title "..." --symptom "..." --cause "..." --fix "..." [--prevention "..."] [--files "..."]
```

Keep entries concise and free of credentials, personal data, and raw logs. Get user approval before recording a cross-project OS, shell, or CLI pitfall through `sync-agents.mjs add-pitfall "<entry>"`.
