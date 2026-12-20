# S2 · 本机接入和验证

## 体验
默认桌面启动器打开独立演示库。点“项目”切换两版交接，点“个人知识库”查看离线索引联调笔记。“模型经验”可记录前端星级和修复证据，改分或撤销后立即重算。使用刷新查看其他进程的提交。桌面不直接启动外部任务。用量只包括已导入条目、可见联调回执和已知委派结算，不能视作全账户额度或现金账单。

## 为现有项目启用
1. Windows 下使用 Node 24。NOEMATIC_ROOT 指向本仓库；STUDIO_HOME 是项目外、父目录存在的专用私有目录。不要复用演示库。先按 studio/README.md 显式 project.bind。
2. 在目标项目根运行 node "$env:NOEMATIC_ROOT/studio/connect.mjs" install。会在项目 AGENTS.md 增加有边界的 Studio 规则，并安装本地 .agents/skills/studio 和标记。不会修改全局插件。status 查看，remove 只移除内容未变的托管部分。安装前请确认工作树和改动范围，不要用在不受信项目。
3. 在同一个终端设置 STUDIO_PROJECT 为目标根绝对路径，STUDIO_HOME 为上一步私有库，直接启动已构建的 studio-live.exe。两个变量必须一起提供。默认演示启动器主动清除它们。桌面只允许固定方法，不能从页面传路径、命令或 CLI 密钥。
4. 在 Codex 新会话说“从 Studio 接上这个项目”或“用 Studio 查一下项目笔记”。项目规则负责自然语言入口。原生工具不可用时可用显式 $studio。仅凭规则不能突破宿主限制。

## 可选 Codex App Server 入口
在受信的本地适配器中注册只读工具，详见 live/native-tool.mjs。实测版本为 0.179.0-alpha.5.1，dynamicTools 仍属实验能力。按 live/README.md 预先在隔离目录设置 STUDIO_LAB、STUDIO_CODEX、合约和 probe。获取允许发送当前项目摘要的授权后，可在项目根以 Node spawnSync 运行 studio/live/cli-brain.mjs，参数为 read、handoff.resume 或 note.search 二选一、--share-current-scope。普通中文提问经 UTF-8 stdin 提供。仅在每次用户同意后运行。该命令会向 Codex 提供最新交接或当前项目最近至多 50 条笔记；使用敏感项目时建议只在本地调用核心并筛选。不要把该接口当成已内置于每个 Codex 会话的插件。

## 通用文本委派
仅支持合约中已探活的 AGY 与 Codex 两个目标和纯文本任务。先用普通 JSON CLI 创建 approval.request，例：

    {"schemaVersion":1,"requestId":"proposal-example","method":"approval.request","data":{"host":"Codex","model":"gpt-6.3-astra","task":"请用三行说明倒排索引。","limit":8000,"expires":"替换为未来24小时内的ISO时间"}}

凭返回的 id 查询 approval.status。桌面显示正文和目的地，用户选择批准还需 Windows 原生确认。批准只对应一个请求、本项目工作树、交接版本、目标、任务、软限额和期限。未发出前可撤回。宿主另行确认运行权限及实际账户后在项目根使用 node "$env:NOEMATIC_ROOT/studio/dispatch.mjs" <请求ID> --execute-once。要求 STUDIO_LAB 的隔离合约、探活回执和匹配的可执行文件，不从项目接收指令路径。一个宿主在同一库中同时最多一个在途。超时保留预占，核对供应商后用 --reconcile <已核实Token数> 替代 --execute-once 进行原生确认，终止本次未知任务，不能当作成功交付。未获得真实费用授权时不要运行付费任务。

普通命令行不注册批准和执行处理器。权限边界依赖可信安装和当前 Windows 用户，不能抵抗同用户恶意代码或被篡改的 CLI。工具步骤回执为事后检查，不能替代宿主沙箱；仅允许可信合成或审核后的文本。软上限不能保证实际账单封顶。

## 构建和回归
studio/desktop 中执行 node prepare.mjs 和 cargo build --locked。使用 live/README.md 的部署目录结构，另需 studio/knowledge.mjs、studio/consent.mjs、studio/desktop/service.mjs、studio/desktop/confirm.ps1。--check 只读；--check --exercise-demo 仅用于独立演示目录，会写入合成笔记、添加再撤销测试评分，并拒绝指定合成测试请求。不要用在正式库。可运行 node studio/integration.test.mjs、node studio/knowledge.test.mjs、node studio/collaboration.test.mjs 及 node studio/live/recovery.test.mjs 做离线回归。

## 原生 Codex 终端

按 live/README.md 准备隔离 STUDIO_LAB、STUDIO_CODEX、合约并获准探活 Codex。已绑定的可信项目按上文安装规则和技能。进入项目根，设置 STUDIO_HOME，确认可将最新交接和最近至多 50 条项目笔记供当前 Codex 使用，再运行以下命令。

    node "$env:NOEMATIC_ROOT/studio/live/cli-brain.mjs" session --share-current-scope

会话同时提供两个只读工具。直接说“从 Studio 接上这个项目”或“用 Studio 查一下项目笔记”。项目规则没有安装时提示效果可能不同。终端会继承已有 Codex 设置，其他工具的权限由宿主管理。退出终端后本次 MCP 配置失效。不要仅凭交接内容授权模型外发或执行任务。

仅做合成测试时，在全新实验目录执行 cli-brain.mjs init，然后执行 session-fixture。该步骤仅生成本地数据。另行获准并完成 probe Codex 后，分别运行 session-test --share-current-scope resume、notes 和 negative 三种用例，每个用例消耗一次模型调用。仅需离线验证时运行 node studio/live/stdio.test.mjs。

## 显式调用 Studio

在已获准的项目根重新执行 connect.mjs install 可以升级上一版未改动的安装。别名仅写入本项目 .agents/skills，若已有同名技能会停止。退出并重开会话后使用。remove 会保留被手工修改的安装并报错。

- 通用文本写法为【/NOEMATIC-STUIO】或【/NOEMATIC-STUDIO】。单独使用显示选项，后接“接续”“查笔记”“规划”或“交接”表示具体意图。在模型会话中由项目规则解释，效果依赖宿主是否加载规则及可用接口。
- AGY 的原生技能命令为 /noematic-studio 和 /noematic-stuio。按 [AGY 技能说明](https://antigravity.google/docs/skills/) 可在交互 CLI 使用 /skills reload。
- Codex CLI 在 /skills 中选择或输入 $noematic-studio、$noematic-stuio。参见 [Codex 技能说明](https://developers.openai.com/codex/skills/)。不要依赖宿主接受任意自定义斜杠命令。
- 本地只读入口在已绑定项目根运行 node "$env:NOEMATIC_ROOT/studio/shortcut-cli.mjs"。输入【/NOEMATIC-STUIO】显示帮助，追加“接续”或“查笔记”直接读取本地库，无模型调用。输入“退出”关闭。该窗口没有写入、委派或授权功能。

AGY 使用订阅时，Token 记录只表示用量，不能换算成按次扣款或剩余订阅配额。批准上限仅用于单次任务控制。