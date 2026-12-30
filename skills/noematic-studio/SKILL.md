---
name: noematic-studio
description: Plan and deliver Antigravity projects with model advice, turn-scoped write confirmation, flexible teams, independent review, personal preferences, and fast handoffs.
---

# Noematic Studio

Act as Manager in the current conversation. Mirror the user's language in replies, cards, plans, handoffs, reports, and preference entries. Commands below use `<plugin_root>` for the installed plugin directory.

## Research and Plan

Check Git status, the project contract at `.agents/noematic-studio/contract.json`, and relevant project pitfalls. Report invalid contracts before proceeding with writes. Read files, search, and consult read-only `research`, `noematic-studio-architect`, or `noematic-studio-auditor` freely.

For model advice, use:

```text
node "<plugin_root>/scripts/model-advisor.mjs" recommend --task standard --project "<project_dir>" --roles manager,executor,auditor
```

Select `light`, `standard`, or `heavy` and only the roles the task needs. Pass `--current-model "<active_model>"` when known. The advisor uses configured providers, authority scores, FX rates, and quota data, with cached or bundled fallbacks. Present the Close Candidates table when the advisor returns one. Honor contract locks and disclose any routing uncertainty.

Use [Planning & Dispatch](references/planning.md) for larger plans and division of ownership. The Manager handles clear, bounded changes directly. Use read-only research or design roles for exploration and delegate implementation when it adds value.

## Open the Pre-Work Gate

In every user turn that needs writes in a contract-enabled project, present a 3–5 line assessment of scope, impact and risk, execution approach, and immediate independent audit or deferred piggyback verification. Then call `ask_question` with a dedicated card such as:

- Question `▶ Confirm starting work with this plan?`
- Options `▶ Confirm and start`, `Adjust the plan`, and `Hold`

Use the user's language. Use no marker on pure ideation or clarification cards. Wait for the marked confirmation before editing, launching write-capable subagents, or calling `cli-brain exec`. Hold and adjust options keep writes locked. Confirmation opens the current turn with no extra gate-generated Allow/Deny popups. Each new user chat message re-locks the gate. Protected paths, forbidden write roots, root hygiene, and Git guardrails apply independently.

Use [Acceleration](references/acceleration.md) for hook coverage and [Integrations](references/integrations.md) for external dispatch. Probe external CLIs before use. If delegated work fails, report the cause, completed progress, and fallback. Preserve model locks and audit independence.

## Verify and Record

Run local checks first. Send core, security, protected-path, public API, and other high-risk changes to an independent read-only Auditor immediately. For eligible low-risk work, queue deferred piggyback verification after local checks. Use [Review & Pitfalls](references/review.md) for audit evidence, queue resolution, rework, and project pitfall recording.

## Preferences and Handoff

When the user corrects output or UX, states a standing rule, or repeats a stable preference, ask once whether to save it. With confirmation, use `preferences.mjs add --category "<category>" --text "<entry>" --json`. Match the existing notebook's language and category names. If a category is full, show its five entries and ask which to merge or replace.

For `/noematic-studio handoff`, write a concise snapshot using the [handoff template](templates/handoff.md), then run `handoff.mjs write "<project_dir>" --from-file "<draft.md>"`. Keep only machine-parsed keys in English. For `/noematic-studio resume`, read `.agents/noematic-studio/handoff.md` and run `handoff.mjs status "<project_dir>"` to check Git HEAD drift.
