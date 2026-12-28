# Noematic Studio

**English** | [简体中文](docs/README.zh-CN.md)

**A lightweight multi-agent engineering workflow plugin for Google Antigravity.**

Combines capability- and cost-aware model selection, a cross-project personal preference notebook, contract-guarded execution, independent read-only auditing, and instant cross-session handoff in a zero-dependency local plugin with no background daemon.

> Works naturally in **any language**: agents mirror your conversation language automatically, and CLI/hook output auto-localizes between English (`USD`) and Chinese (`CNY`) based on your system locale (or explicit override).

---

## Core vs. Optional Extras

Noematic Studio is split into two clean layers so it stays fast, predictable, and never hijacks casual chats:

### Core (Zero External Dependencies · Ready Out of the Box)
- **Model Advisor & Smart Role Planning**: combines authority capability scores, task complexity, subscription plan durability (`plus`/`pro`/`max`/`ultra` pool weighting), current-chat Manager affinity (`--current-model`), live subscription quotas (auto-reads local Codex limits, plus Antigravity Gemini & Claude pools when the official `agy` CLI is installed), PAYG API rates, and custom API gateways (OpenRouter, LiteLLM, corporate proxies) to recommend roles—supporting custom role archetypes (`researcher`, `designer`, `customRole:archetype`) and autonomous team sizing (no fixed role template; Manager handles clear bounded tweaks directly).
- **Independent Read-Only Auditing & Deferred Piggyback Verification**: prevents the Auditor from using the same model as the Executor, favoring cross-family independent review against real source files and test evidence. Small/medium low-risk changes that do not justify a standalone audit can be queued via `verify-queue.mjs` (`.agents/noematic-studio/pending-verifications.json`) and are automatically piggybacked onto the next formal audit against the latest code state.
- **Cross-Project Personal Preference Notebook**: maintains a clean local Markdown notebook (`~/.agents/global/PREFERENCES.md`, 3–5 categories × max 5 items each) with high-signal trigger reminders whenever you correct AI style or state a recurring rule—shared across projects without bloating context.
- **Contract Guards & Fast Cross-Session Handoff**: zero friction in casual chats; protects forbidden directories, sensitive files, and destructive Git commands once initialized; switch to a fresh conversation anytime with `/noematic-studio handoff` and `/noematic-studio resume`.

### Optional Extras (Opt-In · Isolated from Upstream Churn)
- **CodeGraph Local Code Graph**: semantic call-chain exploration for medium/large repos (auto-init off by default; opt in via `/noematic-studio-init`).
- **Image Inbox Guard**: drop screenshots into `.agents/noematic-studio/images/` so a lightweight subagent reads them and returns text only, then auto-cleans the image; disable anytime with `--sync-hooks` for zero hook overhead.
- **Cross-Agent Rule Sync**: selectively sync your personal preferences and OS pitfalls to locally installed Codex CLI, Claude Code, or Gemini CLI.
- **Privacy by Design**: personal preferences, budgets, and gateway multipliers stay in `~/.agents/global/`. No cloud backend, no chat scraping, and API keys / tokens / private URLs are stripped and never persisted.

---

## 3-Minute Quickstart

### Requirements
- **Node.js 22+** and **Git**
- **Google Antigravity**

### Install & Enable
1. Download the latest archive from **Releases** and extract the `noematic-studio/` folder into your Antigravity plugins directory:
   - **Windows**: `C:\Users\<YourUser>\.gemini\config\plugins\noematic-studio`
   - **macOS / Linux**: `~/.gemini/config/plugins/noematic-studio`
2. Open Antigravity **Customizations → Installed** and enable **Noematic Studio** (refresh or restart if it does not appear immediately).
3. Run `/noematic-studio-init` in chat:
   - **First-time user**: a guided walkthrough introduces Core vs. Extras and helps configure subscriptions / PAYG / API gateways, optional CodeGraph, a few of your own preferences in your own words, and the current project;
   - **Returning user on a new project**: silently reuses your global config without repeating onboarding and initializes `.agents/noematic-studio/` in seconds.

---

## Daily Usage

No CLI memorization required—everything works through slash commands or natural conversation:

