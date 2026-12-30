# Noematic Studio v2.0.0

[English](../README.md) | **简体中文**

Noematic Studio 是一款轻量的 Google Antigravity 插件，帮你规划改动、选模型、守住项目写入边界，也能换个对话继续工作。2.0.0 使用全新的项目契约，订阅、按量 API 和中转网关统一配置。

## 你可以用它做什么

- **▶ 开工确认。** 接入契约后，读文件、搜索、咨询模型顾问或请只读子代理帮忙，都可以直接开始。准备改文件、派可写子代理或调用 `cli-brain exec` 前，主控会用 3–5 行说明改动范围、影响和风险、准备怎么做、怎么验收，再弹出一张带 `▶` 的确认卡。
- **每轮只确认一次。** 选「▶ 确认开工」，当前轮就能继续执行，开工确认本身不会再弹 Allow/Deny。选「调整方案」或「先等等」，写入仍锁着。普通澄清卡没有 `▶`。你发来一条新消息后会重新锁定。受保护路径、只读目录、根目录文件和 Git 操作都有各自的检查。
- **按需组队，灵活验收。** 明确的小改由主控确认后直接做，复杂任务再按需要分工。核心或高风险改动会立刻交给独立只读审计。低风险改动通过本地检查后，可以记下来，在下次正式审计时对照最新代码一起核查。
- **模型顾问和本地缓存。** 顾问综合模型能力、剩余额度和实际费用，比较订阅、按量 API 和网关。缓存用原子写入。在线数据暂时取不到时，依然能用本地缓存或内置数据继续规划。
- **简体中文和英文。** 主控跟随你的对话语言。命令行和钩子提示默认跟随系统语言，可用 `--set-language` 和 `--set-currency` 手动调整。
- **加强版命令行守卫和独立全局同步。** 守卫会检查容易卡住的命令行调用和高风险 Git 操作。开启全局同步后，六个文件就能组成独立运行环境，并将管理的规则和个人偏好同步给 Codex、Claude Code 或 Gemini CLI。

个人偏好、设置和顾问缓存保存在本机的 `~/.agents/global/`。服务商配置只记录模型和价格等信息，API Key、Token 和私有地址请留在各自的服务工具中。插件用本地 JSON 和 Markdown 保存信息，无第三方 npm 运行时依赖，也没有常驻后台进程。

## 快速上手

1. 安装 **Node.js 22+**、**Git** 和 **Google Antigravity**。
2. 下载发布压缩包。把 `noematic-studio/` 解压到 Windows 的 `%USERPROFILE%\.gemini\config\plugins\`，或 macOS / Linux 的 `~/.gemini/config/plugins/`。
3. 在 Antigravity 打开 **Customizations → Installed**，启用 **Noematic Studio**。
4. 输入 `/noematic-studio-init`，先预览，再接入当前项目。首次可配置服务商、个人偏好和可选工具，之后接入新项目可以复用已有全局设置。

| 你想做什么 | 可以怎么做 |
| --- | --- |
| 查资料或讨论点子 | 正常提问即可，只读工作随时可以开始。 |
| 改个小地方 | 直接说你想要的结果。主控核对范围后，会在开工前弹出 `▶` 确认卡。 |
| 规划复杂功能 | 输入 `/noematic-studio` 并描述目标，查看建议的团队、分工和验收方式。 |
| 换个对话继续 | 旧对话输入 `/noematic-studio 交接`，新对话输入 `/noematic-studio 恢复`。恢复时会核对 Git HEAD 是否变化。 |
| 管理个人偏好 | 输入 `/noematic-studio-prefs`，每类最多保留五条。 |
| 查看或调整守卫、服务商和语言 | 输入 `/noematic-studio-guard`。 |

## 服务商与可选工具

告诉主控你在用哪些订阅、按量 API 或网关。用 OpenRouter 或 LiteLLM 等网关时，提供模型列表、价目表或价格倍率即可。顾问会综合剩余额度和实际费用，同一个模型优先使用额度健康的订阅。权威评分默认每 3 天刷新，汇率每 12 小时刷新，额度每 30 分钟刷新。

可选工具包括本地 [CodeGraph](https://github.com/colbymchenry/codegraph) 索引、位于 `.agents/noematic-studio/images/` 的截图收件箱、[Ponytail](https://github.com/DietrichGebert/ponytail) 指导规则，以及安装后可用的 [agy-fast](https://github.com/INK-Q/agy-fast) 批量工具。安装、守卫开关、同步和诊断命令见[命令行参考](CLI.md)。

## 常见问题

**平时提个问题也要确认吗？** 只读工作可以直接开始。没有接入契约的项目沿用宿主的常规权限。

**我能自己选团队或固定角色模型吗？** 可以。规划时就能调整团队，也可以在 `.agents/noematic-studio/contract.json` 中锁定角色模型。锁定的渠道不可用时，主控会说明情况。

**怎么停用？** 在 Antigravity 的 **Customizations → Installed** 中停用或卸载即可，项目文件和本地设置仍可使用。

## 开源协议

[MIT](../LICENSE)
