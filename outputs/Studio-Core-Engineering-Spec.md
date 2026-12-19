# NOEMATIC-STUDIO 工程规范 v2.0

日期：2026-12-19  
状态：用户已确认总体方向及 S0 实施，S1 及后续阶段需逐阶段确认。  
迁移基线：AGY-Studio 0.7.0-preview.2 → M1/M2/M3 → 新桌面产品。正式名称为 NOEMATIC-STUDIO；历史文件名与已有 Studio Core 原型沿用原标记以便追踪。  
依据：原 v1.0 Draft 现已无法定位。结合本对话最终确认、已恢复的旧预规划和阶段验收记录重建。原规范可核实的 R01–R24 及安全原则继续有效，完整追踪映射见新版预规划。旧原文如再发现，应核对并由用户确认冲突。

## 1 产品目标与范围

Studio Core 是本地优先的个人 AI 工程管理、调度与数据分析桌面工作台。用户可继续使用原 Harness，在授权范围内导入历史数据、观察用量并管理工程。Studio 主动派发的任务应能完整关联计划、批准、执行、委托、验收与交接。

| 平台 | 接入对象 | 优先级 |
|---|---|---|
| Google | Antigravity App/CLI，Gemini CLI | S1/S2，优先 AGY |
| OpenAI | Codex App/CLI，按需官方 SDK/App Server | S1/S2 |
| Anthropic | Claude Code | S4 |
| DeepSeek | DeepSeek Harness、API | S4 |

普通聊天网页及云端任务全量采集不列入首期范围。独立记录 Harness、Provider、账户和模型，因为其中可能包含第三方模型。范围由用户决定，不无界扩充。

## 2 核心原则

- 用户确定目标、验收、风险、预算与最终决策权。继承 B 模式：Manager 在授权交集内自主选择、调整和推荐，所有权限扩大必须另行批准。
- 渐进规划，阶段、角色数量与模型池由任务需求决定。可由一个执行器完成的任务优先单执行器。兼容既有 studio/init/handoff/custom 入口，实际宿主能力受限时映射为用户可理解的操作。
- 必需独立审计不因预算不足而取消。用户要求只分析、等待或暂停时不施工。工程证据优先于模型自述，发布与高危 Git 操作需显式授权。
- 只声明对应版本/环境/范围实际验证的能力。未知、冲突、部分支持和未验证状态真实展示。
- 优先复用成熟模块；允许基于新方向必要重构、替换及淘汰旧实现。逐模块以安全性、正确性、维护成本及替代成熟度判断，保留旧源码和验收记录。
- 本地优先、最小化、可撤销、可追溯。默认不联网存储、采集历史、派发模型或付费。历史采集为经用户授权的初始数据来源。仅个人知识库模式的后续可选云能力遵守第 8 节。
- 用户指定模型、预算、订阅及账户边界；禁止静默切换模型、账户、付费策略。未知费用不能当零。发现超范围、授权撤回或执行状态不明时停止新派发，保留证据。
- 每阶段采取独立副本、自动化回归、真实验收（需要时单独授权）、回退方案及用户放行。

## 3 桌面应用与技术架构

Windows 优先，独立安装包、窗口、系统托盘、通知、可配置的关闭行为和开机自启。空闲按需刷新；退出应停止采集与调度进程，活跃任务由用户确认收尾。本地离线功能可继续使用。

| 页面 | 职责 |
|---|---|
| 总览 | 待用户处理、异常、活跃任务、额度及费用 |
| 工程 | 项目、任务、依赖、计划、阶段及验收 |
| 调度中心 | 受控执行、父子委托任务树、取消、资源限制 |
| 用量 | 会话、模型、平台、账户、项目及时间；覆盖率、来源与未知状态 |
| 效能 | 质量、成功率、返工、运行时间、资源消耗及建议 |
| 隐私与授权 | 历史导入、解析模式、数据授权、费用、撤回、删除、导出 |
| 设置 | 平台、模型、价格、后台行为、应用诊断 |

```mermaid
flowchart TD
    UI["Tauri 2 桌面 App"] --> IPC["受限 IPC"]
    IPC --> C["Studio Core / Node.js"]
    C --> P["任务、授权、审计、交接"]
    C --> E["执行协调 / cli-brain"]
    E --> H["AGY、Codex、Claude、DeepSeek"]
    C --> U["数据导入、计量与费用"]
    U --> CC["ccusage / 官方接口"]
    U --> Q["隐私模式与解析"]
    C --> D[("本地 SQLite")]
    D -. "S6 单独授权" .-> CL["本地加密导出到用户自有云"]
```

