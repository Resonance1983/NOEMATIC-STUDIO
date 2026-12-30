---
name: noematic-studio-init
description: Preview and initialize Noematic Studio v2 project contracts, personal settings, providers, and optional integrations.
---

# Noematic Studio Onboarding

Explain each choice in the user's language. Start with a read-only preview:

```text
node "<plugin_root>/scripts/init-project.mjs" "<project_dir>" --dry-run
```

Read `onboarding.globalConfigured`, existing project state, and available integrations. If a contract exists, validate it and surface any errors. Setup preserves existing contracts.

## Choose Setup

For first-time users or a requested walkthrough, ask plain-language questions without `▶`. Let users skip optional settings.

1. Explain global settings in `~/.agents/global/` and project settings in `.agents/noematic-studio/`. Let the user choose global-only setup or both.
2. Ask which subscriptions, pay-as-you-go APIs, or API gateways to include. Collect model lists, subscription tiers, or prices and multipliers. Keep API keys, tokens, and private URLs out of the questionnaire and config.
3. Ask for a budget preference. Explain `balanced`, `saver`, and `quality` in terms of model choice and cost. Language and currency follow the locale by default.
4. Offer applicable extras, such as CodeGraph for project code search, a screenshot inbox, and rule sync for detected agents.
5. Invite users to write one to three reusable preferences in their own words. Save confirmed entries through `preferences.mjs` in the notebook's language.

For returning users, reuse global settings and summarize them in one line. Ask only about unresolved project choices. A direct request to initialize a project without a contract can use the default setup.

## Confirm and Apply

Explain that the v2 contract opens a Pre-Work Confirmation Gate. Reads, search, model advice, and read-only agents stay available before work starts. The Manager sizes the team for each task and chooses immediate independent audit or deferred piggyback verification after local checks for eligible low-risk work.

Before writing in a contract-enabled project, the Manager must present a 3–5 line assessment of scope, impact and risk, execution approach, and verification strategy. Then call `ask_question` with a dedicated card such as `▶ Confirm starting work with this plan?` and options `▶ Confirm and start`, `Adjust the plan`, and `Hold`, translated to the user's language. Wait for the marked confirmation before editing, launching write-capable subagents, or running `cli-brain exec`. Pure ideation and clarification cards never use the marker. Hold and adjust leave writes locked. Confirmation opens the current user turn with no extra gate-generated Allow/Deny popups. A new user chat message re-locks it. Protected paths, read-only roots, root hygiene, and Git rules are independent.

Run `init-project.mjs "<project_dir>"` for default project setup. Use `--with-graph` for approved indexing, `--global-only` for personal setup, or `--no-global` to skip personal bootstrap. Apply agreed provider settings through `config-cli.mjs --upsert-provider-file`, and run global sync only when selected.

Verify with `config-cli.mjs --doctor "<project_dir>"` and report results. Point users to `/noematic-studio` for planning and handoffs, `/noematic-studio-prefs` for preferences, and `/noematic-studio-guard` for settings.
