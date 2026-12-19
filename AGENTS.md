# NOEMATIC-STUDIO 工程协作规则

1. 新会话先读取 `HANDOFF.md`，以 `outputs/Studio-Core-Engineering-Spec.md` 和 `outputs/Studio-Core-Engineering-Preplanning-Report.md` 作为架构、产品原则、阶段验收依据。一次只推进已获确认的阶段。
2. 保持用户授权边界。真实历史读取、外部模型、付费、云存储、原版插件与全局配置修改分别明确授权。无历史正文、秘密、OAuth、会话文件、账号数据及真实标识进入 Git。只允许经过确认的脱敏、合成开发证据。
3. 前端视觉、UX、供用户审阅的 HTML 以及第三方独立审计必须委托 Gemini Neon High（`gemini-4-neon-high`），各自独立会话，先经 cli-brain 探活核实实际模型并获授权。严禁静默降级。固定上下文、无工具直出，严禁对真实数据进行未经批准的传输。
4. Windows PowerShell 5.1 禁 `&&` / `||`；禁止用 PowerShell 管道向 `claude` / `codex` 传大文本，使用 `cli-brain` 及操作系统文件句柄。无头 Claude 禁 `--permission-mode plan`，审计和探活采用 `cli-brain audit` / `probe`，关闭工具。
5. 高危 Git 操作须明确授权，未经用户同意禁止 `git push`、`git reset --hard`、`git clean -f`、`git checkout -- .` 或强删分支。本轮首次提交与推送的授权仅用于初始化本仓库，后续推送另行按用户指令实施。
6. 优先复用成熟实现，必要重构须说明依据；避免为架构而增加抽象、依赖或 Agent。用合成夹具及明确测试范围，阶段验收须如实记录结果、未验证项、资源、回退和授权。
7. 长对话及时生成精炼交接包，移除不必要图像驻留；新会话使用交接指针按需读取，不重复贴全文。
