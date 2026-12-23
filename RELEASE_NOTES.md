## Noematic Studio v1.5.0

**Long-Term Stability Release: 100% Bilingual Guard Prompts, Auto-Updating Authority Feed, Hook Drift Diagnostics & Cross-Platform Dual-Locale CI**

Building on v1.4.0's global bilingual foundation, v1.5.0 closes the remaining localization gaps across security guards and CLI diagnostics, adds zero-server auto-updating model benchmarks, trims legacy files, and locks in cross-platform CI coverage.

### What's New in v1.5.0
- **100% Bilingual Security Guard Prompts & Secondary CLI Errors**:
  - Localized all denial/confirmation prompts in **`scripts/shell-guard.mjs`** (inline zero-dependency bilingual layer so standalone copies in `~/.agents/global/` for Claude Code never break) and **`scripts/contract-guard.mjs`** (write protection, layout hygiene, protected paths, and green-lane guardrails).
  - Localized remaining secondary parameter validation errors and help text across **`scripts/config-cli.mjs`**, **`scripts/sync-agents.mjs`**, and **`scripts/package-plugin.mjs`** (clearing all deferred P2 localization items).
- **Zero-Server Auto-Updating Authority Benchmark Feed**:
  - Set default `advisor.authorityFeedUrl` to this repository's read-only GitHub Raw JSON (`defaults/authority-models.json`), so installed plugins automatically pick up updated model scores and official list prices on their 3-day TTL without requiring a manual zip reinstall (seamlessly falling back to the bundled snapshot when offline).
  - Cleaned all benchmark `sources.*.label` fields in `defaults/authority-models.json` to English and ensured `NOEMATIC_OFFLINE=1` blocks real network requests while allowing injected mock fetch in tests.
- **`--doctor` Hook Drift Detection**:
  - Shared `desiredHookStates(cfg)` between `--sync-hooks` and `--doctor`, surfacing `L2_pluginGuards.hooksOutOfSync` and a bilingual `hooksSyncHint` whenever an upgrade resets `hooks.json` out of sync with `guard-config.json`.
- **Leaner Package & Dual-Locale Cross-Platform CI**:
  - Removed unused legacy files (`presets/developer-preferences.example.md`, `docs/adaptive-multi-agent-engineering.txt`, `skills/noematic-studio/references/attachment-coverage.md`), keeping the release zip lean at 54 files.
  - Upgraded `.github/workflows/release.yml` to verify both `NOEMATIC_LANG=en` and `NOEMATIC_LANG=zh`, and added `.github/workflows/ci.yml` covering `ubuntu-latest` + `windows-latest` on every push/PR (34/34 deterministic unit tests passing in all modes).

---

### 中文更新摘要（v1.5.0 长期稳定版）
- **守卫弹窗与次级报错全量双语化**：`shell-guard.mjs`（零依赖内联双语，确保 `~/.agents/global/` 独立副本不断链）与 `contract-guard.mjs` 所有拦截/确认弹窗、`config-cli.mjs` / `sync-agents.mjs` / `package-plugin.mjs` 全部参数报错与帮助文案均已完成双语化，存量 P2 清零。
- **零服务器自动拉新权威榜单**：默认 `authorityFeedUrl` 指向仓库只读 Raw `defaults/authority-models.json`，后续只需更新仓库 JSON，已装插件 3 天 TTL 一到自动拉取最新模型评分与官方牌价（断网无感回退本地快照）。
- **`--doctor` Hook 漂移体检**：`L2_pluginGuards` 新增 `hooksOutOfSync` 与双语 `hooksSyncHint`，覆盖升级后自动提示可用 `--sync-hooks` 消除已关闭守卫的空跑开销。
- **包体瘦身与双语双平台 CI**：清理 3 个无引用历史文件（整包精简至 54 文件）；升级 `release.yml` 双语校验并新增 `ci.yml`（Ubuntu + Windows × `en`/`zh` 双语 34/34 确定性单测矩阵）。

---

### Install / Upgrade
1. Download `noematic-studio-v1.5.0.zip` below and extract the `noematic-studio/` folder into your Antigravity plugins directory:
   - **Windows**: `C:\Users\<YourUser>\.gemini\config\plugins\noematic-studio`
   - **macOS / Linux**: `~/.gemini/config/plugins/noematic-studio`
2. Enable **Noematic Studio** in Antigravity **Customizations → Installed** (refresh or restart if needed).
3. New users can run `/noematic-studio-init` for guided setup; existing users' `~/.agents/global/` config and project contracts remain 100% compatible.

> `SHA256SUMS.txt` is included for archive integrity verification. Licensed under the **MIT License**.
