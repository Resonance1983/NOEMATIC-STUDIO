# Studio Core M3 · Windows 离线用量与交接

从已验收 M2 复制。请勿安装此开发包或覆盖用户插件。运行 `node tests/run.mjs` 可复验，测试只生成合成项目和临时密钥。Windows 本地固定盘、Node 24.22.3、Git for Windows、Program Files 下的 PowerShell 7，短路径更稳妥。无 npm 依赖。旧接口及授权约束见 [M2](docs/M2.md) 和 [M1](docs/M1.md)。四入口不变，以下为内部集成协议。

## 本地顺序

1. 在独立 STUDIO_HOME 完成 M2 计划、workflow.init 和公钥配置。先做 storage.backup 并验证，无活动租约时执行 `node scripts/studio.mjs usage.init <root> <requestId>`。此操作升级整个隔离库至 v3，此后各项目需分别启用限额。升级自身不授予任何读取权。旧版请使用升级前的副本。
2. 用 `node scripts/studio.mjs usage.stats <root> <requestId>` 读版本、来源、预占、统计和最后一次交接。写操作为 `usage.apply <root> <requestId> -`，从标准输入传 JSON。按 core/policy.mjs 的 signedBytes 给完整请求签名，沿用 M2 的 instance、projectId 和 Ed25519 owner。公共字段 action、actor、signature、version、until。version 取用量版本，until 为未来五分钟内的 Unix 毫秒。重复请求只确认幂等，不能恢复已撤销权限。
3. enable 需 cap 正整数。项目只设一个 offline 账户。M2 的 start 在同一事务内增加预占。失败、暂停、取消不会自动退款。M2 原授权累计估算上限独立保留。
4. consent 需 file 本地规范绝对 JSONL 路径、session 稳定不透明别名、kind、window、secondary 布尔值、triggers 数组和 expires 毫秒。返回 sourceId。只批准可信导出，勿复用可被第三方改写的路径。触发项可选 manual、SessionStart、PostInvocation。window 用字符串 new、30、90 或 all。new 从 EOF 开始，文件身份或检查点异常时停止。时间窗口按授权时点向前取天数，无可验证时间则跳过。按日过滤仍需本地解析该文件，若不允许读取范围外字节，请先提供限界导出。all 包括该路径后续新增和轮换，直至撤权或过期。仅一次导入请立即 revoke 并传 sourceId。
5. `usage.pull <root> <requestId> -` 只接收已授权 sourceId、trigger 和 file。more 为真时重试。每批最多 512 KiB，单行上限 256 KiB。保留未结束行，统计异常类别，不存原文。可选 scripts/agy-usage.mjs 接收 sourceId 和事件名两个参数，在项目根通过 stdin 读取 transcriptPath，由宿主异步调度，每次最多四批。不自动注册，无轮询。撤权在当前事务后生效。实际宿主事件与路径仍需实测。
6. agy 读 PLANNER_RESPONSE 的 step_index、model、request_id 和 Token 分量。默认仅账户归集。只有专用会话、有效租约和 new 才可显式指定 run，结束后改走人工回执。receipt 和 api 是本地规范化证据格式，无网络客户端。示例见 tests/m3.test.mjs。必须保证导出只属于指定 run。secondary 用于附属来源，无请求关联则跳过。无请求 ID 时依赖稳定会话和步骤编号，同键不同量隔离。累计计数要求从该代开始的完整基线。冲突或字段变更时停止来源并人工核实。观察分量不相加推断账单，knownTokens 仅汇总有明确总量的合格项。
7. M2 释放租约后，settle 传 run、stats 中该 run 的 basis、核实的 tokens 和 evidence 的 SHA-256。缺总量时只凭人工核实的签名回执结算。迟到数据改变 basis 会重新保留预算并要求复核。handoff 传 planId、stageVersion，阶段可为暂停、失败、取消、待审或完成。只保存状态摘要，实际目标由 planId 和 planHash 回查。stale 只检测阶段及回执变化，恢复必须另做 M2 工作树及授权校验。

测试签名示例见 tests/meter.mjs。测试角色均为模拟，不能用作生产可信身份。此版本未实现真实派发、定价或跨项目额度共享。不要把授权文件、私钥、真实记录放入源码、测试日志或模型上下文。
