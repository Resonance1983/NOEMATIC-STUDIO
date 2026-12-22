# Noematic Studio

**面向 Google Antigravity 的轻量多智能体工程协作插件。**

它把「按能力与成本自动挑模型」「跨项目记住你的个人偏好」「防 AI 乱改与越权的契约守卫」「独立只读验收」以及「跨对话秒级交接」整合成一个零依赖、无后台进程、可放心分享的本地插件。

---

## 它能帮你解决什么问题？

- **不用每次手动挑模型、也不怕额度见底或乱烧钱**：开任务时自动结合权威模型评分、任务复杂度、你的订阅剩余额度（5h / 周）、按量单价或公司中转站倍率，给出 Manager / Architect / Executor / Auditor 的分工建议表。
- **拒绝作者自审**：强制审计角色（Auditor）使用与执行者（Executor）不同的模型，优先跨模型家族独立审查；Manager 侧自带 2 轮返工止损与 P2 滞后记账机制。
- **跨项目记住你的习惯，又不膨胀失控**：本机维护一份纯 Markdown 个人偏好本（`~/.agents/global/PREFERENCES.md`，3–5 个分类 × 每类上限 5 条），对话中你随口提的偏好经确认后自动沉淀，跨项目、跨 Antigravity / Codex / Claude Code 生效。
- **日常聊天零打扰，工程改造有护栏**：无契约的普通对话完全按日常习惯轻快协作；接入契约的项目自动机械守卫禁写目录、核心敏感文件、高危 `git push` / `reset --hard` 及 Windows 终端管道坑。
- **长对话换新窗口不断档**：一句交接生成精炼值班单，新对话 1 次读取满血续接并自动核对期间改动。
- **代码与个人数据彻底隔离**：插件目录永远只放纯净源码与空白模板，你的偏好、额度缓存、中转站配置全部只留在本机 `~/.agents/global/`，发给朋友或同事零隐私泄露风险。

---

## 快速上手（3 分钟）

### 环境要求
- **Node.js 22+** 与 **Git**（零第三方 npm 依赖）
- **Google Antigravity**

### 第 1 步：安装插件

**方式 A：直接用分享压缩包（推荐给朋友/同事）**
1. 解压 `noematic-studio-v1.0.0.zip`，把里面的 `noematic-studio/` 目录放到 `~/.gemini/config/plugins/`（Windows 为 `C:\Users\<你的用户名>\.gemini\config\plugins\noematic-studio`）；
2. 运行一次本机初始化（生成空白个人偏好本并同步本机跨端规则）：
   ```powershell
   node ~/.gemini/config/plugins/noematic-studio/scripts/sync-agents.mjs sync
   ```

**方式 B：从 Git 仓库一键安装 / 更新**
```powershell
git clone https://github.com/Resonance1983/NOEMATIC-STUDIO.git
cd NOEMATIC-STUDIO
node scripts/install-local.mjs --force
node ~/.gemini/config/plugins/noematic-studio/scripts/sync-agents.mjs sync
```

### 第 2 步：在 Antigravity 中启用
1. 打开 Antigravity 的 **Customizations → Installed**，确认启用 **Noematic Studio**（若之前装过旧版 `agy-studio`，停用旧版即可，避免触发双份 Hook）。
2. 新建一个对话即可生效。

### 第 3 步：接入你的第一个项目（可选）
在目标项目的对话里直接输入：
```text
/noematic-studio-init
```
它会自动为该项目创建 `.agents/noematic-studio/`（默认契约 `contract.json`、图片收件箱、交接目录），并将临时运行文件写入 `.git/info/exclude` 避免污染仓库。

---

## 日常怎么用？

| 你想做什么 | 在对话里直接说 | 实际会发生什么 |
| :--- | :--- | :--- |
| **普通聊天 / 局部小改** | 正常提问即可 | 无须任何命令，绿道直改直验，零打扰 |
| **接手复杂需求 / 跨模块重构** | `/noematic-studio 规划一下 xxx，先给方案等我确认` | 只读调研 → 自动生成含角色模型推荐表与风险的预规划 → 经你批准后再落盘契约并分工执行 + 独立只读验收 |
| **查看 / 整理个人偏好本** | `/noematic-studio-prefs` | 查看、增删或合并 `~/.agents/global/PREFERENCES.md`（平时对话中你表达的跨项目偏好，AI 也会轻问一句再录入） |
| **对话太长了，换个新窗口接着干** | 旧窗口发 `/noematic-studio 交接`<br>新窗口发 `/noematic-studio 恢复` | 生成精炼交接单并自动备份历史；新窗口 1 次读取秒级接管，若期间有手动改代码也会自动提醒 |
| **需要让 AI 看截图又不想烧缓存** | 把图丢进项目 `.agents/noematic-studio/images/` | 主会话默认不直接吞图，自动派轻量只读子代理看图回传纯文字，读完自动删原图 |
| **调节开关、计费模式或排查问题** | `/noematic-studio-guard` | 调整上下文提醒档位、守卫开关、计费/中转站配置或跑全链路体检 |