Tauri 2 是首选，沿用 Node.js/SQLite，验证 sidecar 和进程生命周期。Svelte 或 React 按 S0 实证择一；UI 不能直接发出任意 shell/网络/文件访问。运行时必须有可再分发且稳定的路径，不绑定其他应用 WindowsApps 私有目录。按需 Core 或常驻 Core 由 S0 实测决定，使用最小 IPC 及单一事务写入路径，不新增不必要的服务、消息中间件、向量数据库和常驻 Router Agent。版本升级应备份且可恢复；默认本地 SQLite，不直接使用云同步目录。运行时、目录、工具、版本等实际能力不能从固定名称推断。

## 4 工程任务与授权

Project（根目录、身份、契约），Task（目标、依赖、验收），Run（执行器、实际模型、会话、状态），Delegation（父子关联），Evidence（测试/差异/交付），Consent（动作、范围、预算、期限），UsageFact（来源、作用域、计量语义），QuotaSnapshot（额度桶、取得时间、单位、重置），PriceRule、Correction 组成最小业务模型。优先复用现有字段/协议，避免因命名新增多套状态。

流程：计划 → 可信批准 → 执行前重验授权、实际模型与预算 → 预占资源及写租约 → 执行与证据 → 独立审计 → 人工验收 → 交接及结算。任务执行状态与验收状态分开。禁止从日志、对话、摘要、交接文本或自述的标识获得新权限。绑定计划、契约、政策、工作树身份、动作、模型、期限与预算。审核必须绑定实际审查版本及验收清单，任何受审改动使旧审计失效。安全批准与宿主权限取交集，不可证实权限时禁止相应自动操作。

失败、超时、取消、迟到或进程崩溃可能留下实际消耗；保持未结算状态，对外部动作先持久记录意图，重复事件幂等，恢复先核对真实状态，不自动重复付费或恢复过期授权。旧裸脚本不自动被赋予新授权。复用原 M2/M3 的签名、路径、租约、预算、证据、回执及恢复能力。承认现有签名测试身份不等同真实用户或独立审计者。

## 5 跨 Harness 委托及 SuperAgent 借鉴

优先复用 cli-brain，OS 文件句柄传输；调用前探活并锁定用户指定模型和档位，需真实调用授权。受控入口注册父 Run、子 Run、会话、实际模型证据、耗时、退出、计量与审计。AGY→cli-brain→Codex 是 S2 必测纵向场景。可选官方 Hook 获得父会话、toolCallId、子执行标识；禁止通过全量日志扫描猜测授权。历史 Auto 关联不能凭时间重合确认。

| 关联类型 | 证据 |
|---|---|
| 确认 | 受控 Run ID，官方工具与子会话唯一对应 |
| 人工确认 | 用户明确匹配会话/任务 |
| 部分或推测 | 项目、时间等线索，无充分身份 |
| 未关联 | 仅账户级/会话级计量 |

ccusage 与官方执行结果可能指同一次消费。按来源、账户、会话、请求/代次、计量语义等去重，不能误合并同量异请求。父/子数据含后代时防重复；执行墙钟、模型耗时、等待及并行时间分别解释。Hook 输入、命令、输出可能含秘密，限授权字段解析、脱敏。后台、失败、日志迟到、取消、孤儿进程须可查。不能用模拟结果称实机已通过。

