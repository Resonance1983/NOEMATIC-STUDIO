## Noematic Studio v1.1.0

面向 **Google Antigravity** 的轻量多智能体工程协作插件功能升级版。本次重点升级模型顾问的分层预算算法、订阅额度保护、候选透明比选与按需团队自由拼装。

### v1.1.0 主要更新
- **25 模型 / 9 家族权威基准矩阵**：内置基线刷新至 25 款主流模型（补齐 `relativeCost` 相对单价系数与人民币参考单价）；5 个国产渠道（`kimi` / `qwen` / `glm` / `minimax` / `hunyuan`）默认关闭按需启用或经中转站放行，不打扰零配置或纯中转站用户；插件升级后自动采用更新的内置快照，无需手动覆盖缓存。
- **角色杠杆分层与按单价缩放惩罚**：将低频高杠杆角色（`architect` / `auditor`）与高吞吐主力角色（`manager` / `executor` / `frontend` / `tester`）差异化控费，解决按量/中转 `balanced` 模式下主力角色容易无脑落入最贵旗舰的问题。
- **订阅制智能护额度（中水位提前刹车）**：订阅通道充裕时轻节流（`0.35×`）不浪费月费；当 5h / 周余量跌入中水位（`<50%`）自动温和降档（`0.65×`，标注「中水位节流」），把旗舰额度优先留给架构与独立审计；低水位（`<20%`）继续自动避让或切备用中转站。
- **候选实测算分表**：未锁定角色若存在 ≥ 3 个与第 1 名分差 ≤ 1.0 分的候选模型，自动附带完整算分拆解表（含角色分、性价比、调价/加分、惩罚与实时计费/余量参考），方便用户横向比选。
- **团队角色自由拼装**：`planning.md` 团队模板明确定位为推荐参考而非强制要求，`model-advisor` 新增 `--roles` 支持按需自由组合参与角色（如 `manager,executor`），同时补全多厂商中转站分组键隔离。

### 安装 / 升级方式
1. 下载下方 `noematic-studio-v1.1.0.zip`，将压缩包内的 `noematic-studio/` 文件夹解压覆盖到 `~/.gemini/config/plugins/`（Windows 为 `C:\Users\<你的用户名>\.gemini\config\plugins\noematic-studio`）；
2. 在 Antigravity 的 **Customizations → Installed** 确认已启用 **Noematic Studio**（若未刷新，重启一次客户端即可）；
3. 已有项目直接继续使用，个人偏好与全局配置（`~/.agents/global/`）不受升级影响。

> 附件包含 `SHA256SUMS.txt` 可供校验包体完整性；本项目基于 **MIT License** 开源。