---

## 计费模式与公司中转站配置

无论你是**官方订阅制**、**按量计费（PAYG / API Key）**、**公司内部中转站 / 多中转站**，还是**混合使用**，都可以轻松适配（所有设置仅存本机 `~/.agents/global/guard-config.json`，**绝不保存 API Key 或内网 URL**）。

### 1. 官方订阅制（默认开箱即用）
默认将 `antigravity`、`codex`、`claude` 视为 `subscription`、`deepseek` 视为 `payg`。开规划时按 30 分钟缓存探测本机订阅余量（只读数值百分比，不读任何对话原文），余量低于 20% / 10% 时自动降权避让。

### 2. 按量计费制（PAYG / API Key）与预算倾向
如果某个渠道是按量计费或你压根没开通，直接告诉 AI 或执行一条命令：
```powershell
# 分渠道设模式：subscription（订阅）| payg（按量计费）| disabled（未开通过滤）
node ~/.gemini/config/plugins/noematic-studio/scripts/context-guard.mjs --set-channel antigravity=payg --set-channel claude=disabled

# 设预算倾向：saver（省钱优先）| balanced（均衡默认）| quality（效果优先）
node ~/.gemini/config/plugins/noematic-studio/scripts/context-guard.mjs --set-budget saver
```
- `payg` 渠道会跳过订阅探针，推荐表直接显示参考单价区间；
- `saver` 模式下，轻/中任务会自动压低昂贵旗舰权重、优先高性价比档位，重任务（`heavy`）仍放行旗舰；
- `disabled` 渠道直接从推荐池隐藏，绝不推荐你没有的渠道。

### 3. 公司中转站 / 多中转站（支持直接给 AI 看价目表）

**最省事的用法**：直接把公司网关或中转站的**价目表/模型清单**发给对话里的 Agent，说一句「帮我把这份中转站价目表配置进 `noematic-studio`」，Agent 会自动提取模型白名单、价格倍率与别名并写入本机配置（自动剔除任何密钥与 URL 字段）。

**懒得给价目表也有保底**：只填名称即可（不写 `allowModels` 默认覆盖全部权威模型，不写 `multipliers` 默认按 `1.0×` 官方价保底，不写 `aliases` 默认用标准模型名）。

- **支持同时配置多个中转站**：
  - 同一模型若多个中转站都提供，顾问会自动**按倍率比价择优**（并在推荐表直接标明走哪个中转站、倍率及中转站别名 ID）；
  - 如果你同时开了官方订阅 + 备用中转站，官方订阅余量健康时优先用已付费订阅，一旦官方订阅跌到低水位（默认 `<20%`），会**自动切到备用中转站**。

命令行示例（推荐使用 `--upsert-relay-file`，Windows PowerShell 5.1 / macOS / Linux 通用，避免 Shell 引号转义踩坑）：
```powershell
# 如果全部走公司中转站，可先把未开通的官方渠道设为 disabled
node ~/.gemini/config/plugins/noematic-studio/scripts/context-guard.mjs --set-channel antigravity=disabled --set-channel codex=disabled --set-channel claude=disabled

# 添加中转站 1（公司内部网关）
@'
{
  "id": "corp",
  "name": "公司网关",
  "allowModels": ["claude-sonnet-5-5", "gpt-6.2-sol", "deepseek-v4-pro"],
  "multipliers": { "claude": 0.8, "default": 1.0 },
  "aliases": { "claude-sonnet-5-5": "corp/claude-sonnet-5.5" }
}
'@ | Set-Content -Encoding UTF8 relay-corp.json
node ~/.gemini/config/plugins/noematic-studio/scripts/context-guard.mjs --upsert-relay-file relay-corp.json

# 添加中转站 2（个人特惠备用中转，自动与网关 1 比价）
@'
{
  "id": "backup",
  "name": "特惠中转",
  "allowModels": ["claude-sonnet-5-5", "gpt-6.2-sol"],
  "multipliers": { "claude-sonnet-5-5": 0.4, "gpt-6.2-sol": 0.5 }
}
'@ | Set-Content -Encoding UTF8 relay-backup.json
node ~/.gemini/config/plugins/noematic-studio/scripts/context-guard.mjs --upsert-relay-file relay-backup.json

# 查看 / 开关 / 删除中转站
node ~/.gemini/config/plugins/noematic-studio/scripts/context-guard.mjs --list-relays
node ~/.gemini/config/plugins/noematic-studio/scripts/context-guard.mjs --toggle-relay backup off
node ~/.gemini/config/plugins/noematic-studio/scripts/context-guard.mjs --remove-relay backup
```

