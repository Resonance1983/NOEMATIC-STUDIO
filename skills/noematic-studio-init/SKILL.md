---
name: noematic-studio-init
description: Interactive onboarding wizard to learn Noematic Studio and configure providers (subscriptions, PAYG APIs, OpenRouter/LiteLLM/custom API gateways), optional CodeGraph, personal preferences, and cross-agent sync—or fast-init new projects by reusing existing global config.
---

# Noematic Studio Guided Onboarding & One-Click Init

Default plugin scripts directory: `<plugin_root>/scripts/` (core scripts: `init-project.mjs`, `config-cli.mjs`, `preferences.mjs`, `upstreams.mjs`, `sync-agents.mjs`). Always speak and ask questions in the user's conversation language.

## Step 1: One Read-Only Snapshot & Automatic Branching (Required)

Run a zero-side-effect preview on the current project first:
```text
node "<plugin_root>/scripts/init-project.mjs" "<absolute_project_path>" --dry-run
```
Select the branch based on `onboarding.globalConfigured` (and whether the user explicitly asked to re-run onboarding / "重新引导"):

---

## Branch A: First-Time User (`globalConfigured === false` or user asks to re-onboard) -> Full Guided Onboarding

1. **Explain what the plugin does in plain language (2 crisp paragraphs, no jargon dump)**:
   - **Core (zero external dependencies, enabled by default)**:
     - **Smart Model & Role Planning**: combines authority scores, live subscription quotas (Codex, plus Antigravity Gemini & Claude pools when `agy` CLI is installed), PAYG APIs, and custom API gateways (OpenRouter, LiteLLM, corporate proxies) to recommend models and prevent self-auditing;
     - **Cross-Project Personal Preference Notebook**: stored locally at `~/.agents/global/PREFERENCES.md` (3–5 categories × max 5 items per category) so agents remember your communication, coding, and UX habits across projects;
     - **Project Contract Guards & Fast Handoff**: zero friction in casual chat; protects sensitive paths and destructive Git commands once initialized, and lets you switch fresh conversations in seconds via `/noematic-studio handoff` / `resume` (or `交接` / `恢复`).
   - **Optional Extras (opt-in, never required)**:
     - **CodeGraph local code graph** (helpful for medium/large repos to trace call chains; off by default);
     - **Image Inbox Guard** (drop screenshots into `.agents/noematic-studio/images/` so a lightweight subagent reads them without bloating main-session context);
     - **Cross-Agent Rule Sync** (sync personal preferences and OS pitfalls to installed external CLIs like Codex or Claude Code).
   - Briefly summarize detected machine state in 2–3 lines (current providers, detected external agents, current project state).

2. **Interactive Setup (use `ask_question` for choices; allow skipping with defaults)**:
   - **Question 1 · Model Providers, API Gateways & Display**: ask which providers the user uses (Antigravity subscription covering Gemini + Claude pools / Codex subscription / standalone Claude Code / DeepSeek PAYG / **API Gateway or Custom Provider** such as OpenRouter, LiteLLM, or a corporate proxy), display language (`auto` default, or `en` / `zh`), display currency (`auto` default -> `CNY` in Chinese / `USD` globally, or explicit `CNY` / `USD`), and budget mode (`saver` / `balanced` / `quality`). If they use an API gateway, let them paste a price table, multiplier, or model list so you can save it via `config-cli.mjs --upsert-provider-file` (**never persist API keys, tokens, or private URLs**; default to `1.0×` if no prices are provided).
   - **Question 2 · Optional Extras**: ask whether to:
     - Enable/build **CodeGraph** for the current project (note: best for medium/large repos; downloads the indexer on first run);
     - Sync preferences & pitfalls to detected external agents (list only entries marked `true` in `detectedExternalAgents`; run `sync-agents.mjs sync --targets <selected>`);
     - Keep or disable the Image Inbox Guard (if disabled, also run `--sync-hooks` to fully disable its hook).
   - **Question 3 · Seed Your Own Personal Preferences (Free-Form, No Preset Checklists)**:
     - Show **3–4 brief concrete examples** across categories (e.g., *"Reply conclusion-first with compact tables"*, *"Prefer standard library over adding new dependencies"*, *"Dark-mode-first UI with low-frequency settings tucked in modals"*, *"Ask before refactoring unrelated files"*).
     - Invite the user to **write 1–3 of their own cross-project preferences in their own words** (or reply "skip" to leave it empty and let the high-signal trigger capture habits naturally later). Do **NOT** present clickable preset checklists.
     - For any preference the user writes, save each one cleanly via `preferences.mjs add --category "<matching_category>" --text "<concise_item>" --json`.
   - **Question 4 · Scope**: choose "Initialize global personal config + current project (default)" or "Initialize global personal config only (`--global-only`)".

3. **Apply + Health Check + 4-Line Cheat Sheet**:
   - Run `init-project.mjs` (add `--with-graph` if CodeGraph was chosen), `config-cli.mjs`, `preferences.mjs` (if user provided preferences), and `sync-agents.mjs sync --targets ...` if selected;
   - Run `node "<plugin_root>/scripts/config-cli.mjs" --doctor "<absolute_project_path>"` to verify L1/L2/L3 health;
   - End with a 4-line quick-reference card (`/noematic-studio` planning, `/noematic-studio handoff` / `resume`, `/noematic-studio-prefs`, `/noematic-studio-guard`).

---

## Branch B: Returning User on a New Project (`globalConfigured === true` and no re-onboard request) -> Fast Silent Reuse

1. **Never repeat the intro or re-ask global setup**: echo 1 concise summary line of the reused global config (from `onboarding.advisorSummary` and `l1Sync.preferencesCount`, e.g., active providers, gateway count, language/currency, and saved preference count).
2. **Ask at most 1 lightweight project-specific question** (skip and apply immediately if the user already said "just initialize"):
   - Whether to build a **CodeGraph** index for **this project** or configure project-specific `forbiddenWriteRoots` (both skipped by default).
3. **Fast Apply & Doctor Check**:
   - Run `node "<plugin_root>/scripts/init-project.mjs" "<absolute_project_path>"` (idempotently creates `.agents/noematic-studio/`, `.git/info/exclude`, and default `contract.json` without overwriting existing contracts or global settings);
   - Run `node "<plugin_root>/scripts/config-cli.mjs" --doctor "<absolute_project_path>"`, summarize the result, and note that `/noematic-studio-init` with a re-onboard request re-runs the full wizard while `/noematic-studio-guard` adjusts settings anytime.
