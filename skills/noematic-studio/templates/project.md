# Engineering Pre-Plan & Stage Ledger

Reuse existing project docs or conversation artifacts. Scale the number of stages to actual complexity. Write contents in the user's conversation language.

## Pre-Plan

- Engineering goals & scope
- Complexity rating & rationale
- L1: core capabilities, overall architecture, technical constraints, design principles, quality bar, final acceptance criteria
- L2: stages, goals, tasks, dependencies, deliverables, acceptance criteria, required roles
- Team & responsibilities, role/model recommendations & rationale, collaboration mode (Subagents / native workflow / Swarm), parallelism & file ownership
- Key technical risks, verification cost, environment limitations
- Version control status, recommended strategy & rationale, alternatives, parallel collaboration impact
- Deferred L3 items, CodeGraph indexing scope & timing (if enabled)
- Plan audit findings & blocking questions to resolve

## Launch Approval

- Collaboration mode, rationale, and fallback path
- Team table (split rows when models differ; state inheritance source explicitly):

| Role / Group | Count | Responsibilities & Scope | Model / Host Tier | Rationale |
| --- | --- | --- | --- | --- |
| Manager | 1 | Planning, coordination, approval & verification | Current session model | State basis |
| Fill per project | Count | Delivery or audit scope | Model, tier, or inherited | State basis |

- Plan revision or artifact link
- Verbatim user approval or reference message covering team, models, collaboration mode, and launch scope
- Approved boundaries: project scope, roles/models, VCS actions, acceptance criteria, audit rounds, and optional score threshold
- Subsequent major-change approvals and effective revisions

## Stage Ledger

| Stage & Dependencies | Owner & Deliverables | Baseline / Target Revision | Acceptance IDs, Evidence & Verdict | Status & Next Step |
| --- | --- | --- | --- | --- |
| Fill per stage | Authors & independent Auditor | Commit hash or artifact ID | Link checklist, audit JSON, and tests | Failed / Re-review / Passed |

Assign stable IDs to acceptance criteria, mark required vs optional, and state how each is verified. Map approved criteria to [Approved Stage Sample](approved-stage.json) when computing formal verdicts. On resume, verify approval and target revision before continuing.
