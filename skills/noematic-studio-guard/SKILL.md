---
name: noematic-studio-guard
description: Inspect Noematic Studio health, configure guards and model providers, preview standalone global sync, and manage local plugin updates.
---

# Noematic Studio Guard Settings

Use the user's language. Set personal overrides through `config-cli.mjs`, which saves them in `~/.agents/global/guard-config.json`. Inspect before changing settings and apply the requested settings only.

## Diagnose

```text
node "<plugin_root>/scripts/config-cli.mjs" --status
node "<plugin_root>/scripts/config-cli.mjs" --doctor "<project_dir>"
node "<plugin_root>/scripts/contract.mjs" validate "<project_dir>"
node "<plugin_root>/scripts/model-advisor.mjs" status
```

## Configure Guards

- Pre-Work Confirmation Gate and protected paths use separate switches, `--toggle-prework-gate on|off` and `--toggle-protected-paths on|off`. Contract and shell guard switches are `--toggle-contract-guard on|off` and `--toggle-shell-guard on|off`.
- Context budgets use `--toggle-context on|off`, `--set-preset A|B|C`, or `--set-custom <softK> <hardK>`.
- Image settings use `--toggle-image on|off`, `--toggle-cleanup on|off`, `--set-inbox <dir>`, `--init-inbox "<project_dir>"`, and `--set-image-threshold <tokens>`.
- Handoff and integrations use `--toggle-handoff`, `--toggle-accelerate`, `--toggle-contract-inject`, `--toggle-codegraph-auto`, and `--toggle-ponytail-auto`, each with `on|off`, plus `--set-ponytail-mode compact|full`.
- Use `--sync-hooks` when authorized to apply switch changes to installed hook entries.

The gate covers the current user turn. Clarification cards and unmarked hold or adjust choices leave writes locked. Protected paths, forbidden roots, root hygiene, and Git checks apply independently under their own settings. Follow the [Manager protocol](../noematic-studio/SKILL.md#open-the-pre-work-gate) before writing in a contract-enabled project.

## Configure Advisor and Providers

- Use `--list-providers`, `--upsert-provider-file "<provider.json>"`, `--upsert-provider '<json>'`, `--toggle-provider <id> on|off`, and `--remove-provider <id>` for subscriptions, PAYG APIs, and gateways. Prefer file input on Windows PowerShell 5.1. Keep credentials and private endpoints out of provider JSON.
- Subscription settings use `--set-plan <id>=<plan|none>` and `--set-pool-weight <id>=<number|auto>`.
- Use `--set-budget saver|balanced|quality`, `--set-language auto|en|zh`, `--set-currency auto|CNY|USD`, and `--set-fx-rate <number|auto>`.
- Configure refresh TTLs with `--set-ttl authority=3d`, `--set-ttl fx=12h`, and `--set-ttl quota=30m`.

## Maintain Projects and Global Sync

```text
node "<plugin_root>/scripts/verify-queue.mjs" list "<project_dir>"
node "<plugin_root>/scripts/verify-queue.mjs" resolve "<project_dir>" --ids "pv-001"
node "<plugin_root>/scripts/handoff.mjs" pitfall "<project_dir>" --title "..." --symptom "..." --cause "..." --fix "..." [--prevention "..."] [--files "..."]
node "<plugin_root>/scripts/sync-agents.mjs" status
node "<plugin_root>/scripts/sync-agents.mjs" dry-run --targets codex,claude
node "<plugin_root>/scripts/sync-agents.mjs" sync --targets codex,claude
```

Resolve queue entries after verified passes. Global sync installs the standalone `core.mjs`, `i18n.mjs`, `contract.mjs`, `verify-queue.mjs`, `cli-brain.mjs`, and `shell-guard.mjs` under `~/.agents/global/`. Use `sync-agents.mjs add-pitfall "<entry>"` for approved global pitfalls.

From the source repo, preview local installation with `node scripts/install-local.mjs --dry-run`. Use `--force` for an authorized overwrite. See [CLI reference](../../docs/CLI.md) for examples.
