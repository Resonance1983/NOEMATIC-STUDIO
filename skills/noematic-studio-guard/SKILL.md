---
name: noematic-studio-guard
description: Configure Noematic Studio guards, context budget thresholds, image inbox, model advisor providers (subscriptions, PAYG, API gateways), language/currency, custom TTLs (default 3d authority / 12h FX / 30m quotas), L1/L2/L3 doctor checks, cross-agent sync, and local plugin updates.
---

# Noematic Studio Guard & Maintenance Settings

All personal overrides are stored locally in `~/.agents/global/guard-config.json` and **never modify the plugin source repository**. Always reply in the user's conversation language.

Use `scripts/config-cli.mjs` for configuration and diagnostics (`scripts/context-guard.mjs` remains backward-compatible).

## Common Operations

1. **Status & Full L1/L2/L3 Doctor Check**:
   - `node "<plugin_root>/scripts/config-cli.mjs" --status`
   - `node "<plugin_root>/scripts/config-cli.mjs" --doctor "<absolute_project_path>"`
   - `node "<plugin_root>/scripts/model-advisor.mjs" status` (read-only view of authority, FX, and quota cache ages)

2. **Toggle Guards & Thresholds**:
   - Context budget: `--set-preset A|B|C` or `--set-custom <softK> <hardK>`, `--toggle-context on|off`
   - Image inbox guard: `--toggle-image on|off`, `--toggle-cleanup on|off`, `--set-image-threshold <tokens>`, `--set-inbox <dir>`
   - Handoff & auto-acceleration: `--toggle-handoff on|off`, `--toggle-accelerate on|off`, `--toggle-codegraph-auto on|off`, `--toggle-ponytail-auto on|off`, `--set-ponytail-mode compact|full`
   - Contract & shell guards: `--toggle-contract-guard on|off`, `--toggle-lane-guard on|off`, `--toggle-shell-guard on|off`
   - Sync installed plugin `hooks.json` switches (disabling a guard eliminates its hook process overhead without editing the source repo): `--sync-hooks`

3. **Model Advisor Providers (`providers[]`), Language/Currency, FX, Budget & Custom TTLs**:
   - Unified provider management (official subscriptions / PAYG APIs / custom API gateways like OpenRouter, LiteLLM, or corporate proxies): extract non-secret fields `{ id, name, kind, allowModels?, multiplier?, multipliers?, pricing?, aliases? }` (**never store API keys, tokens, or private URLs**; supports multipliers or direct per-model `pricing` overrides), then run:
     - Add/update: `node "<plugin_root>/scripts/config-cli.mjs" --upsert-provider-file "<tmp.json>"` (prefer file input on Windows PowerShell 5.1; bash/zsh may use `--upsert-provider '<json>'`)
     - Inspect/toggle/remove: `--list-providers`, `--toggle-provider <id> on|off`, `--remove-provider <id>` (legacy `--set-channel` / `--upsert-relay(-file)` / `--toggle-relay` / `--remove-relay` remain supported)
     - Subscription plan durability & pool weight: `--set-plan <id>=<plan|none>` (e.g., `plus`, `pro`, `max`, `ultra`), `--set-pool-weight <id>=<num|auto>`
   - Budget, display language, currency & FX rate:
     - `--set-budget <saver|balanced|quality>`
     - `--set-language <auto|en|zh>` (`auto` follows system locale)
     - `--set-currency <auto|CNY|USD>` (`auto` resolves to `CNY` in Chinese / `USD` globally)
     - `--set-fx-rate <number|auto>` (locking a number skips FX auto-probe; `auto` restores TTL probing)
   - Custom refresh TTLs: `--set-ttl authority=3d`, `--set-ttl fx=12h`, `--set-ttl quota=30m` (supports `m` / `h` / `d`)
   - Force refresh cache: `node "<plugin_root>/scripts/model-advisor.mjs" recommend --task standard --refresh` (or individual `--refresh-authority` / `--refresh-quotas` / `--refresh-fx`)

4. **Deferred Piggyback Verification Queue (`verify-queue.mjs`)**:
   - Inspect queued low-risk items: `node "<plugin_root>/scripts/verify-queue.mjs" list "<project_dir>" [--json]`
   - Clear passed or all items: `node "<plugin_root>/scripts/verify-queue.mjs" resolve "<project_dir>" --ids "pv-001,pv-002"` (or `clear "<project_dir>"`)

5. **Cross-Agent Sync (Claude Code / Codex / Gemini CLI)**:
   - Preview: `node "<plugin_root>/scripts/sync-agents.mjs" dry-run`
   - Sync: `node "<plugin_root>/scripts/sync-agents.mjs" sync [--targets codex,claude,gemini|all]` (syncs OS-filtered pitfalls and personal preferences without touching plugin source)
   - Add universal environment pitfall: `node "<plugin_root>/scripts/sync-agents.mjs" add-pitfall "<entry>"`

6. **Install or Update Locally from Source Repo**:
   - Preview: `node "<source_repo>/scripts/install-local.mjs" --dry-run`
   - Install/overwrite (auto-backs up previous version to `~/.agents/global/backups/`): `node "<source_repo>/scripts/install-local.mjs" --force`
