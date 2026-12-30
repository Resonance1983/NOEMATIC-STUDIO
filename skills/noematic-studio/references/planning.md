# Planning & Dispatch

## Research and Plan

Check the working tree, project contract, local pitfalls, available host tools, and role/model support. Read files, search, run the model advisor, and use read-only research, architect, or auditor roles without opening the write gate. Use `upstreams.mjs graph probe "<project_dir>"` for an optional CodeGraph check. Build or refresh the index only after approval.

For larger work, describe the goal, architecture, risks, and acceptance criteria. Break implementation into stages with deliverables, dependencies, and owners. Give parallel tasks disjoint file ownership and independent checks. Choose internal details during implementation within the approved scope. Use the [Project Pre-Plan & Stage Ledger](../templates/project.md) when the task needs a durable plan.

Ask focused clarification questions in the user's language. Keep `▶` out of the question and every option on ideation or clarification cards.

## Pre-Work Confirmation Gate

In a contract-enabled project, the Manager must present a 3–5 line assessment before any file edit, write-capable subagent launch, or `cli-brain exec`. Cover scope, impact and risk, execution approach, and immediate independent audit or deferred piggyback verification. Then call `ask_question` with one dedicated question in the user's language:

- `▶ Confirm starting work with this plan?`
- `▶ Confirm and start`
- `Adjust the plan`
- `Hold`

Wait for the marked confirmation. Hold or adjust leaves the gate locked. A confirmed card opens the current user turn with no extra gate-generated Allow/Deny popups. A new user chat message re-locks it. Get fresh confirmation for a material change to the approved scope. Protected paths, forbidden write roots, root hygiene, and Git authorization apply independently.

## Autonomous Team Sizing

- **Bounded work**. The Manager implements and runs local checks directly after approval.
- **Exploration**. Use `research`, a read-only architect, or a custom research or design role. Verify tool permissions before using a custom role.
- **Parallel implementation**. Delegate only when it helps delivery. Give each Executor a file list, write boundary, acceptance criteria, and baseline. Specify needed tests and require real outputs.
- **Verification**. Use an independent read-only Auditor for core, protected-path, security, public API, and other high-risk changes. After local checks, eligible low-risk changes can enter [deferred piggyback verification](review.md#deferred-piggyback-verification).

Use `model-advisor.mjs recommend --task <light|standard|heavy> --project "<project_dir>" --roles "<role_list>"` when choosing models. Present the proposed team and any close candidates the advisor returns. Honor locked roles and models. Probe external CLIs through `cli-brain` before dispatch. Report delegation failures, completed progress, and any fallback, and keep the audit independent.

## Repository and Dispatch

Preserve existing changes and use a recoverable baseline for major work. Use branches or worktrees when justified by ownership and integration cost. Get explicit consent for pushes, destructive Git operations, and other irreversible actions. Keep Studio artifacts under `.agents/noematic-studio/` and scratch work out of the repository root.

Brief each delegate on its role, scope, owned paths, contract boundaries, dependencies, expected output, and verification. Integrate the changes and recheck affected criteria. Route locked external CLI or MCP audits from the Manager to the approved read-only runner.
