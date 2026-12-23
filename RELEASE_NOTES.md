## Noematic Studio v1.2.0

面向 **Google Antigravity** 的轻量多智能体工程协作插件架构升级版。本次彻底解耦**公共客观模型库**与**个人供给账单配置**，统一供给模型、精简算分公式，并新增汇率自动探测与自定义 TTL 能力。

### v1.2.0 主要更新
- **三层彻底解耦（公共事实 / 个人供给 / 项目契约）**：
  - `defaults/authority-models.json` 升级至 `schemaVersion: 2`，只保留 25 款模型的纯 7 维客观能力分与原生官方牌价（欧美 `USD` / 国产 `CNY`），彻底剥离个人展示字串与易倒挂的手工档位；
  - 个人配置升级为白名单式统一供给模型 **`advisor.providers[]`**（统一官方订阅、按量 API 与多中转站，支持倍率 `multiplier`/`multipliers` 与直接单价 `pricing` 覆盖，强制剥离任何密钥与内网 URL，同时 100% 向下兼容旧版 `channels` + `relays` 配置）；
  - 分组键从公共模型矩阵动态派生，新增厂商不再需要手工维护 `GROUP_KEYS` 或长串 `disabled` 列表。
- **单一连续对数成本算分（消灭 4 重价格叠罗汉）**：
  - 综合分收口为 `roleScore + costAdj + quotaAdj + crossFamilyBonus`；按量/中转按你的真实折后单价一次性折算（特惠中转旗舰不再被人工标签误伤）；
  - 同模型存在未告急的官方订阅时强制优先吃包月不乱花中转钱，跌入低水位（`<20%`）自动无感切备用中转；中水位（`<50%`）自动温和节流保护 5h/周额度。
- **汇率自动探测与可定制刷新周期（TTL）**：
  - 默认 TTL：**权威评分 3 天**、**USD/CNY 汇率 12 小时**、**订阅额度 30 分钟**，均支持通过 `--set-ttl` 或对话随时自定义；
  - 汇率断网零阻塞降级至本地缓存/兜底值，显式锁定汇率（`--set-fx-rate`）后跳过网络探测，支持实时在 `CNY` / `USD` 间切换展示。

### 安装 / 升级方式
1. 下载下方 `noematic-studio-v1.2.0.zip`，将压缩包内的 `noematic-studio/` 文件夹解压覆盖到 `~/.gemini/config/plugins/`（Windows 为 `C:\Users\<你的用户名>\.gemini\config\plugins\noematic-studio`）；
2. 在 Antigravity 的 **Customizations → Installed** 确认已启用 **Noematic Studio**（若未刷新，重启一次客户端即可）；
3. 已有项目与个人配置（`~/.agents/global/`）自动兼容，无需手动迁移。

> 附件包含 `SHA256SUMS.txt` 可供校验包体完整性；本项目基于 **MIT License** 开源。
