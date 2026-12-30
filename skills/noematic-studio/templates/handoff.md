---
schema: noematic-studio-handoff/v1
project: "<project_name>"
updated_at: "<YYYY-MM-DDTHH:mm:ss+00:00>"
workspace_root: "<absolute_workspace_path>"
target_repo: "<absolute_target_repo_path>"
branch: "<git_branch>"
head: "<git_short_head_hash>"
stage: "<current stage or batch, e.g. Stage 1 completed / Stage 2 ready>"
status: "<paused | in_progress | ready_for_audit | completed>"
next_action: "<single-sentence first action after resuming>"
---

# Noematic Studio Cross-Session Handoff

> **Mandatory Language Rule**: Users open and read `handoff.md` directly. Keep ONLY the YAML frontmatter keys (`schema`, `project`, `updated_at`, `workspace_root`, `target_repo`, `branch`, `head`, `stage`, `status`, `next_action`) in English so `handoff.mjs` can parse them. **Write the document title, all section headings (`## 1.`–`## 7.`), all table headers, `stage` / `next_action` values, and all body prose 100% in the user's current conversation language** (for example, write every heading and sentence in Chinese during a Chinese conversation—never leave English headings mixed with non-English prose).
>
> Designed for instant takeover via a single `read_file` call in a fresh conversation. Keep concise (~2k–4k tokens): record settled decisions, boundaries, and file pointers—never dump raw source code or chat logs.

## 1. Project Coordinates & Hard Boundaries
- **Workspace / Target Repo**: `<path>` (Git branch `<branch>`, `HEAD = <hash>`, working tree `<clean / dirty>`)
- **Hard Restrictions**: `<forbidden directories, no git push without consent, forbidden external actions>`
- **Build Artifacts / Entry Points**: `<absolute paths if applicable>`

## 2. Approved Team & Locked Models
- **Collaboration Mode**: `<Lightweight Subagents / run_workflow / Swarm>`

| Role | Model / CLI Command | Responsibilities & Permissions |
| --- | --- | --- |
| Manager | `<model>` | Planning, deferred low-risk tweaks, dispatch, integration, graph sync |
| Executor | `<model or CLI command>` | Scoped implementation and module unit tests |
| Auditor | `<model or CLI command>` | Strictly read-only, independent evidence-based verdict |

## 3. Milestone Progress & Pause Point
- **Completed**: `<verified batches, key deliverables, audit verdicts, key commits>`
- **Current Pause Point**: `<why paused and current state>`
- **Next Scope**: `<concise list for the next stage>`

## 4. Settled Decisions & User Preferences
- `<Decision 1: final conclusion so the new session never re-asks or reverts it>`
- `<Decision 2>`

## 5. Key Artifacts & Index Pointers (Read On Demand)
- Project Contract: `<project_dir>/.agents/noematic-studio/contract.json`
- Pre-Plan Artifact: `<absolute_path>`
- Design / Prototype Spec: `<absolute_path>`
- CodeGraph Index: `<project_dir>/.codegraph` (status: synced / pending / disabled)
- Project Pitfalls: `<project_dir>/.agents/noematic-studio/PITFALLS.md`

## 6. Deferred Items & Local Environment Traps
- **Pending Piggyback Verifications** (`.agents/noematic-studio/pending-verifications.json`): `<count and brief summary of queued low-risk items awaiting the next formal audit, or none>`
- **Deferred P2 Audit Items (recorded, not blocking)**: `<stage, file:line, summary, and deferral reason>`
- **Remaining Follow-Ups**: `<non-blocking warnings or deferred polish>`
- **Environment Traps**: `<missing CLIs, exact paths, required env vars>`

## 7. Resume Check & First Step (Next Action)
1. Verify `git rev-parse --short HEAD` matches `head` above and `contract.json` is valid; if manual edits occurred in between, inspect them incrementally and preserve user work.
2. `<Explicitly state: stay paused awaiting instructions, or immediately start task X>`
