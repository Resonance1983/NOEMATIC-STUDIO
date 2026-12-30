# Engineering Pre-Plan & Stage Ledger

Use the user's conversation language. Scale the plan and team to the work. Keep this ledger in existing project docs or conversation artifacts.

## Pre-Plan

- Goal, scope, architecture, constraints, and final acceptance criteria.
- Stages, dependencies, deliverables, essential roles, and non-overlapping file ownership.
- Risks, environment limitations, verification cost, and Git baseline.
- Open decisions and any read-only plan review findings.

## Pre-Work Confirmation

Summarize scope, impact and risk, execution approach, and immediate audit or deferred piggyback verification in 3–5 lines. Before any write in a contract-enabled project, use one `ask_question` card with a marked question such as `▶ Confirm starting work with this plan?`, a marked `▶ Confirm and start` option, and unmarked `Adjust the plan` and `Hold` options. Use no marker on clarification cards. Wait for the marked option. Each new user chat message re-locks the gate, and independent contract and Git boundaries apply.

Record the plan revision, approved scope, roles and locked models, Git permissions, and the user's confirmation reference. Get fresh approval if scope changes.

## Stage Ledger

| Stage and dependencies | Owners and deliverables | Baseline and target | Acceptance evidence and verdict | Status and next action |
| --- | --- | --- | --- | --- |
| Fill per stage | Authors and independent Auditor, when required | Commit or artifact revision | Required check IDs, results, and evidence links | Pending, failed, or passed |

Assign stable acceptance IDs and identify which checks are required. Record the actual Auditor, authors, assessed revision, and evidence for each check. On resume, verify the current revision and approved scope before planning further work.

Record confirmed project pitfalls with:

```text
node "<plugin_root>/scripts/handoff.mjs" pitfall "<project_dir>" --title "..." --symptom "..." --cause "..." --fix "..." [--prevention "..."] [--files "..."]
```
