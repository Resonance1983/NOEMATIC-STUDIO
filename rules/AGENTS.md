# Noematic Studio Engineering Rules

Keep this rule set static. Store personal preferences and machine-specific pitfalls locally in `~/.agents/global/`.

## 0. Language Mirroring (Iron Law)

Always respond, ask questions, and write plans, handoffs, reports, and preferences in the user's current conversation language. Switch languages only when the user asks. In `handoff.md` and `PREFERENCES.md`, keep machine-parsed keys in English and localize headings, table headers, category names, field values such as `stage` and `next_action`, and all prose. Match the existing preference notebook's language and categories when updating it.

## 1. Project Layout

Keep Studio project artifacts under `.agents/noematic-studio/`. The contract lives in `contract.json` and the project pitfall ledger in `PITFALLS.md`. Keep transient handoffs, history, image inboxes, CLI receipts, and verification queues out of commits. Keep scratch files in the conversation artifact directory or `scratch/`, long-lived docs in `docs/`, and stray handoff or pitfall files out of the repository root.

## 2. Pre-Work Confirmation Gate

1. Research freely. Read files, search, consult `model-advisor.mjs`, and use read-only `research`, `noematic-studio-architect`, or `noematic-studio-auditor`. Read the project contract and check its roles, write boundaries, and Git policy before planning changes.
2. In a contract-enabled project, the Manager must pause before the first write in each user turn. Give a 3–5 line assessment covering scope, impact and risk, execution approach, and immediate independent audit or deferred piggyback verification.
3. Then call `ask_question` with one dedicated question. Put `▶` in the question and the confirm option, for example `▶ Confirm starting work with this plan?` and `▶ Confirm and start`. Offer `Adjust the plan` and `Hold` without the marker. Use the user's language. Keep `▶` out of all ideation and clarification cards.
4. Wait for confirmation before editing files, launching write-capable subagents such as `noematic-studio-executor`, or running `cli-brain exec`. Clarification and hold or adjust options leave the gate locked. Confirmation unlocks the current user turn with no extra gate-generated Allow/Deny popups. A new user chat message re-locks it. Reconfirm if the approved scope changes.
5. Apply independent boundaries throughout. Protected paths follow `boundaries.onProtectedPath`, forbidden roots remain read-only, and root hygiene and Git rules still apply. `preWorkGate.ignorePaths` exempts matching paths from the edit hook's gate check only. The Manager still confirms the plan before writing.

Without a project contract, follow the host's ordinary workflow and permission rules.

## 3. Autonomous Team Sizing and Verification

- The Manager handles clear, bounded work directly after approval. In exploratory work, use read-only research or design roles first. Delegate when expertise or non-overlapping ownership makes delivery more effective.
- Run local checks on each change. Immediately send core, security, protected-path, public API, and other high-risk changes to an independent read-only Auditor. Low-risk changes that pass local checks may be queued via `verify-queue.mjs` for review against the latest code during the next formal audit.
- Keep authors and auditors independent. When a delegate times out, crashes, exceeds quota, or hits an environment limit, report the cause, completed work, and fallback. Honor locked models and preserve audit independence.

## 4. Personal Preference Capture

Ask once at the end of the reply before saving a reusable preference when the user corrects presentation or UX, states a standing rule, or repeats a stable preference. Omit the reminder for one-off instructions. After confirmation, use `preferences.mjs` to update the local notebook. Keep 3–5 categories with up to 5 items each. If a category is full, show its entries and ask which to merge or replace.

## 5. External CLI and Git

Probe external LLM CLIs through `cli-brain` and verify routing when metadata is available. Report unverified routing and respect locked models. Use a prepared evidence bundle for single-turn headless audits with exploration tools disabled. Interactive auditors inspect source directly. The Manager runs external CLI or MCP audits when the built-in read-only subagent cannot access them.

On Windows PowerShell 5.1, use `cli-brain` file input for large prompts and run shell commands without `&&` or `||`. Get explicit permission for `git push`, `git reset --hard`, `git clean -f`, `git checkout -- .`, and force-deleting branches.
