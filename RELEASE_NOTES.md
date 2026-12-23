## Noematic Studio v1.4.0

**Global-Ready Bilingual Release + High-Signal Preference Capture + Guided Onboarding UX Polish**

Noematic Studio v1.4.0 opens the plugin cleanly to global users while keeping a seamless native experience for Chinese users—all in a single free, zero-dependency MIT package.

### What's New in v1.4.0
- **Zero-Dependency Bilingual Runtime & `auto` Language / Currency**:
  - Added lightweight zero-dependency **`scripts/i18n.mjs`** with strict priority (`explicit flag/arg > NOEMATIC_LANG > guard-config.json > system locale`).
  - Defaults updated to `advisor.display = { language: "auto", currency: "auto", fxRate: null }`: global English locales automatically render **English + USD**, while Chinese locales automatically render **Chinese + CNY**.
  - Added `--set-language auto|en|zh` and expanded `--set-currency auto|CNY|USD` in `scripts/config-cli.mjs`; localized `model-advisor.mjs`, `quotas.mjs`, `preferences.mjs`, `context-guard.mjs` (still `<= 500` lines with zero top-level local imports), `handoff.mjs`, `init-project.mjs`, `sync-agents.mjs`, and `GLOBAL_PITFALLS.md` without breaking any JSON schemas or existing Chinese preference files.
- **English LLM Instruction Layer with Language Mirroring Iron Law**:
  - Rewrote `rules/AGENTS.md`, `agents/*.md`, `skills/*/SKILL.md`, references, and templates into crisp, high-signal English with an explicit top-level **Language Mirroring** rule so agents always respond, ask questions, write handoffs/reports, and record preferences in the user's conversation language.
  - Preserved both English (`/noematic-studio handoff` / `resume`) and Chinese (`/noematic-studio 交接` / `恢复`) slash command aliases.
- **High-Signal Personal Preference Capture & Explain-While-Asking Onboarding**:
  - Upgraded cross-project preference capture in `rules/AGENTS.md` to **3 concrete high-signal triggers** (explicit correction of AI output/style/UX; explicit standing rule "always/never X"; repeated stable preference across turns) — mandatory 1-line confirmation at reply end when triggered, completely silent otherwise.
  - Refined `/noematic-studio-init` onboarding with **"Explain While Asking"** plain-language guidance alongside technical terms, logical scope-first ordering, automatic hiding of undetected external CLIs, and free-form user preference seeding (3–4 examples, no preset checklists).
- **Global Storefront & Bilingual Documentation**:
  - Localized `plugin.json` description & suggested prompts, rewrote English `README.md` and `docs/CLI.md`, and published the synchronized Chinese guide at `docs/README.zh-CN.md`.
  - Added comprehensive dual-locale unit tests (`tests/i18n.test.mjs`) verified **33/33 PASS** under both `NOEMATIC_LANG=en` and `NOEMATIC_LANG=zh`.

---

### 中文更新摘要（v1.4.0）
- **零依赖双语运行时与 `auto` 语言/币种**：新增 `scripts/i18n.mjs`，默认 `language: "auto"`、`currency: "auto"`（中文环境自动中文 + `CNY`，海外自动英文 + `USD`），支持 `--set-language auto|en|zh` 与 `--set-currency auto|CNY|USD`，且自动保护已有中文 `PREFERENCES.md` 不被覆盖。
- **英文指令层 + 跟随用户语言铁律**：`rules/`、`agents/`、`skills/` 统一为精炼英文并置顶「始终跟随用户对话语言回复与记录」铁律，中文用户全程无障碍使用中文，保留 `/noematic-studio 交接`/`恢复` 别名。
- **个人偏好高信号触发 & 边解释边发问新手引导**：偏好沉淀升级为 3 类高信号触发（纠偏风格 / 声明长期规则 / 反复表达偏好），命中必轻问 1 句、未命中保持静音；`/noematic-studio-init` 升级为边解释术语边点选 + 自由填写 1–3 条个人偏好（无预设勾选）。
- **全球化门面与双语文档**：英文主 `README.md` + `docs/CLI.md`，同步中文文档归档至 `docs/README.zh-CN.md`，`NOEMATIC_LANG=en` 与 `NOEMATIC_LANG=zh` 双环境 33/33 单测全通过。

---

### Install / Upgrade
1. Download `noematic-studio-v1.4.0.zip` below and extract the `noematic-studio/` folder into your Antigravity plugins directory:
   - **Windows**: `C:\Users\<YourUser>\.gemini\config\plugins\noematic-studio`
   - **macOS / Linux**: `~/.gemini/config/plugins/noematic-studio`
2. Enable **Noematic Studio** in Antigravity **Customizations → Installed** (refresh or restart if needed).
3. New users can run `/noematic-studio-init` for guided setup; existing users' `~/.agents/global/` config and project contracts remain 100% compatible.

> `SHA256SUMS.txt` is included for archive integrity verification. Licensed under the **MIT License**.