| Goal | Say in Chat | What Happens |
| :--- | :--- | :--- |
| **Casual chat / small fix** | Ask normally | Zero ceremony, edited and verified directly |
| **Complex feature / refactor** | `/noematic-studio Plan xxx and wait for approval` | Read-only research → role & model recommendation plan → approved execution → independent read-only audit |
| **Manage personal preferences** | `/noematic-studio-prefs` | View, add, merge, or delete entries in `~/.agents/global/PREFERENCES.md` |
| **Long chat → fresh window** | Old chat: `/noematic-studio handoff`<br>New chat: `/noematic-studio resume` | Writes a compact handoff snapshot with history backup; resumes in one read with Git `HEAD` drift check |
| **Inspect screenshots cheaply** | Drop images in `.agents/noematic-studio/images/` | Lightweight subagent reads and returns text only, then cleans up the image |
| **Tune guards, gateways, or TTLs** | `/noematic-studio-guard` | Toggle guards, switch language/currency, configure providers/TTLs, or run an L1/L2/L3 doctor check |

---

## Subscriptions, PAYG & API Gateways (OpenRouter / LiteLLM / Proxies)

Whether you use **official subscriptions**, **pay-as-you-go APIs**, **API gateways** (OpenRouter, LiteLLM, corporate proxies), or a **mix of all three**, just tell the agent in chat:

- **Subscriptions**: works out of the box. Probes local quotas on a 30-minute TTL and factors in subscription tier durability (`plus`/`pro`/`max`/`ultra` via auto-detected Codex plan or `--set-plan` / `--set-pool-weight`); gently throttles expensive workhorses when remaining quota dips below 50%, and steers away below 20% while protecting high-leverage Architect and Auditor roles.
- **PAYG, Language/Currency & FX**: the shared catalog stores only objective 7-dimension capability scores and official list prices for 25 models; unconfigured vendors never enter your candidate pool. Display language and currency default to `auto` (`USD` globally, `CNY` in Chinese locales). Authority scores refresh every 3 days and FX rates every 12 hours by default—both customizable or lockable anytime. When 3+ candidates score within 1.0 point of #1, a full breakdown table is automatically shown.
- **API Gateways / Multiple Proxies**:
  - **Easiest setup**: paste your gateway's model list or price/multiplier table into chat and let the agent save it (defaults to `1.0×` if you skip prices);
  - **Smart routing**: healthy subscriptions always take precedence over extra-spend gateways for the same model, failing over seamlessly to your gateway when subscription quota runs low; across multiple gateways, routes automatically pick the lowest effective cost and display gateway aliases;
  - **Zero secret storage**: only model allowlists, multipliers/prices, and aliases are stored—API keys, tokens, and private URLs are strictly stripped.

> Prefer terminal workflows? See the [CLI & Advanced Configuration Reference](docs/CLI.md).

---

## FAQ

**Q1: Will this plugin nag me with confirmation popups during normal chats or small edits?**
No. Projects without a contract have zero friction. Even with a contract, bounded local tweaks run through the Green Lane directly; prompts only appear when touching explicitly protected files, forbidden directories, or high-risk Git actions like `git push` / `reset --hard`.

**Q2: I don't have official subscriptions—only OpenRouter, LiteLLM, or a corporate proxy. Does it work?**
Yes. Tell the agent which providers you use or paste your gateway's model/price list. Subscription quota probing is skipped automatically, and recommendations optimize strictly around your real gateway pricing and budget mode (`saver` / `balanced` / `quality`).

**Q3: Are my API keys, private gateway URLs, or chat logs ever uploaded or committed to Git?**
Never. There is no cloud service, no chat scraping, and secret fields are stripped on write. Personal preferences and settings stay in `~/.agents/global/`, while project handoffs, image inboxes, and `.codegraph/` are automatically added to `.git/info/exclude`.

**Q4: What if I don't want a 4-role team, or want to lock specific models for a project?**
Team size and model tables are advisory—freely request a 2-role setup (e.g., Manager + Executor) or swap any model. Lock roles in `.agents/noematic-studio/contract.json` anytime to enforce them across `/compact` and new sessions.

**Q5: How do I edit preferences or handle a full category?**
Run `/noematic-studio-prefs` or open `~/.agents/global/PREFERENCES.md` in any text editor. Each category is capped at 5 items to prevent stale bloat; when full, the agent shows all 5 existing items so you can merge or replace one.

**Q6: How do I disable or uninstall it?**
Toggle off or remove **Noematic Studio** under Antigravity **Customizations → Installed**. Your project source code remains untouched.

---

## Credits & Optional Ecosystem Integrations

Noematic Studio has zero third-party npm runtime dependencies and **embeds no third-party plugin source code**. Optional loosely coupled integrations:

- [colbymchenry/codegraph](https://github.com/colbymchenry/codegraph) (MIT): optional local code graph indexing and search.
- [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail) (MIT): optional cached minimal-diff engineering guidance.
- [INK-Q/agy-fast](https://github.com/INK-Q/agy-fast) (MIT): optional fast batched search/edit companion plugin.

## License

Released under the [MIT License](LICENSE).
