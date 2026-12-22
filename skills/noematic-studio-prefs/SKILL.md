---
name: noematic-studio-prefs
description: 查看、添加、合并替换、删除和校验本机跨项目个人偏好记录本（~/.agents/global/PREFERENCES.md，3–5 分类 × 每类上限 5 条）。
---

# Noematic Studio 个人偏好记录本

管理本机纯文本个人偏好记录本 `~/.agents/global/PREFERENCES.md`（人类随时可直接编辑，永不写入插件源码，跨 Antigravity / Codex / Claude Code 通用）。

## 约束铁律
- **3–5 个分类**（默认 4 类：`视觉与交互审美`、`沟通与汇报口径`、`工程架构与代码习惯`、`协作与工具偏好`，可增至 5 类）；
- **每个分类严格上限 5 条**（总计 ≤ 25 条），每条保持单行精炼可执行。

## 常用命令（`<plugin_root>/scripts/preferences.mjs`）
1. **查看当前全部偏好与容量**：
   `node "<plugin_root>/scripts/preferences.mjs" list --json`
   `node "<plugin_root>/scripts/preferences.mjs" validate --json`
2. **新增一条偏好**：
   `node "<plugin_root>/scripts/preferences.mjs" add --category "<分类名>" --text "<一句话偏好>" --json`
   - 若返回 `code: "CATEGORY_FULL"`：必须把返回的 `existingItems`（1–5 号）完整展示给用户，请用户选择合并或替换其中哪一条，**严禁静默覆盖或强行塞第 6 条**；
   - 若返回 `code: "MAX_CATEGORIES_REACHED"`：展示现有 5 个分类，请用户归入已有分类；
   - 若返回 `code: "DUPLICATE"`：告知已存在相似/重复偏好。
3. **合并替换 / 删除已有偏好**：
   - 替换：`node "<plugin_root>/scripts/preferences.mjs" replace --category "<分类名>" --index <1-5> --text "<合并或更新后的偏好>" --json`
   - 删除：`node "<plugin_root>/scripts/preferences.mjs" remove --category "<分类名>" --index <1-5> --json`
4. **同步至其他 Agent（可选）**：
   修改后若用户也在使用 Codex / Claude Code，可询问是否执行一次 `node "<plugin_root>/scripts/sync-agents.mjs" sync` 同步最新偏好区块。
