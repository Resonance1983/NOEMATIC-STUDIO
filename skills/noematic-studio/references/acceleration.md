# Acceleration & Guard Hooks

Check which tools are mounted in the current session. Use `read_file` and native search for direct source checks. When available, use CodeGraph for call chains and `agy-fast` for batched search, outlines, or small source slices. Run independent checks in parallel only when they share no mutable state.

| Task | Optional tool |
| --- | --- |
| Batched text, symbol, path, or Git search | `batch_search` |
| Inspect outlines or targeted slices | `quick_outline`, `read_slices` |
| Apply approved edits within assigned paths | `apply_edits` |
| Run independent builds, lints, or tests | `run_checks` |

## Pre-Work Confirmation Gate

Reads, search, model advice, and read-only `research`, `noematic-studio-architect`, and `noematic-studio-auditor` can start immediately. Choose team size to fit the work. Handle bounded work directly as Manager and delegate where that helps. Decide whether to audit immediately or queue eligible low-risk work for [piggyback verification](review.md#deferred-piggyback-verification) after local checks.

Before editing, launching write-capable subagents, or running `cli-brain exec` in a contract-enabled project, the Manager must give a 3–5 line assessment covering scope, impact and risk, execution approach, and verification. Then call `ask_question` once with a question such as `▶ Confirm starting work with this plan?`, a `▶ Confirm and start` option, and unmarked `Adjust the plan` and `Hold` options. Match the user's language. Never use the marker on pure ideation or clarification cards.

Wait for the marked confirmation. Hold or adjust selections keep writes locked. Approval opens the current user turn with no extra gate-generated Allow/Deny popups. A new `▶` card or user chat message closes the gate again. Unmarked clarification cards leave approval as it stands.

## Hook Coverage

- **`contract-guard.mjs`** checks Antigravity direct edits and supported MCP edits. It checks forbidden write roots first, then stray root `handoff.md` or `PITFALLS.md` files. For Manager edits it checks the Pre-Work Gate across the batch, then applies the strictest protected-path decision across the batch. The gate ignores `.agents/**` by default, and protected-path rules still apply there.
- **`auto-accelerate.mjs`** checks write-capable subagent dispatch when `preWorkGate.guardSubagents` is enabled. It can add contract rules, CodeGraph hints, and Ponytail guidance. Approved delegates work within their assigned boundaries. Auditor briefs can include pending verification items.
- **`shell-guard.mjs`** checks Antigravity `cli-brain exec` dispatch when subagent guarding is enabled. It also checks hazardous Git commands and unsafe headless CLI forms. The standalone Claude Code Bash hook applies shell and Git rules.
- Gate enforcement uses the host-provided Antigravity transcript. If it is unavailable, the Manager still follows the confirmation protocol and reports the coverage limit. Host permissions and independent contract boundaries still apply.

The context budget hook gives main-session reminders. The optional image inbox routes screenshots to a lightweight reader and can clean up the image after a successful read. Session start surfaces handoff drift, contract, preference, and local sync information. Use `config-cli.mjs --doctor "<project_dir>"` to inspect configuration.

For optional tool setup and external dispatch, see [Integrations](integrations.md).
