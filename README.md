# Noematic Studio v2.0.0

**English** | [简体中文](docs/README.zh-CN.md)

Noematic Studio is a lightweight Google Antigravity plugin for planning changes, choosing models, guarding project writes, and handing work across sessions. Version 2.0.0 ships a clean contract and a unified provider configuration.

## What You Get

- **▶ Pre-Work Confirmation Gate.** In a contract-enabled project, read files, search, consult the model advisor, or ask a read-only agent right away. Before any edit, write-capable subagent launch, or `cli-brain exec`, the Manager gives you a 3–5 line assessment of scope, impact and risk, execution, and verification. It then opens a dedicated `▶` confirmation card.
- **One confirmation per user turn.** Pick `▶ Confirm and start` to unlock the current turn with no extra gate-generated Allow/Deny popups. Pick `Adjust the plan` or `Hold` to leave writes locked. Ordinary clarification cards have no `▶`. A new chat message closes the gate. Protected paths, read-only roots, stray root artifacts, and Git rules are checked independently.
- **Flexible staffing and verification.** The Manager handles bounded work directly after approval and builds a team when needed. Core or high-risk changes receive immediate independent read-only review. Eligible low-risk work can be queued after local checks and reviewed against the latest code during the next formal audit.
- **Model advice with an atomic local cache.** Recommendations weigh capability, quota, and cost for your subscriptions, pay-as-you-go APIs, and gateways. Cached or bundled values keep planning available when live feeds fail.
- **English and Simplified Chinese.** The Manager mirrors your conversation language. CLI and hook language defaults to the system locale. Use `--set-language` and `--set-currency` to override it.
- **Hardened shell guard and standalone global sync.** The shell guard checks unsafe CLI invocation and high-risk Git commands. Optional global sync installs a six-file runtime and shares managed local rules and preferences with Codex, Claude Code, or Gemini CLI.

Preferences, settings, and the advisor cache stay local in `~/.agents/global/`. Provider entries contain model and pricing metadata. Keep API keys, tokens, and private endpoints in their own provider tools. Studio uses local JSON and Markdown with no third-party npm runtime dependencies or resident service.

## Quickstart

1. Install **Node.js 22+**, **Git**, and **Google Antigravity**.
2. Download the release archive. Extract `noematic-studio/` to `%USERPROFILE%\.gemini\config\plugins\` on Windows or `~/.gemini/config/plugins/` on macOS or Linux.
3. In Antigravity, open **Customizations → Installed** and enable **Noematic Studio**.
4. Run `/noematic-studio-init` to preview and set up the project. First-time setup can configure providers, local preferences, and optional tools. Returning users can reuse global settings.

| When you want to | Say or do |
| --- | --- |
| Research or discuss an idea | Ask as usual. Read-only work proceeds immediately. |
| Make a change | Describe the desired result. The Manager checks the scope and shows the `▶` card before work starts. |
| Plan a larger feature | Use `/noematic-studio` and describe the goal. Review the proposed team, ownership, and checks. |
| Resume in a new chat | Use `/noematic-studio handoff` in the old chat and `/noematic-studio resume` in the new chat. The handoff checks Git HEAD drift. |
| Update personal preferences | Use `/noematic-studio-prefs`. The notebook stores up to five items per category. |
| Check or adjust guards, providers, or language | Use `/noematic-studio-guard`. |

## Providers and Optional Tools

Tell the Manager which subscriptions, pay-as-you-go APIs, or gateways you use. For a gateway such as OpenRouter or LiteLLM, give its model list, price table, or multipliers. The advisor weighs remaining quota and effective cost, preferring a healthy subscription route for the same model. The default refresh intervals are 3 days for authority scores, 12 hours for FX, and 30 minutes for quotas.

Optional tools include a local [CodeGraph](https://github.com/colbymchenry/codegraph) index, a screenshot inbox at `.agents/noematic-studio/images/`, [Ponytail](https://github.com/DietrichGebert/ponytail) guidance, and [agy-fast](https://github.com/INK-Q/agy-fast) batch tools when installed. Use the [CLI reference](docs/CLI.md) for setup, guard toggles, sync, and diagnostics.

## FAQ

**Do ordinary questions need confirmation?** Read-only work starts immediately. Projects without a contract use the host's ordinary permissions.

**Can I pick the team or lock role models?** Yes. Adjust the team during planning or lock role models in `.agents/noematic-studio/contract.json`. The Manager reports unavailable locked routes.

**How do I disable Studio?** Disable or remove it in Antigravity under **Customizations → Installed**. Project files and local settings stay available.

## License

[MIT](LICENSE)
