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