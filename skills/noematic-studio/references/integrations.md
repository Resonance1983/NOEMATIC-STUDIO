# External Integrations

Inspect optional tool availability during research:

```text
node "<plugin_root>/scripts/upstreams.mjs" prepare --check-only --project "<project_dir>"
node "<plugin_root>/scripts/upstreams.mjs" graph probe "<project_dir>"
```

Run setup that downloads tools or updates a project only within the approved scope. Use native search when an optional tool is unavailable.

## CodeGraph and agy-fast

Use CodeGraph for symbols, callers, and impact analysis. Confirm matches directly in source. When enabled and approved, `upstreams.mjs graph ensure "<project_dir>"` creates or updates the local index and excludes it from Git. By default, a project with fewer than five source files and no index returns `deferred_greenfield`.

```text
node "<plugin_root>/scripts/upstreams.mjs" graph status "<project_dir>"
node "<plugin_root>/scripts/upstreams.mjs" graph explore "<project_dir>" "entry points calling FetchWidget"
```

Check the active session for mounted CodeGraph and `agy-fast` tools. Give each tool the correct project path, including the specific worktree or source subdirectory. See [Acceleration](acceleration.md) for tool selection and hook coverage.

## Ponytail

When enabled, auto-acceleration can inject compact or full minimal-diff guidance into supported subagent briefs. Use `[INJECT-PONYTAIL]` or `[NO-PONYTAIL]` for a specific call. Use `upstreams.mjs ponytail-digest` to include the guidance in an external brief.

## External CLI Dispatch

Use `cli-brain` for local Codex and Claude Code. Verify the probe receipt and any model-routing metadata. Report unverified routing, and preserve locked models and sandboxes.

```text
cli-brain probe --cli codex --project "<project_dir>" --json
cli-brain exec --project "<project_dir>" --prompt-file "<task.md>" --sandbox workspace-write
cli-brain audit --project "<project_dir>" --input "<audit_bundle>"
```

The Manager must get the `▶` Pre-Work Gate confirmation before `exec`. The wrapper uses file handles to feed UTF-8 prompts without PowerShell 5.1 pipes. For a single-turn headless audit, provide a prepared evidence bundle and keep exploration tools off. Interactive auditors independently inspect source. The Manager invokes locked external CLI and read-only MCP audits directly and checks the routing receipt.

## Standalone Global Sync

With user approval, use `sync-agents.mjs` to sync local pitfalls and preferences across Codex, Claude Code, and Gemini CLI. It installs a six-file standalone bundle under `~/.agents/global/` and can attach the shell guard to Claude Code's Bash tool. See the [CLI reference](../../../docs/CLI.md#install-sync-and-diagnostics) for commands and the file list.
