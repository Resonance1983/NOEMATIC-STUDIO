# Noematic Studio v2.0.0 CLI Reference

Commands use `<plugin_root>` for the installed plugin folder, typically `~/.gemini/config/plugins/noematic-studio`. Personal overrides live in `~/.agents/global/guard-config.json`. Run setup, sync, and other commands that write only after the corresponding approval.

## Install, Sync, and Diagnostics

```text
node scripts/install-local.mjs --dry-run
node scripts/install-local.mjs --force
node "<plugin_root>/scripts/sync-agents.mjs" status
node "<plugin_root>/scripts/sync-agents.mjs" dry-run --targets codex,claude
node "<plugin_root>/scripts/sync-agents.mjs" sync --targets codex,claude
node "<plugin_root>/scripts/init-project.mjs" "<project_dir>" --dry-run
node "<plugin_root>/scripts/init-project.mjs" "<project_dir>"
node "<plugin_root>/scripts/config-cli.mjs" --doctor "<project_dir>"
```

Global sync updates managed preference and pitfall blocks for selected agents. The six-file standalone runtime under `~/.agents/global/` contains `core.mjs`, `i18n.mjs`, `contract.mjs`, `verify-queue.mjs`, `cli-brain.mjs`, and `shell-guard.mjs`. It can attach the shell guard to Claude Code's Bash hook and installs `cli-brain` launchers. Use `--targets gemini` to select Gemini CLI explicitly.

Project setup supports `--with-graph`, `--graph-dir "<subdir>"`, `--skip-prepare`, `--skip-contract`, `--no-global`, and `--global-only`. Use these commands to inspect or initialize a contract:

```text
node "<plugin_root>/scripts/contract.mjs" show "<project_dir>"
node "<plugin_root>/scripts/contract.mjs" validate "<project_dir>"
node "<plugin_root>/scripts/contract.mjs" init "<project_dir>"
```

## Pre-Work Gate and Other Guards

Before a contract-enabled project write, the Manager presents a 3–5 line assessment and opens a dedicated `▶` confirmation card. Mark both the question and confirm option. Keep adjust, hold, and clarification unmarked. Confirmation covers the current user turn and adds no gate-generated Allow/Deny popup. A new user message closes the gate. Protected paths, forbidden roots, root hygiene, and Git restrictions keep their own checks.

```text
node "<plugin_root>/scripts/config-cli.mjs" --status
node "<plugin_root>/scripts/config-cli.mjs" --help
node "<plugin_root>/scripts/config-cli.mjs" --toggle-prework-gate on
node "<plugin_root>/scripts/config-cli.mjs" --toggle-protected-paths on
node "<plugin_root>/scripts/config-cli.mjs" --toggle-contract-guard on --toggle-shell-guard on
node "<plugin_root>/scripts/config-cli.mjs" --set-preset B
node "<plugin_root>/scripts/config-cli.mjs" --set-custom 140k 200k
node "<plugin_root>/scripts/config-cli.mjs" --init-inbox "<project_dir>"
node "<plugin_root>/scripts/config-cli.mjs" --toggle-image off --sync-hooks
```

Other `on|off` switches include `--toggle-context`, `--toggle-cleanup`, `--toggle-handoff`, `--toggle-accelerate`, `--toggle-contract-inject`, `--toggle-codegraph-auto`, and `--toggle-ponytail-auto`. Tune the inbox with `--set-inbox <dir>` and `--set-image-threshold <tokens>`, and use `--set-ponytail-mode compact|full` for injected guidance. Use `--sync-hooks` to apply changes to installed hook entries.

## Model Advisor and Providers

```text
node "<plugin_root>/scripts/model-advisor.mjs" status
node "<plugin_root>/scripts/model-advisor.mjs" recommend --task standard --project "<project_dir>" --roles manager,executor,auditor --current-model "<active_model>"
node "<plugin_root>/scripts/config-cli.mjs" --set-budget saver --set-language auto --set-currency auto --set-fx-rate auto
node "<plugin_root>/scripts/config-cli.mjs" --set-ttl authority=3d --set-ttl fx=12h --set-ttl quota=30m
node "<plugin_root>/scripts/config-cli.mjs" --set-plan antigravity=ultra --set-pool-weight antigravity-claude=0.8
```

Use `--task light|standard|heavy` and a comma-separated `--roles` list. Custom roles accept `name:archetype`, such as `gameplay-researcher:researcher`. Use `--refresh` for all caches or `--refresh-authority`, `--refresh-fx`, or `--refresh-quotas` individually. `--lang auto|en|zh` and `--currency auto|CNY|USD` control a single recommendation. In auto mode, Chinese uses CNY and English uses USD. TTLs accept minutes, hours, or days with `m`, `h`, or `d`.

Configure subscriptions, PAYG APIs, and gateways through `advisor.providers[]`. Use `kind` values `subscription`, `payg`, or `relay` for a gateway. A gateway entry can include `allowModels`, `multipliers`, `pricing`, and `aliases`. Provide only non-secret metadata.

Example `provider.json`:

```json
{
  "id": "openrouter",
  "name": "OpenRouter",
  "kind": "relay",
  "allowModels": ["gpt-6.2-sol"],
  "multiplier": 1,
  "aliases": { "gpt-6.2-sol": "openai/gpt-6.2-sol" }
}
```

```text
node "<plugin_root>/scripts/config-cli.mjs" --upsert-provider-file "provider.json"
node "<plugin_root>/scripts/config-cli.mjs" --list-providers
node "<plugin_root>/scripts/config-cli.mjs" --toggle-provider openrouter off
node "<plugin_root>/scripts/config-cli.mjs" --remove-provider openrouter
```

Use `--upsert-provider '<json>'` for inline JSON where shell quoting is reliable. Prefer a file on Windows PowerShell 5.1.

## Handoffs, Pitfalls, and Review

```text
node "<plugin_root>/scripts/handoff.mjs" status "<project_dir>"
node "<plugin_root>/scripts/handoff.mjs" write "<project_dir>" --from-file "<handoff.md>"
node "<plugin_root>/scripts/handoff.mjs" pitfall "<project_dir>" --title "..." --symptom "..." --cause "..." --fix "..." [--prevention "..."] [--files "..."]
node "<plugin_root>/scripts/sync-agents.mjs" add-pitfall "<global pitfall>"
node "<plugin_root>/scripts/preferences.mjs" list
node "<plugin_root>/scripts/preferences.mjs" validate
```

For eligible low-risk work that passed local checks, queue an item for the next formal audit. Use `--from-file "<item.json>"` if needed for quoting. Resolve only items the Auditor verified.

```text
node "<plugin_root>/scripts/verify-queue.mjs" add "<project_dir>" --summary "Fix navbar alignment" --files "src/Navbar.css" --risk "Check narrow screens"
node "<plugin_root>/scripts/verify-queue.mjs" list "<project_dir>"
node "<plugin_root>/scripts/verify-queue.mjs" prompt "<project_dir>"
node "<plugin_root>/scripts/verify-queue.mjs" resolve "<project_dir>" --ids "pv-001"
```

## Testing and Packaging

Run the deterministic tests in both locales. In Windows PowerShell:

```powershell
$env:NOEMATIC_LANG = 'en'
node --test 'tests/*.test.mjs'
$env:NOEMATIC_LANG = 'zh'
node --test 'tests/*.test.mjs'
node scripts/package-plugin.mjs
```

Packaging creates the release archive and `SHA256SUMS.txt` under `dist/`.
