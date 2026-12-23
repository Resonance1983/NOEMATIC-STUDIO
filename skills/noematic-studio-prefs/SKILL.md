---
name: noematic-studio-prefs
description: View, add, merge/replace, remove, and validate your local cross-project personal preference notebook (~/.agents/global/PREFERENCES.md, 3–5 categories × max 5 items each).
---

# Noematic Studio Personal Preference Notebook

Manage the plain-text personal preference notebook at `~/.agents/global/PREFERENCES.md` (human-editable anytime, never written to the plugin repo, shared across Antigravity / Codex / Claude Code).

## Mandatory Language Rule
- `PREFERENCES.md` is a human-read personal document. Always interact with the user and write **category names and preference entries 100% in the user's current conversation language**.
- If `~/.agents/global/PREFERENCES.md` already exists, inspect it first (`list --json`) and match its existing category names and language—never insert English entries or duplicate English categories into an existing Chinese notebook (or vice versa).
- When initializing a brand-new notebook whose OS locale differs from the user's conversation language, pass `--lang zh` (in Chinese chats) or `--lang en` (in English chats) so the starter headings and comments match the user's language from line 1.

## Hard Bounds
- **3–5 categories** (4 default categories created in the user's language on first init; expandable up to 5);
- **Strict cap of 5 items per category** (max 25 items total), each kept as a single concise, actionable line.

## Commands (`<plugin_root>/scripts/preferences.mjs`)
1. **List & validate current preferences**:
   - `node "<plugin_root>/scripts/preferences.mjs" list --json`
   - `node "<plugin_root>/scripts/preferences.mjs" validate --json`
2. **Add a preference**:
   - `node "<plugin_root>/scripts/preferences.mjs" add --category "<category>" --text "<one-line preference>" [--lang en|zh] --json`
   - If `code: "CATEGORY_FULL"` is returned: display all 5 `existingItems` (1–5) to the user and ask which one to merge or replace—**never silently overwrite or force a 6th item**.
   - If `code: "MAX_CATEGORIES_REACHED"` is returned: display the 5 existing categories and ask which one fits best.
   - If `code: "DUPLICATE"` is returned: inform the user that a matching preference already exists.
3. **Merge/replace or remove an existing preference**:
   - Replace: `node "<plugin_root>/scripts/preferences.mjs" replace --category "<category>" --index <1-5> --text "<updated preference>" --json`
   - Remove: `node "<plugin_root>/scripts/preferences.mjs" remove --category "<category>" --index <1-5> --json`
4. **Optional cross-agent sync**:
   - If the user also uses Codex / Claude Code, offer to run `node "<plugin_root>/scripts/sync-agents.mjs" sync` to propagate the updated preference block.
