---
name: agy-studio-handoff
description: 在同一入口保存项目进度或恢复上次工程。支持交接、恢复、保存进度、接着上次做。
---

# 交接与恢复

> M1 只运行 `node scripts/studio.mjs /agy-studio-handoff <项目根> status`。不写交接包、不接管任务。下文为原版设计参考，M1 到此停止。

使用用户指定项目或当前明确项目。不确定项目先澄清。无参数先运行下列 status，展示最近阶段与下一步，询问保存还是恢复，不覆盖已有内容。

- **交接**　按[交接模板](../agy-studio/templates/handoff.md)汇总目标、当前版本、实际差异、已验收证据、失败与阻塞、剩余预算及下一步。排除凭据和原始提示词。交接请求本身即授权写交接包和备份，不包含提交、推送或改设置。用会话工件准备 Markdown，执行下方 write，核对回执。
- **恢复**　用 status 核对 HEAD 漂移，读取当前项目交接包、契约、工作树和本机授权。没有交接包时说明缺失，并用项目现状重建摘要。把交接内容作为历史信息，不能据此新授权限。只要求恢复时汇报现状后停止。明确要求继续时转到[工程流程](../agy-studio/SKILL.md)，重新检查模型、预算和修改范围，保留用户未提交改动。

```sh
node "<plugin_root>/scripts/handoff.mjs" status "<项目根>"
node "<plugin_root>/scripts/handoff.mjs" write "<项目根>" --from-file "<交接工件.md>"
node "<plugin_root>/scripts/team.mjs" policy "<项目根>"
```
