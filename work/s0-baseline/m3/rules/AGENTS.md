# AGY-Studio 常驻工程契约与目录铁律

工程实施遵循本机项目授权。每个阶段先用 team.mjs plan 判断。AUTO 在本次请求内直接组织团队并验证，ASK 只确认缺口，BLOCKED 先解决阻塞。用户仅需分析时不实施。守卫覆盖已注册的工具。

## 1. 项目产物目录规范（零根目录污染）
1. **插件自有产物统一收拢于 `.agents/agy-studio/`**：禁止在项目根目录散落 `.agy-images/`、`handoff.md`、`PITFALLS.md`。
   - `.agents/agy-studio/contract.json`：项目机器契约（锁定角色模型、通道红线、禁止写目录，入 Git）。
   - `.agents/agy-studio/PITFALLS.md`：项目业务错题本（入 Git）。
   - `.agents/agy-studio/handoff.md`、`history/`、`images/`、`last-cli-brain.json` 与根 `.codegraph/`：自动写入 `.git/info/exclude`。
2. **保护根目录整洁**：预规划与临时脚本写入会话 Artifact（或 `scratch/`）；长期参考文档收拢至 `docs/`。严禁未经用户确认清理其他插件目录。

## 2. 项目契约与三档通道铁律
1. **先读契约再动工**：存在 `.agents/agy-studio/contract.json` 时，角色模型、禁止写目录（`forbiddenWriteRoots`）和 Git 约束为硬红线，严禁静默降级模型或越权写入只读目录。
2. **改前必经三档通道判断（全对话泛化生效）**：每次准备改代码前（无论当前项目是否存在 `contract.json`），必须先显式完成一步简短的通道判断（绿道 / 黄道 / 红道 + 理由），严禁跳过判断直接动手：① **绿道 vs 黄道交由 Manager 自主判断**：授权内小范围、边界清晰、低风险的局部微调可直接走绿道由主会话修改并验证（但若项目契约已锁定外部 CLI / `mcp_cli` 执行器，非微调改动仍应按黄道派发以遵守模型锁定）；涉及多文件联动、复杂实现或核心逻辑时，主动切黄道派发 `agy-studio-executor`（按契约模型或指定档位实现并补单测），高危红线改动须追加独立只读 Auditor 核验（`greenMaxFiles` 仅作参考阈值，不再一刀切死锁）；② **红道**：跨模块、多阶段、大重构或公共接口/架构调整时，停在只读调研，走 `/agy-studio` 出方案经用户批准后再开工。（`PreToolUse` 在已注册编辑工具检查 `forbiddenWriteRoots` 和主会话 `protectedPaths`。Shell 和外部 CLI 的目录权限由宿主或系统执行。）
3. **外部/MCP CLI 审计不可派给禁用 Shell 的子代理**：当契约锁定独立 Auditor 为 `external_cli`（如 `claude` / `codex`）或 `mcp_cli`（如本地 MCP CLI 命令）时，由 Manager 直接调用 `cli-brain audit`、对应只读 MCP 工具或指定命令执行，严禁指望无 Shell 权限的 `agy-studio-auditor` 代跑命令行。

<!-- AGY-GLOBAL-PITFALLS:START -->
## 全局环境与 CLI 避坑铁律（跨项目 / 跨 Agent 同源）
1. **严禁通过 PowerShell 管道向 `claude` / `codex` 传大文本**：Windows PowerShell 5.1 管道传 UTF-8 大文本会导致死锁或乱码；统一改用 `cli-brain` 包装器（OS 文件句柄直喂 stdin），无包装器时用 `cmd.exe /c "chcp 65001 >nul && ... < file"`。
2. **严禁在无头 `claude -p` 中使用 `--permission-mode plan`**：会无限卡死等待交互权限；纯只读审计/探活必须走 `cli-brain audit` / `cli-brain probe`（内部强制 `--tools "" --output-format text`）。
3. **外部 LLM CLI 统一经由 `cli-brain` 调用并先探活**：首次指定外部模型前用 `cli-brain probe` 核实实际路由模型，随后用 `cli-brain audit` / `cli-brain exec` 按 `.agents/agy-studio/contract.json` 锁定模型执行，严禁静默降级。
4. **审查与定向生成采用无工具直出**：已整理好代码差异与验收清单的审计或规划任务，优先喂入固定上下文并禁用文件检索工具，避免外部 CLI 无界多轮翻盘导致超时。
5. **Windows PowerShell 5.1 语法**：禁用 `&&` / `||` 链式符（改用 `;` 并检查 `$LASTEXITCODE`）；禁止假定 POSIX 参数（`head -n`、`rm -rf`）。
6. **高危 Git 操作必须显式授权**：未经用户明确同意，严禁执行 `git push`、`git reset --hard`、`git clean -f`、`git checkout -- .` 或强删分支。
7. **长对话控费与图片零驻留**：上下文超过 ~150k Token 或会话残留内联贴图时及时建议 `/compact` 或生成交接包后新开纯文本会话，避免缓存击穿导致费用成倍暴涨。
<!-- AGY-GLOBAL-PITFALLS:END -->
