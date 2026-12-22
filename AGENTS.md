# NOEMATIC-STUDIO 插件开发协作规则

1. **纯净插件源码仓库铁律**：本仓库根目录即标准 Antigravity 插件 `noematic-studio` 本体。严禁将本机个人偏好（`~/.agents/global/PREFERENCES.md`）、缓存（`advisor-cache.json`）、API Key、OAuth 态或个人绝对路径写入仓库文件。
2. **四条防膨胀底线**：零桌面壳与常驻守护进程、零历史对话爬虫与外挂采集 API、零数据库依赖（仅用人类可读 JSON/Markdown）、额度与在线权威拉新失败时必须无缝降级不阻塞规划。
3. **兼容与隔离**：保持对既有 `.agents/agy-studio/` 项目目录与 `contract.json` v1 的向后兼容；未获明确授权不得修改本机全局 `~/.gemini/config/plugins/` 或执行 `git push` / 破坏性 Git 操作。
4. **Windows PowerShell 5.1 规范**：禁用 `&&` / `||`；外部 LLM CLI 统一经 `cli-brain`（OS 文件句柄直喂 stdin），无头审计关闭工具。
5. **验收纪律**：所有核心脚本须附带 `node --test` 确定性单元测试，阶段交付须经独立只读 Auditor 按源码与实测证据核查后放行。
