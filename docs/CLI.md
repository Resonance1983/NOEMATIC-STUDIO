# CLI & Advanced Configuration Reference

For everyday use, simply use slash commands (`/noematic-studio`, `/noematic-studio-init`, `/noematic-studio-prefs`, `/noematic-studio-guard`) or natural conversation. This reference is for terminal-first users and automation scripts.

All commands assume `<plugin_root>` is your installed plugin path (typically `~/.gemini/config/plugins/noematic-studio`). Personal overrides are stored incrementally in `~/.agents/global/guard-config.json` without modifying the plugin directory.

Configuration and diagnostics use `scripts/config-cli.mjs` (`scripts/context-guard.mjs` remains backward-compatible).

---

## 1. Install, Sync & Doctor

```bash
# Install or update locally from the source repo (add --dry-run to preview)
node scripts/install-local.mjs --force

# Preview or sync L1 cross-agent layer (defaults to detected agents; use --targets to scope)
node "<plugin_root>/scripts/sync-agents.mjs" dry-run
node "<plugin_root>/scripts/sync-agents.mjs" sync --targets codex,claude

# Initialize a project directory & default contract (--dry-run previews onboarding snapshot;
# --global-only initializes only ~/.agents/global/; --with-graph builds CodeGraph)
node "<plugin_root>/scripts/init-project.mjs" "<abs_project_path>" --dry-run
node "<plugin_root>/scripts/init-project.mjs" "<abs_project_path>"

# Full L1 / L2 / L3 doctor report (includes Core / Extras summary)
node "<plugin_root>/scripts/config-cli.mjs" --doctor "<abs_project_path>"
```

---

## 2. Model Advisor, Language/Currency & Custom TTLs

```bash
# Inspect authority scores, FX rate, provider routes, and TTL cache status
node "<plugin_root>/scripts/model-advisor.mjs" status

# Generate role & model recommendations (emits Close Candidates table when >=3 models are within <=1.0 pt of #1)
# --task: light (defaults to manager only) | standard (manager,executor,auditor) | heavy (full team)
# --budget: saver | balanced | quality
# --roles: comma-separated roles, including custom archetypes (researcher, designer, or customRole:archetype)
# --current-model: active host chat model for Manager current-chat affinity (+3.5 default)
# Optional: --currency auto|CNY|USD --lang auto|en|zh --frontend --tester --refresh --refresh-quotas --refresh-authority --refresh-fx --json
node "<plugin_root>/scripts/model-advisor.mjs" recommend --task standard --project "<project_dir>" --current-model "Gemini Neon (High)"
node "<plugin_root>/scripts/model-advisor.mjs" recommend --task standard --roles "manager,gameplay-researcher:researcher,systems-designer:designer"

# Declare subscription tier or custom pool weight (e.g., free|starter|plus|edu|pro|team|business|max|ultra|enterprise|none)
node "<plugin_root>/scripts/config-cli.mjs" --set-plan antigravity=ultra --set-pool-weight antigravity-claude=0.8

# Budget mode, display language, currency & FX rate
# language=auto follows system locale (or NOEMATIC_LANG=en|zh); currency=auto resolves to USD (en) / CNY (zh)
node "<plugin_root>/scripts/config-cli.mjs" --set-budget saver --set-language auto --set-currency auto --set-fx-rate auto

# Customize refresh TTLs (defaults: authority=3d / fx=12h / quota=30m; units: m / h / d)
node "<plugin_root>/scripts/config-cli.mjs" --set-ttl authority=3d --set-ttl fx=12h --set-ttl quota=30m
```

---

## 3. Unified Provider Configuration (Subscriptions / PAYG / API Gateways)

The shared catalog (`defaults/authority-models.json`) stores only objective 7-dimension scores and official list prices. Your personal subscriptions, PAYG APIs, and custom gateways (OpenRouter, LiteLLM, corporate proxies) live in `~/.agents/global/guard-config.json` under `advisor.providers[]` (strict whitelist—unconfigured vendors never enter recommendations). Only non-secret fields `{ id, name, kind, enabled, quotaHost, allowModels, multiplier, multipliers, pricing, aliases }` are kept; `apiKey`, `token`, `baseUrl`, `url`, and `headers` are stripped automatically.