---

## 常用命令行速查

```powershell
# 查看权威评分、各渠道计费/额度与中转站摘要
node ~/.gemini/config/plugins/noematic-studio/scripts/model-advisor.mjs status

# 手动跑一次分工推荐（支持 --task light|standard|heavy、--budget saver|balanced|quality、--refresh）
node ~/.gemini/config/plugins/noematic-studio/scripts/model-advisor.mjs recommend --task standard --project "<项目目录>"

# 管理本机个人偏好本（~/.agents/global/PREFERENCES.md）
node ~/.gemini/config/plugins/noematic-studio/scripts/preferences.mjs list
node ~/.gemini/config/plugins/noematic-studio/scripts/preferences.mjs validate

# L1 / L2 / L3 全链路体检
node ~/.gemini/config/plugins/noematic-studio/scripts/context-guard.mjs --doctor "<项目目录>"

# 跨端同步避坑铁律与个人偏好到 Claude Code / Codex（先 dry-run 预览）
node ~/.gemini/config/plugins/noematic-studio/scripts/sync-agents.mjs dry-run
node ~/.gemini/config/plugins/noematic-studio/scripts/sync-agents.mjs sync
```

---

## 目录分层与隐私边界

- **插件目录（纯净可分享）**：`~/.gemini/config/plugins/noematic-studio/` —— 仅包含代码、技能说明、空白模板与内置权威基线，永不写入个人数据。
- **本机个人层（L1，仅留自己电脑）**：`~/.agents/global/` —— 存放 `PREFERENCES.md`、`guard-config.json`（含中转站与预算偏好，不含密钥）、`advisor-cache.json`、`GLOBAL_PITFALLS.md`、`guard-policy.json`。
- **项目工程层（L3）**：`<项目>/.agents/noematic-studio/` —— `contract.json` 与 `PITFALLS.md` 可按团队需要入 Git；`handoff.md`、`history/`、`images/`、`last-cli-brain.json` 自动排除在 `.git/info/exclude`。

---

## 常见问题（FAQ）

**Q：之前用过旧版 `agy-studio` 的老项目需要全部迁移吗？**
不需要。本插件所有脚本与 Hook 都原生向下兼容 `.agents/agy-studio/` 目录，老项目零改动即可直接沿用；如需统一外观，将目录改名为 `.agents/noematic-studio/` 并同步更新 `contract.json` 与 `.git/info/exclude` 里的路径即可。

**Q：项目契约里直接写了 `"Gemini Carbon (High)"` 这类展示名会识别失败吗？**
不会。模型顾问会自动把常见展示名（如 `Gemini Carbon (High)`、`Claude Sonnet 5.5`、`GPT-6.2 Sol`）与中转站别名映射到对应权威模型，准确命中其额度池与跨模型独立审计防自审规则。

**Q：如何打包分享给朋友，或自动发布到 GitHub Releases？**
- **本地一键打包**：在源码仓库根目录运行 `node scripts/package-plugin.mjs`，自动经白名单与零密钥校验后在 `dist/` 生成纯净的 `noematic-studio-v<version>.zip` 与 `SHA256SUMS.txt`；
- **GitHub 自动发包**：本仓内置 `.github/workflows/release.yml`——每次推送到 `main` 会自动跑通全部单元测试并更新 `latest` 预发布构建（`noematic-studio-latest.zip`）；推送版本标签（如 `v1.0.0`）时会自动创建永久冻结的正式 Release。

**Q：我想开发/二次修改这个插件怎么跑测试？**
在源码仓库根目录运行 `node --test tests/*.test.mjs` 即可完成全部确定性单元测试（无需联网、不碰真实配置目录）。

---

## 致谢与可选生态联动

本插件本体零第三方 npm 依赖，**未内嵌任何外部插件源码**；部分可选能力在用户环境存在对应工具时通过松耦合外部调用联动：

- [colbymchenry/codegraph](https://github.com/colbymchenry/codegraph)（MIT）：可选的本地代码图谱索引与检索；
- [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail)（MIT）：按需缓存的最小完整改动提效规范参考；
- [INK-Q/agy-fast](https://github.com/INK-Q/agy-fast)（MIT）：可选的高速批量搜索/编辑配合插件；
- [Dong-Kevin/agy-context-viewer](https://github.com/Dong-Kevin/agy-context-viewer)：可选本机联动，仅当用户自行安装了该插件时只读探测 Antigravity 配额池（未安装时自动静默降级）。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。

> 历史归档：早期独立桌面端原型（`v4.13`）已完整封存于 Git 标签 `archive/desktop-v4.13` 与分支 `archive/desktop-v4`。