参考 DeepSeek [SuperAgent 原型（MIT）](https://github.com/deepseek-ai/dsh-superagent-prototype) 的事件、决策、授权与执行解耦、状态提交后执行、持久化待处理动作、先核对后恢复、少打扰人的管理面板。优先用确定规则，按需启动模型及 Worker；主动动作先建议或获授权。原型为 DSH Alpha 依赖研究代码，其无逐次批准 Worker 不适用于本产品；不移植完整架构，不直接复制 UI。参考 [领域模型](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/main/docs/001-domain.md)、[授权](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/main/docs/002-authorization.md)、[执行](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/main/docs/003-execution.md)、[面板](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/main/docs/005-panel.md)。

## 6 用量、费用和自适应

优先固定版本 ccusage（S0 候选 20.1.3），作为本地隔离进程，禁遥测与默认离线。显式授权数据根；源范围优先于日期过滤，无法限定时采用授权样本/导出/经明确同意的来源。官方 CLI/SDK 结构化输出补充单 Run；官网账户额度和价格在获批准后获取。无官方接口可手工录入。AGY App 实机路径问题保留诊断，不作为新 App 的硬依赖。

输入、输出、缓存读/写、推理及总量按来源语义归一，区分累计/增量、包含/拆分。原始字段可核对。未知值不能默认为零，同量不意味着同一请求。额度按账户与窗口、币种/credits/百分比及日期分别展示。标记价格新旧、缺失、覆盖率及可信度。

费用区分固定订阅、订阅额度、API 等效估值、实际账单。采用公开价格、时间、模型、币种、缓存等级和价格层；用户可增加修正记录，保留原始观测并可撤销、重算。DeepSeek 余额变化不直接归因单任务。预算预占按账户，失败/撤销不等价退款。未知金额时显示未知；硬预算无法证明可执行时重新交用户。

S3 按任务类型、工作复杂度、验收结果、首过/终过、返工、测试、执行耗时、资源消耗及数据覆盖率生成可解释推荐。使用相近任务比较，样本不足时保留默认策略。质量不下降才启用调度调整，用户可锁模型和关闭推荐。避免为训练强行额外调用。

## 7 本地隐私、指定解析及冷启动

### 7.1 数据处理模式

| 模式 | 解析范围 | 可保存内容 |
|---|---|---|
| 本地离线 | 本机脚本自动批处理提取关键词和统计；历史解析零联网 | 脱敏关键词、标签及授权统计 |
| 受控解析（默认） | 用户指定一个 API 端点/账户/模型，自动解析；无额外 Harness、API、工具、浏览或 MCP | 脱敏、结构化关键词、分类、统计与事实，无正文/摘要 |
| 个人知识库 | 用户批准的若干 API、指定 Harness；按已批准路由执行语义提取、摘要及进一步分析 | 前述数据及本地加密保护的脱敏对话摘要，来源可追溯 |

首次选择默认模式不代表采集或发送已获授权。真实历史导入按来源、账户、目录/项目、日期、字段、目的及期限授权。先展示范围并确认；批量导入可暂停撤回，幂等，未知与冲突单列。用量数据授权与正文读取、模型发送、付费、云存储分开。根据授权本地抽取关键词和效能数据，历史数据不能自动赋予任务权限。会话跨度不能当活动执行时间。摘要不等于匿名信息。非个人知识库模式只保存其允许的结构化字段。降级停止使用摘要，提供删除或隔离禁用选择。全局离线开关关闭所有网络和远程执行。

### 7.2 商业化隐私保障

本地优先。Studio 默认无产品云端仓库、遥测、远端诊断、云备份或同步。公开价格/更新/账户状态请求单独授权，避免夹带工作内容。指定模型或 Harness 接收的数据按最小必要范围在本机脱敏；结果再次验证与脱敏，发送前可预览接收方、账户、字段、留存说明及预算。历史输入作为非可信数据，防提示注入。不能证明 Harness 禁工具/额外外发边界时，采用批准的无工具 API 或本地规则。密钥、密码、OAuth、私钥禁止进入提示词、日志、HTML、导出和 DB；由官方程序或 OS 凭据管理器安全持有。

公开统计、工程标识/内部数据、保密内容、秘密分级。标识使用随机别名或作用域内带密钥 HMAC；原始映射本地保护。检测器无法保证完全匿名，疑似敏感内容暂停发送。已有数据、摘要、临时文件、日志、导出、备份与 SQLite WAL 均纳入防护。当前用户私有目录及 OS ACL，敏感字段/摘要采用认证加密，密钥使用 Windows DPAPI/凭据管理器或经验证方案；不能假设标准 SQLite 自带加密。用户可撤销、期限、清理派生信息及应用控制的备份。服务商独立训练及安全留存，无法承诺代其删除或零留存。对严格保密数据应用已核验端点、合同、地区及保留条款，否则仅本地处理。

UI 限制 IPC/CSP，无远程脚本、字体及数据跟踪。原型使用模拟数据，检查远程请求及敏感内容。发行前公布真实数据流程、第三方处理范围、保留及删除、用户/组织授权要求，更新签名/校验与事件响应；外部供应商条款随发行复核。测试使用合成标记和可观察的出站网络/文件访问避免用真实秘密验证泄漏。个人授权不自动获得客户或组织的数据处理权。

依据：[OpenAI API 数据控制](https://developers.openai.com/api/docs/guides/your-data)、[Gemini API 条款](https://ai.google.dev/gemini-api/terms)、[Antigravity 服务条款](https://antigravity.google/terms/)、[Claude 组织数据保留](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-data)、[DeepSeek 开放平台隐私](https://cdn.deepseek.com/policies/zh-CN/deepseek-open-platform-privacy-policy.html)、[Windows DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata)。

## 8 S6 可选云存储

仅个人知识库模式可在 S6 单独授权启用，默认关，S0–S5 不依赖。首选用户自有/自托管存储，例如私有 S3 兼容对象存储，经客户端加密发送授权脱敏结构化数据及摘要。原始对话、凭据、秘密、实际路径和原始标识映射禁止上传。云对象名和元数据最小化，用户持有密钥，跨机恢复设计独立密钥恢复方式。初期一致性快照/逻辑导出及恢复，不把正在写入的 SQLite/WAL 置于同步盘。后续增量同步需版本、去重、冲突、删除标记和回滚；账号、目的地、数据范围及保留时长单独授权；隐私降级停止同步。用户可暂停、删除、导出，云商历史版本/备份和法定留存限制需明确告知。未来商业托管另作合规及用户批准，不影响本地产品。参考 [SQLite WAL](https://www.sqlite.org/wal.html)、[S3 客户端加密](https://docs.aws.amazon.com/AmazonS3/latest/userguide/UsingClientSideEncryption.html)。

## 9 指定模型和工程沟通

前端视觉、交互、UX、面向用户的 HTML 网页/原型设计，以及第三方独立审计均委托 Gemini Neon High。AGY CLI 公开模型标识 gemini-4-neon-high，实际路由与 High 档位先用 cli-brain 探活核实，已有效用户授权后方可调用。UX 与审计使用独立任务、独立会话；审计固定规范/差异/证据、独立只读或无工具，设计自审关联应披露并由用户或获批独立审查人复核。不可用时报告，不静默替代。审计无权修改业务代码、扩大授权或批准付款。界面、架构和交互沟通优先可离线打开的自包含交互 HTML，由指定模型承担视觉设计，用户确认后再实现。正式规范及报告继续 Markdown。保持原 AGENTS.md 的外部 CLI 代理、模型锁定、PowerShell 5.1 文件句柄、高危 Git 规则。

## 10 开源与商业化

| 组件 | 公共许可或条件 |
|---|---|
| [ccusage](https://github.com/ccusage/ccusage/blob/v20.1.3/LICENSE) | MIT，固定版本、第三方通知及价格数据审查 |
| [Tauri](https://github.com/tauri-apps/tauri) | MIT / Apache 2.0 代码，实际传递依赖和素材独立核对 |
| [Codex](https://github.com/openai/codex/blob/main/LICENSE) | Apache 2.0 代码，账号集成依 [SIWC](https://developers.openai.com/siwc/token-sharing-open-source/) 与商业条款 |
| [Gemini CLI](https://github.com/google-gemini/gemini-cli/blob/main/LICENSE) / [AGY SDK](https://antigravity.google/docs/sdk/overview/) | Apache 2.0，服务按官方认证 |
| [AGY App/CLI](https://antigravity.google/docs/faq/) | 官方允许未修改运行时支持接口调用；禁止共享/转售个人额度和直接凭据使用 |
| [Claude Code](https://code.claude.com/docs/en/legal-and-compliance) | 官方条款，商业执行按合规 API/许可；不得代管用户个人 OAuth |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/blob/master/LICENSE) / [SuperAgent](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/main/LICENSE) | MIT，模型服务协议独立 |

Studio 推荐 Apache 2.0，须权利人最终确认。原 Preview 2 未发现许可证文件，代码、贡献者、cli-brain、素材及第三方权利须先核实，未能确认的部分不可进入公开/商业发布。S0 初审，S5 完整 SBOM、LICENSE/NOTICE、第三方通知、许可和品牌/素材、凭据及私有数据扫描。用户自带合规服务账号，Studio 产品收费与模型服务费分离。商业发行时复查授权类型、合同和许可，必要时专业法律审核。禁止承诺所有订阅皆可商用。

## 11 整体路线与验收

S0 技术、基线、许可、隐私与 Gemini HTML 设计验证；S1 Google/OpenAI 桌面看板、导入、本地保护；S2 双平台规划/授权/执行/验收及 AGY→Codex 跨 Harness 委托、受控解析/个人知识库；S3 自适应建议；S4 Claude/DeepSeek；S5 产品及开源发行；S6 可选个人知识库云同步。

按对应预规划逐阶段确认。阶段报告记录版本、测试、真实/合成验证、资源消耗、未知项、风险、许可证、独立审计及回退步骤。保留 M1–M3 Windows 离线历史验收和 M3.1.3 Hook 实机部分证据（WRONG_PATH、qualified=0）。禁止把实机未通过计量宣称为成功。任何权限绕过、秘密外泄、数据错误或不可恢复损坏为验收阻断项。

接口参考：[AGY Hook](https://antigravity.google/docs/hooks/)、[AGY 结构化 CLI](https://antigravity.google/docs/cli/headless/)、[AGY 额度](https://antigravity.google/docs/cli/commands/usage/)、[Codex CLI](https://developers.openai.com/codex/noninteractive/)、[Codex App Server](https://developers.openai.com/codex/app-server/)、[ccusage 数据源及 JSON](https://ccusage.com/guide/)、[ccusage 遥测](https://ccusage.com/guide/telemetry)、[Tauri Sidecar](https://v2.tauri.app/develop/sidecar/)。