```bash
# Quick channel billing switch (updates providers[] underneath)
node "<plugin_root>/scripts/config-cli.mjs" --set-channel antigravity=payg --set-channel claude=disabled

# Example: register a custom API gateway with multipliers, direct pricing override, and model alias
cat <<'EOF' > provider-openrouter.json
{
  "id": "openrouter",
  "name": "OpenRouter",
  "kind": "relay",
  "allowModels": ["claude-sonnet-5-5", "gpt-6.2-sol", "deepseek-v4.1-flash"],
  "multipliers": { "anthropic": 1.0, "default": 1.0 },
  "pricing": { "claude-sonnet-5-5": { "input": 3, "output": 15, "currency": "USD" } },
  "aliases": { "claude-sonnet-5-5": "anthropic/claude-sonnet-5.5" }
}
EOF
node "<plugin_root>/scripts/config-cli.mjs" --upsert-provider-file provider-openrouter.json

# List, toggle, or remove providers (legacy --list-relays / --toggle-relay / --remove-relay still supported)
node "<plugin_root>/scripts/config-cli.mjs" --list-providers
node "<plugin_root>/scripts/config-cli.mjs" --toggle-provider openrouter off
node "<plugin_root>/scripts/config-cli.mjs" --remove-provider openrouter
```

---

## 4. Personal Preferences & Guard Switches

```bash
# Personal preference notebook (~/.agents/global/PREFERENCES.md)
node "<plugin_root>/scripts/preferences.mjs" list
node "<plugin_root>/scripts/preferences.mjs" validate
node "<plugin_root>/scripts/preferences.mjs" add --category "Communication & Reporting Style" --text "Lead with conclusions and keep tables compact"

# Context budget presets (A Saver / B Balanced / C Relaxed / custom)
node "<plugin_root>/scripts/config-cli.mjs" --set-preset B
node "<plugin_root>/scripts/config-cli.mjs" --set-custom 140k 200k

# Toggle individual guards (on | off); add --sync-hooks to update installed hooks.json for zero overhead when off
node "<plugin_root>/scripts/config-cli.mjs" --toggle-context on --toggle-image on --toggle-cleanup on --toggle-shell-guard on
node "<plugin_root>/scripts/config-cli.mjs" --toggle-image off --sync-hooks

# Show all flags (localized via NOEMATIC_LANG / language config)
node "<plugin_root>/scripts/config-cli.mjs" --help
```

---

## 5. Deferred Piggyback Verification Queue (`verify-queue.mjs`)

```bash
# Queue a small/medium low-risk change for automatic piggyback verification in the next formal audit
# (On Windows PowerShell 5.1, prefer --from-file "<item.json>")
node "<plugin_root>/scripts/verify-queue.mjs" add "<project_dir>" --summary "Fix navbar button alignment" --files "src/Navbar.css" --risk "Check narrow viewport and dark mode"

# Inspect queued items or preview the auto-attached audit block
node "<plugin_root>/scripts/verify-queue.mjs" list "<project_dir>"
node "<plugin_root>/scripts/verify-queue.mjs" prompt "<project_dir>"

# Clear verified items after the next formal audit passes
node "<plugin_root>/scripts/verify-queue.mjs" resolve "<project_dir>" --ids "pv-001"
node "<plugin_root>/scripts/verify-queue.mjs" clear "<project_dir>"
```

---

## 6. Testing & Packaging

```bash
# Run deterministic test suite under both English and Chinese locales (zero network, isolated temp dirs)
NOEMATIC_LANG=en node --test tests/*.test.mjs
NOEMATIC_LANG=zh node --test tests/*.test.mjs

# Build clean release zip and SHA256SUMS.txt into dist/
node scripts/package-plugin.mjs
```
