---
schema: noematic-studio-handoff/v1
project: "<项目名>"
updated_at: "<YYYY-MM-DDTHH:mm:ss+08:00>"
workspace_root: "<当前工作区绝对路径>"
target_repo: "<实际施工仓库绝对路径>"
branch: "<Git 分支名>"
head: "<Git HEAD 短哈希>"
stage: "<当前所处批次或阶段，如 Batch 1 已完结 / Batch 2 待启动>"
status: "<paused | in_progress | ready_for_audit | completed>"
next_action: "<下一会话恢复后的第一动作（一句说清）>"
---

# Noematic Studio 跨会话交接包

> 本文件供新会话 1 次 `read_file` 秒级接管。严格保持精炼（建议 2k–4k Token），只记录定稿结论、约束与指针，不抄源码或过程流水账。

## 1. 项目坐标与硬红线
- **工作区 / 目标仓库**：`<路径>`（Git 分支 `<branch>`，`HEAD = <hash>`，工作树状态 `<clean / dirty>`）
- **绝对禁区**：`<不可修改的目录、禁止 git push、禁止的外部操作等>`
- **发布产物 / 运行入口**：`<如有构建产物或快捷方式，写明绝对路径>`

## 2. 已批准的团队与模型锁死表
- **协作模式**：`<轻量 Subagent (R1) / run_workflow / Swarm>`

| 角色 | 模型 / CLI 命令 | 职责与权限边界 |
| --- | --- | --- |
| Manager | `<模型>` | 规划、绿道微调、调度、集成与图谱同步 |
| Executor | `<模型或 CLI 命令>` | 按任务边界实现改动并补齐模块单测 |
| Auditor | `<模型或 CLI 命令>` | 严格只读，独立按证据给出验收裁决 |

## 3. 里程碑进度与当前暂停点
- **已完成**：`<已验收批次、核心交付、审计裁决与关键 commit>`
- **当前暂停点**：`<为什么暂停、当前状态>`
- **下一批待办范围**：`<下一阶段核心清单>`

## 4. 已拍板的关键决策与用户偏好
- `<决策 1：写清结论，避免新对话重复追问或推翻>`
- `<决策 2>`

## 5. 关键产物与索引指针（按需读取，不抄全文）
- 项目机器契约：`<项目目录>/.agents/noematic-studio/contract.json`（兼容既有 `.agents/agy-studio/contract.json`；锁定模型、三档红线与禁写目录）
- 预规划文档：`<绝对路径>`
- 视觉原型 / 规格：`<绝对路径>`
- CodeGraph 索引：`<项目目录>/.codegraph`（状态：已同步 / 待同步）
- 项目错题本：`<项目目录>/.agents/noematic-studio/PITFALLS.md`（兼容既有 `.agents/agy-studio/PITFALLS.md`）

## 6. 未清零遗留与本机环境坑速查
- **滞后处理的 P2 审查项（记录在案、暂不处理）**：`<对抗性审查中记录的 P2 问题/阻塞，注明来源阶段、位置与滞后原因>`
- **待收口遗留**：`<如非阻塞 Warning、延后优化项>`
- **环境坑**：`<如缺少某 CLI、正确工程文件路径、特殊环境变量>`

## 7. 恢复校验与第一步指令（Next Action）
1. 核对目标仓库当前 `git rev-parse --short HEAD` 与本页 `head` 是否一致，确认项目 `contract.json` 有效；若用户期间有手动改动，先做增量盘点并保护改动。
2. `<明确说明：继续保持暂停等用户指令，或直接启动哪一项任务>`
