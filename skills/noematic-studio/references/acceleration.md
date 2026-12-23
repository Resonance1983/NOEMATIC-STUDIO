# Acceleration with agy-fast & Guard Hooks

`agy-fast` may be loaded as a plugin or standalone MCP server. Check active session tool signatures at startup (`mcp_agy-fast_fast_<tool>` in eager mode; `agy-fast_fast` under `call_mcp_tool` in lazy mode). Always pass a concise `toolSummary` and explicit `cwd` in eager mode.

| Task | Tool |
| --- | --- |
| Search multiple text/regex/symbol/glob/git queries at once | `batch_search` |
| Inspect outlines of large files or read tiny pinpoint slices | `quick_outline` / `read_slices` |
| Apply approved multi-file or multi-hunk edits owned by current Executor | `apply_edits` |
| Run independent builds, lints, or tests in parallel | `run_checks` |

Use CodeGraph for semantic call chains and impact analysis, and built-in `read_file` for single/small files (`<= 800` lines). Keep pre-planning strictly read-only. Run commands sequentially when they share mutable state.

## Subagent & Swarm Acceleration Paths

- **Built-in subagents (`noematic-studio-*`)**: inherit user plugins/rules (`inheritUser: true`); call mounted `mcp_agy-fast_fast_*` (with `toolSummary` and `cwd`) and parallel `read_file`.
- **Dynamic `define_subagent` roles**: always set `EnableMCPTools: true` so they inherit `agy-fast_fast` and `noematic-studio_codegraph`.
- **Swarm workers or subcontexts without MCP**: Antigravity does not mount MCP/rules into Swarm workers; include `agy-fast` CLI commands in briefs: `agy-fast-mcp --cli <search|outline|slice|edit|check>` (or `node "<plugin>/dist/mcp-server.mjs" --cli ...`; read-only roles limited to `search|outline|slice`).
- **Auditor boundary**: strictly read-only with `commandExecutionPolicy: 'off'`; uses only read-only MCP tools (`batch_search`, `quick_outline`, `read_slices`, `codegraph_explore`) and `read_file`.

## Built-In Guards, Context Budget & Cross-Session Handoff

Noematic Studio ships `hooks.json` + `defaults/guard-config.default.json` (personal overrides live in `~/.agents/global/guard-config.json`; toggle any guard via `/noematic-studio-guard`, initialize projects via `/noematic-studio-init`, and inspect L1/L2/L3 health via `config-cli.mjs --doctor "<project_dir>"`):
- **Live Context Budget Monitor (`PreInvocation` · `context-guard.mjs`)**: main-session only (silent in subagents). Reads the latest `PLANNER_RESPONSE` (`input_tokens + cache_read_tokens`) from `transcript.jsonl` and emits deduplicated `user_markdown` reminders (zero model tokens) at preset thresholds (A `120k/160k`, B default `150k/220k`, C `200k/280k`, or custom), recommending `/compact` or `/noematic-studio handoff` when historical pasted images remain.
- **Project Image Inbox Guard (`PreInvocation` + `PreToolUse/PostToolUse(read_file)` · `context-guard.mjs`)**: created explicitly via `/noematic-studio-init` or `--init-inbox`. Detects new inbox images incrementally, blocks direct main-session image reads so a lightweight `research` subagent returns text only, and optionally auto-deletes inbox images after a successful read (`autoCleanupInbox`).
- **SessionStart Handoff, Contract, Preferences & L1 Health Sniff (`SessionStart` · `handoff.mjs`)**: main-session only. Auto-detects `.agents/noematic-studio/handoff.md` (with Git `HEAD` drift check), `contract.json` summary, `~/.agents/global/PREFERENCES.md` digest, read-only advisor cache freshness, `GLOBAL_PITFALLS.md`, and L1 cross-agent sync drift.
- **Subagent Contract & Ponytail Auto-Injection (`PreToolUse(invoke_subagent)` · `auto-accelerate.mjs`)**: injects locked contract rules, `cli-brain`/`mcp_cli` instructions, CodeGraph hints, and Ponytail minimal-diff rules (`compact` ~180 tokens or `full`, targeting executor/architect/tester and skipping read-only auditor). Supports `[INJECT-PONYTAIL]`, `[NO-PONYTAIL]`, and `[HOST-PREAUDIT-ONLY]`; blocks misrouting external/MCP CLI audits to the shell-disabled auditor subagent.
- **Contract Lane & Write Protection Guard (`PreToolUse(edit_file/write_file/apply_edits/call_mcp_tool)` · `contract-guard.mjs`)**: blocks `forbiddenWriteRoots` and stray root artifacts across all roles; enforces `protectedPaths` confirmation (`ask` by default, higher priority than `ignorePaths`) on the main session while keeping `greenMaxFiles` advisory (`allow` by default) unless tightened in `contract.json`.
- **Shell Pitfall & Git Safety Guard (`PreToolUse(run_command / Bash)` · `shell-guard.mjs` + `cli-brain.mjs`)**: works across both Antigravity and Claude Code; blocks PowerShell stdin pipes to `claude`/`codex`, headless `--permission-mode plan`, unauthorized `git push`, and destructive Git resets.
