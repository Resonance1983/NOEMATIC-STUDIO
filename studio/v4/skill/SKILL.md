---
name: noematic-studio
description: Explicit cross-harness project handoff, notes, model selection and structured capture. Invoke with /noematic-studio, $noematic-studio, or 【/NOEMATIC-STUDIO】.
---

# Noematic Studio

Activate only on an explicit Studio request. Ordinary development proceeds without Studio ceremony.

1. Call `studio_resume` with the absolute current project root. If it returns `UNBOUND_PROJECT`, ask for one explicit binding confirmation in the desktop or Core before retrying. Never bind from the working directory automatically.
2. Use `studio_notes` to search this project's notes. Use `studio_note_save` with the current revision (0 for a new note) to save or soft-delete.
3. Use `studio_handoff_save` with the latest parentVersion (0 for the first handoff), goal, concise progress, next step and relative file references. Resolve version conflicts before retrying.
4. Use `studio_models` for evidence-based model scores or the Manager's six-role recommendation. Respect project locks, availability and independent auditing. Never silently substitute a locked model.
5. Use `studio_capture` for structured, explicitly authorized rating evidence or pending preference candidates. Supply stable event IDs, actual model, observed effort (unknown when uncertain), and dimension weights summing to one.

For green-lane changes, follow the project's ordinary workflow. Red-lane changes need L1 architecture, L2 scope and plan approval, and L3 independent read-only acceptance. Observe host permissions, Core hardlines, project contract, stage approval, global guards and user preferences in that order.

Guard levels: H means verified host-native enforcement, C means Core enforcement within Studio operations, S means skill guidance, and U means unsupported or unverified. Never claim native interception without evidence.

Silent projects disable collection. Private projects keep preferences project-only. Respect pause and collection toggles. Send no secrets, raw history or unauthorized information to external services. Phase 1 capture is local only.
