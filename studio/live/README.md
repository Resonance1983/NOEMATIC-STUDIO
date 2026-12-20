# S1/S2 Windows 实机验证

这是固定合成任务联调器。运行外部 CLI 会使用账户额度，须取得当次授权。非生产路由，不会自动获取历史、修改全局设置或执行模型给出的命令。CLI 模型锁定为 gemini-4-neon-high 与 gpt-6.3-astra。真实账单未知。

## 环境

Windows PowerShell 5.1、Node 24.24、已登录的两端 CLI。用隔离 AGY 安装及与其同目录的 isolated-home。STUDIO_AGY 和 STUDIO_CODEX 为可执行文件绝对路径。STUDIO_LAB 必须为仓库外的全新专用目录。不可把旧库、账号、提示或历史文件放入其中。所有命令从仓库根运行。每步仅在前一步成功后进行，避免自动重试。

1. node studio/live/cli-brain.mjs init 创建合成项目、禁工具设置及 .agents/agy-studio/contract.json。执行同一脚本的 probe AGY 和 probe Codex。核对实际模型和精确口令。
2. 依次运行 node studio/live/relay.mjs outbound、return、resume（三次）。适配器加载共用 Skill 和受限项目快照，校验模型产生的结构化动作后才向本地 CLI 发送。随机标记用于检查真实跨进程接续。
3. node studio/live/delegate.mjs delegate 限定 AGY → Codex → AGY 的分词任务。动态密钥仅代表本次测试适配器分配的角色，不代表第三方可信身份或用户签名。预占为本地软上限；无法保证供应商硬停。失去回执时禁止盲目重跑。生产 delegation.run 仍关闭。
4. node studio/live/discover.mjs 单独测试项目技能描述是否被发现。node studio/live/cli-brain.mjs skills 与 explicit 分别验证 Codex 的项目技能列表与显式入口。不要把适配器注入 Skill 等同于自动触发。
5. node studio/live/recovery.test.mjs 仅离线运行。它在自己的临时库中断写入，验证只读拒绝、显式恢复、目录替换及伪授权拒绝。

S2 桌面联调从 studio/desktop 执行 node prepare.mjs 复用已评审原型，再用 cargo build --locked 构建。将 studio-live.exe 和 Node 24 的 node.exe 放入本次 STUDIO_LAB 根。按源相对路径保留 studio/{core.mjs,private.ps1,collaboration.mjs,desktop/read.mjs,desktop/meter.mjs} 以及 work/s0-baseline/m3/{core/protocol.mjs,core/workspace.mjs,core/policy.mjs,scripts/contract.mjs}。本地运行 studio-live.exe --check 自动检查项目页、用量筛选和只读摘要。普通打开无需模型与网络。仅面向本次两版交接及一条委派，版本方向与回执清单按固定测试定义。禁止将真实项目套用本夹具。