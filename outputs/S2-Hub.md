# S2 · 项目接入、官方配额和模型经验

基线 71c0171。接续已审阅的 [架构 R1](S2-Architecture-R1.md) 和 [设计原稿](NOEMATIC-STUDIO-S2-UX-R1.html)。这是 S2 联调版，未开始 S3。桌面复用原稿的页面外壳、图标、排版与样式，业务内容以本机真实状态为准。未上线的功能不伪造样本。

## 本机使用

- Open-Studio-S2-Hub.cmd 打开隔离项目。账户窗口是真实读数，模型经验来自本轮合成测试。关闭窗口停止定时更新。启动器依赖同级工作区 work 目录，本地构建未签名，不能单独搬走。
- 将一个可信工程目录拖到 Connect-Studio-Project.cmd。确认目录后建立本机绑定，私有库在当前 Windows 用户 LocalAppData 下的 NoematicStudioS2。仅绑定不会注入文件。先建好 Git 仓库再绑定，改变工作树身份会要求重新确认，本版不自动迁移。
- 在「接入管理」为所需的每个宿主打开一次配置预览。勾选结构化采集才可记录反馈。确认后安装共享的项目 AGENTS.md 片段、.agents/skills 下的 studio 及两个别名，分别创建 .agents/mcp_config.json 或 .codex/config.toml。MCP 文件含本地绝对路径，不要提交或分享。仅使用已指定的本机 CLI 安装，无全局注入。已有同名配置时停止，未做合并。
- 重开已信任项目，确认宿主列出 studio_resume 和 studio_notes。允许采集时另有 studio_capture。文件存在与宿主加载是两件事。以宿主实际展示为准，不主动变更信任。两端共享项目规则，解除单端不会移除另一端依赖的技能。解除最后一端仅移除 Studio 新增且内容未变的文件。个人记录留在私有库。
- 鼠标回到窗口会重读本地状态。「刷新」拉取官方配额。每五分钟自动刷新已接入端。模型经验可按领域筛选、展开证据、修正分数和撤销。设置里暂停后不再写入新经验，重开采集后如工具列表尚未更新，请重启宿主。暂停不停止账户配额更新。
- Open-Studio-S2-Hub-Codex.cmd 仅针对联调项目。它通过会话参数显式注册 Studio MCP，需确认才启动，输入问题会消耗订阅额度。原生交互终端保留已有用户设置。无须再打开旧版委派审批页。
- 切换回旧程序时使用旧演示库。不要在新旧程序之间交替写入同一私有库。当前版本没有迁移或删除旧笔记、旧审批、在途任务。旧授权不自动继承，旧的专用授权测试入口与新版桌面分离。

## 实测与边界

| 项目 | 验证结果 |
|---|---|
| 账户 | AGY 1.6.1 的 usage JSON 为零生成轮次，提取模型组、窗口、比例和重置时间。Codex App Server 查询账户类型和限额。只持久化精简快照，不写入原始响应、邮箱或密钥。AGY 按订阅计量，Codex 的 ChatGPT 登录标签不推断具体套餐 |
| 接入 | 离线测试两端创建、重复事件、配置冲突、改动保护、解除和共享技能保留。用浏览器加载实际桌面资源，通过测试桥调用部署的 Node 服务，依次点击确认两端接入，检查配额、模型经验和暂停恢复。原生 Tauri 通过七视图启动检查及实际窗口自动刷新 |
| 原生发现 | 隔离项目裸启动未能证明两端自动加载，Codex 报项目层被禁用，AGY mcp list 未列出工作区服务。未更改用户信任。Codex 按会话注册后，App Server 实际列出三项工具。AGY 临时用户目录中的配置可被其 CLI 列出，并不等于工具调用成功 |
| Codex 经验 | 合约探活通过。单独的一次合成实测只提供采集工具，真实模型将一次反馈拆成运动自然度 9 分、配色负向并写入 SQLite。普通项目有多工具可选，无法保证每次都触发 |
| AGY 经验 | 同模型探活通过。首次 MCP 有权限拒绝信号，进程成功但零条入库。另获授权后，用禁工具的文本模式解析明确提交的单条合成评价，本地严格校验后写入两条相同维度记录。此降级入口须主动运行，不能视作常驻自动采集。不会在失败后自行发起新的模型调用 |
| 余额与统计 | 比例、重置和历史 Token 分开。读数失败保留旧值并提示，缺失时为未知。当前没有通用 API 余额、上下文精确剩余量或第三方公开分数同步 |
| 经验去重 | 按项目、宿主、模型标识、来源、任务事件和维度去重。要求同一次任务沿用事件编号。仅明确十分制数值参与均分，方向不换算分数。来源由提交端标记，未作独立真实性认证。不同项目暂时分开，未校准偏好或自动选模 |

AGY 相关调用的回执分别为探活 11,913、首次采集尝试 22,512、结构化解析 12,700 Token。Codex 探活为 3,261 Token，实测输入 39,503（含缓存 34,949），输出 181。仅作合成测试资源说明。个人额度和账户原始数据不随仓库发布。

## 复现

Windows、Node 24。先运行 node studio/hub.test.mjs 和 node studio/live/stdio.test.mjs。其余回归见 studio/S2-guide.md。测试目录是独立临时库。不要对已有项目使用测试脚本的 --isolated-live 参数。

在 studio/desktop 执行 node prepare.mjs 和 cargo build --locked。将 studio-live.exe、node.exe、studio 源码目录、work/s0-baseline/m3/core/protocol.mjs 按仓库相对结构部署。STUDIO_PROJECT 和 STUDIO_HOME 指向已绑定的项目和专用私有库。STUDIO_AGY、STUDIO_CODEX 只接受可信可执行文件绝对路径，STUDIO_AGY_HOME 可指定隔离安装目录。实际宿主和配额必须使用同一个账户环境。node studio/desktop/open-hub.mjs --bind 适用于已确认的项目。模型验证需另行获准并使用合约和匹配的探活回执。

公开接口参考 [AGY MCP](https://antigravity.google/docs/mcp/)、[AGY 额度](https://antigravity.google/docs/cli/commands/usage/)、[Codex MCP](https://developers.openai.com/codex/mcp/) 和 [Codex App Server](https://developers.openai.com/codex/app-server/)。