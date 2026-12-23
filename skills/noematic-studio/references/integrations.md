# External Integrations

Scripts below live in `<plugin_root>/scripts/upstreams.mjs`. Use `prepare --check-only --project "<abs_project_path>"` during read-only research and pre-planning. Run `prepare --project "<abs_project_path>"` after explicit initialization or launch approval. CodeGraph and Ponytail checks are cached for 24 hours (`--refresh` forces immediate refresh).

```text
node "<plugin_root>/scripts/upstreams.mjs" prepare --check-only --project "<abs_project_path>"
node "<plugin_root>/scripts/upstreams.mjs" read ponytail skills/ponytail/SKILL.md
```

## CodeGraph

- When an index exists, prefer `noematic-studio_codegraph` (`codegraph_explore`) with an explicit absolute project path (separate paths per worktree). Use the graph to trace symbols, call chains, and impact, then confirm directly in source files.
- **Smart Three-State Auto-Init (`graph ensure`)**:
  - `< 5` source files and no `.codegraph/` (greenfield repo) -> returns `deferred_greenfield` to avoid empty indexes.
  - `>= 5` source files and no `.codegraph/` -> runs `init --yes --local-only` and adds `.codegraph/` to `.git/info/exclude`.
  - Existing `.codegraph/` -> ensures `.git/info/exclude` and runs incremental `sync`.
- **Large Repos / Monorepos**: `upstreams.mjs` automatically ignores `node_modules`, `dist`, `build`, `target`, `.vs`, etc. You can target a core source subdirectory directly (`upstreams.mjs graph ensure "<abs_project_path>/packages/<app>"` or `init-project.mjs --with-graph --graph-dir "packages/<app>"`).
- If an index is stale or unavailable, fall back to native search and `read_file` and report graph coverage transparently.

```text
node "<plugin_root>/scripts/upstreams.mjs" graph ensure "<project_or_src_subdir>"
node "<plugin_root>/scripts/upstreams.mjs" graph status "<project_or_src_subdir>"
node "<plugin_root>/scripts/upstreams.mjs" graph init "<project_or_src_subdir>"
node "<plugin_root>/scripts/upstreams.mjs" graph sync "<project_or_src_subdir>"
node "<plugin_root>/scripts/upstreams.mjs" graph explore "<project_or_src_subdir>" "entry points calling FetchWidget"
```

## Ponytail

- **Automatic Subagent Injection**: when `noematic-studio-auto-accelerate` is enabled, `noematic-studio-executor`, `noematic-studio-architect`, and `noematic-studio-tester` automatically receive Ponytail minimal-diff rules (`compact` ~180 tokens or `full`, skipping read-only `noematic-studio-auditor`). Control per-call via `[INJECT-PONYTAIL]` / `[NO-PONYTAIL]` or configure via `/noematic-studio-guard`.
- **External CLI / Swarm Fallback**: run `node "<plugin_root>/scripts/upstreams.mjs" ponytail-digest` to embed the same concise rules in external briefs (falls back to built-in concise rules if upstream cache is absent).

## External CLI Collaboration (Always via `cli-brain`)

When invoking local external CLIs (`claude` / `codex`) for planning, execution, or read-only audit, **never hand-craft PowerShell pipes or `--permission-mode plan`**—always use the `cli-brain` wrapper ([scripts/cli-brain.mjs](../../../scripts/cli-brain.mjs)):

```text
cli-brain probe --cli claude --project "<project_dir>"
cli-brain audit --project "<project_dir>" --input "<audit_bundle>" [--prompt-file "<instructions.md>"] [--output "<out.json>"]
cli-brain exec  --project "<project_dir>" --prompt-file "<task.md>" [--sandbox workspace-write]
```

Four built-in anti-hang invariants (also enforced by `noematic-studio-shell-guard`):
1. **Honest Probe & Contract Check**: `cli-brain probe --json` verifies process health and `OK_PROBE` receipt, checking project contract CLI/model alignment when `--project` is passed. Text probes mark `actualModel: null` and `routingStatus: "unverified"` unless provider metadata confirms routing.
2. **OS File-Descriptor Stdin Feeding**: feeds large UTF-8 prompts via Node `fs.openSync` (unwrapping Windows `codex.cmd` to `node.exe .../codex.js` and detecting full `codex.exe`), avoiding Windows PowerShell 5.1 pipe deadlocks and encoding corruption.
3. **Tool-Free Headless Audit/Probe**: `claude` `audit`/`probe` calls inject `--tools "" --output-format text` so headless reviews never hang on interactive tool prompts or unbounded loops.
4. **Structured Receipts & Timeout Guard**: records invoked CLI, `requestedModel`, routing verification status, exit code, `incomplete` flag on timeout, and elapsed time to `.agents/noematic-studio/last-cli-brain.json`.

## agy-fast

See [Acceleration](acceleration.md) for choosing mounted `agy-fast` tools. Diagnostic states: `enabled` (CLI plugin manifest), `installed` (files present), `mcp-configured` (standalone MCP entry), or `not-detected`. Always rely on the active chat's mounted tool list.

## Public Code Examples

For unfamiliar domains or high-risk architecture decisions, check the current repository first. If external reference is needed, query active, licensed public repositories via:

```text
node "<plugin_root>/scripts/upstreams.mjs" examples "sqlite migration" "Go"
```

Inspect real source code and tests, verify license compatibility, and record permalink commits and applicability notes before adopting ideas. Never execute third-party code without explicit authorization.
