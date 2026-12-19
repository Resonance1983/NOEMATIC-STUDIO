# Studio 本地核心

Windows，Node 24.24、Windows PowerShell 5.1、Git for Windows 默认安装目录。无需桌面、网络、插件或 Hook。在仓库根运行 node studio/test.mjs 验证。运行时复用 work/s0-baseline/m3/core/protocol.mjs，需保留相对目录。项目数据不进入 Git。

## 连接 AGY 或 Codex

向宿主进程提供 NOEMATIC_ROOT（此仓库根）和 STUDIO_HOME（例如本机 LocalAppData 下新的独占目录，父目录须存在，不能在目标工程里）。按需将 skill/SKILL.md 复制到目标项目 .agents/skills/studio/SKILL.md，遇同名文件先停下比较。两个宿主共享相同目录，确认各自能发现 studio 后再试用。卸载仅移除自己安装且内容未变化的那一份。此仓库不自动修改宿主。

在目标项目根，Node 24 示例（代码在受信终端执行，参数通过 stdin 传入）：

~~~js
const call = (method,data={}) => require('child_process').spawnSync(process.execPath,
  [require('path').join(process.env.NOEMATIC_ROOT,'studio/cli.mjs')],
  {input:JSON.stringify({schemaVersion:1,requestId:crypto.randomUUID(),method,data}),encoding:'utf8'}).stdout
console.log(call('project.bind'))
console.log(call('handoff.resume'))
~~~

新私有目录与旧 M3 数据隔离。移动、换工作树或目录被替换时不自动继承旧绑定。恢复比较 Git 状态和最多 16 个明确列出的常规文件内容，不保证感知未列文件的所有变化。每次提交是短 SQLite 事务，重复请求返回原回执。只有当前系统用户可访问私有目录，同用户恶意进程不在隔离保证内。暂停服务并核对无写入后备份整个目录，回退时切回旧目录，勿直接同步运行中的库。

## S1B 个人知识

知识库在同一私有目录内。按模型、版本、宿主、任务聚合个人评价，返回汇总不返回其他项目明细。reference.record 接受 model、task、date、source、value、synthetic。来源仅支持 Arena-WebDev-Frontend 的名次或 SWE-bench-Verified-mini 解决率百分比。手动快照未核验时不得当作官方数据。评分数据和公开快照不混算。

ccusage.mjs 的 fromReport(host, report) 只映射已获准、已限定到当前项目的 ccusage session JSON，返回 usage.preview 的 data。仅在用户确认预览后向 usage.import 提交同一 data 加 review 摘要。review 负责检查输入变化，不能作为安全授权证明。无后台读取。usage.delete 仅删除当前项目指定 host 的用量条目。usage.stats 按会话最后活动日期分组，不是逐日增量。price 可按单宿主传入 {currency:'USD',perMillion:10,effective:'2026-01-01'} 试算综合单价，非实际账单。无价返回 null。

运行 node studio/knowledge.test.mjs。反馈回执只留请求散列，重复 requestId 拒绝重写，回读用 model.compare。合成测试目录在系统临时目录，真实历史接入、界面联动和系统级加密另验。

## S2 受限协作

运行 node studio/demo.mjs 可在全新临时目录体验跨进程接续、文件变更、个人评分与组队建议。node studio/collaboration.test.mjs 验证 H10–12 的合成范围。

team.plan 先排除无权、不可用和单次超预算候选，排序优先个人同类证据，再参考非合成公开值，最后比较成本。小样本不可当成统计证明，分工与全部预算由当前 Manager 决定。参见 skill/SKILL.md。

delegation.run 在默认 CLI 中拒绝执行。installBridge 仅供独立可信宿主接入，不能从请求体加载密钥、程序路径或授权。测试夹具使用临时签名身份、合成子进程和模拟预算，不验证真实外部 CLI、计费或审计沙箱。持久层将签名状态变化和预算写入同一事务。未知结果保留预占，重复结算校验一致性，超支或暂停后归入人工核对。只读状态通过 delegation.status 接受 run 查询。未来接入须使用可信配置、模型探活、不可伪造的用户意图与只读环境，不能把模拟器当成生产后端。