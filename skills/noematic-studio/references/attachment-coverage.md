# Attachment 1 Specification Coverage Map

The bundled [Attachment 1 source](../../../docs/adaptive-multi-agent-engineering.txt) preserves the original specification for reference. Active execution follows the entry Skill, subagent definitions, and workflow references below.

| Spec Section | Where Implemented in Plugin |
| --- | --- |
| 1. Core Positioning | [Entry Skill](../SKILL.md): dynamic stages & team sizing, user model control, approval boundaries, final decision authority |
| 2. Harness Adaptation | [Planning & Dispatch](planning.md): checks Skills, roles, parallelism, model selectors, and fallback paths |
| 3. Dynamic Agent Management | [Team Sizing & Dispatch](planning.md#team-sizing-advisory-reference-only): flexible roles, compatible subagents, independent audit; native roles live in `agents/` |
| 4. Pre-Planning & Stage Splitting | [Pre-Planning](planning.md#pre-planning): stage sizing, dependencies, deliverables, acceptance criteria, and ownership |
| 5. Progressive Engineering Planning | [Pre-Planning](planning.md#pre-planning): L1/L2/L3 granularity and approval gates for major changes |
| 6. Engineering Plan Audit | [Pre-Planning](planning.md#pre-planning): plan audit criteria, blocking defects, and deferred L3 details |
| 7. Repository & Version Control | [Repository & Version Control](planning.md#repository--version-control): baseline preservation, stage commits, integration, and explicit consent |
| 8. Pre-Plan Report & User Approval | [Project Pre-Plan & Stage Ledger](../templates/project.md): approval table and recorded consent prior to execution |
| 9. Execution & Dynamic Collaboration | [Antigravity Native Dispatch](planning.md#antigravity-native-dispatch): task boundaries, dependency gating, change approval, and delegation fallback |
| 10. Independent Audit & Quality Gate | [Review, Verdict & Pitfalls](review.md): independent evidence review, 3-tier verdicts, rework convergence, and re-review |
| 11. Engineering Records & Safety | [Planning & Dispatch](planning.md) and [Stage Ledger](../templates/project.md): concise records, resume checks, reviewed revisions, and high-risk consent |
| 12. Final Acceptance | [Final Report](../templates/final-report.md): final audit summary and user sign-off |
| 13. Skill Packaging & Verification | [Entry Skill](../SKILL.md), `plugin.json`, `README.md`, and `docs/CLI.md` |
