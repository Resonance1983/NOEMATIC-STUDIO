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

2. **Interactive Setup — Explain While Asking (use `ask_question`; allow skipping with defaults)**:
   - **Golden UX Rule ("Explain While Asking")**: you may keep accurate technical terms (`PAYG`, `API Gateway`, `CodeGraph`, `Image Inbox Guard`, `Architect / Auditor`), but **NEVER drop raw jargon into bare radio/checkbox options without explaining them**. Right before or alongside each question, add a crisp 1-line plain-language explanation of what each term means and what actually happens if the user selects it. Hide internal CLI flags (like `--global-only`) from user-facing option labels, and **dynamically omit** options that do not apply (e.g., do NOT offer cross-agent sync when `detectedExternalAgents` has zero `true` entries).
   - **Question 1 · Scope (Ask First so Project-Only Extras Never Contradict It)**: explain the difference between **global personal config** (`~/.agents/global/`, shared across all your repos: model providers, budget, preferences) and **project setup** (`.agents/noematic-studio/`, adds contract guards & handoff for the current repo). Let the user pick "Global personal config + current project (Recommended)" or "Global personal config only".
   - **Question 2 · Model Providers & API Gateways**: briefly explain subscriptions vs. PAYG (pay-as-you-go per-token API) vs. API Gateways (OpenRouter / LiteLLM / corporate proxy), explicitly reassuring the user that **API keys, tokens, and private URLs are NEVER requested or stored**—only model lists or price multipliers. Let the user pick which providers they use. For subscriptions, also invite them to mention their subscription tier (e.g., `plus`, `pro`, `max`, `ultra`—explaining that tier helps weight larger quota pools accurately so high-tier plans are not throttled prematurely; Codex auto-detects its plan from local quota logs, while Antigravity/Claude tiers can be recorded via `config-cli.mjs --set-plan <id>=<plan>`). If they use a gateway, invite them to paste its model list or price/multiplier table (default `1.0×` if skipped) and save via `config-cli.mjs --upsert-provider-file`.
   - **Question 3 · Budget Strategy** *(keep separate from language/currency; simply note in 1 line that language & currency default to `auto`—following system locale—and can be overridden anytime)*: briefly explain how `balanced` (default) vs. `saver` (cost-effective workhorse models for coding, flagship kept for planning/review) vs. `quality` (top models across all roles) affect recommendations, then let the user choose.
   - **Question 4 · Optional Extras**: explain each applicable extra in plain words right next to the question:
     - **Image Inbox Guard**: keeps screenshots from bloating main-session context by having a lightweight subagent read images dropped into `.agents/noematic-studio/images/`, return text only, and auto-delete the image (disable with `--sync-hooks` for zero hook overhead).
     - **CodeGraph** *(only if initializing the current project)*: builds a local call-chain code graph so agents trace symbols faster in medium/large repos (downloads the indexer on first run; skipped by default for small repos).
     - **Cross-Agent Sync** *(only if `detectedExternalAgents` has at least one `true` entry)*: copies your personal preferences and troubleshooting rules into the detected external CLI configs (`sync-agents.mjs sync --targets <selected>`).
   - **Question 5 · Seed Your Own Personal Preferences (Free-Form, No Preset Checklists)**:
     - Show **3–4 brief concrete examples** across categories (e.g., *"Lead with conclusions and keep tables compact"*, *"Prefer standard library over adding new dependencies"*, *"Dark-mode-first UI with low-frequency settings tucked in modals"*, *"Ask before refactoring unrelated files"*).
     - Invite the user to **write 1–3 of their own cross-project preferences in their own words** (or reply "skip" to leave it empty and let the high-signal trigger capture habits naturally later). Do **NOT** present clickable preset checklists.
     - For any preference the user writes, save each one cleanly via `preferences.mjs add --category "<matching_category>" --text "<concise_item>" --json`.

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
