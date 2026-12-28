import { loadGuardConfig } from './runtime-config.mjs';

export function normalizeLang(raw) {
  if (typeof raw !== 'string') return null;
  const match = raw.trim().toLowerCase().match(/^(zh|en)(?:[-_][a-z0-9]+)*$/);
  return match?.[1] ?? null;
}

export function detectSystemLang(env = process.env) {
  const locale = env?.LC_ALL || env?.LC_MESSAGES || env?.LANG;
  const active = locale && !/^(C|POSIX)$/i.test(locale) ? locale : Intl.DateTimeFormat().resolvedOptions().locale;
  return /^zh/i.test(active) ? 'zh' : 'en';
}

export function resolveLang({ language, configLanguage, globalDir, env = process.env } = {}) {
  const configured = configLanguage !== undefined
    ? normalizeLang(configLanguage)
    : normalizeLang(loadGuardConfig(globalDir ? { globalDir } : {}).advisor?.display?.language);
  return normalizeLang(language) ?? normalizeLang(env?.NOEMATIC_LANG) ?? configured ?? detectSystemLang(env);
}

function normalizeCurrency(value) {
  const upper = typeof value === 'string' ? value.toUpperCase() : '';
  return ['CNY', 'USD'].includes(upper) ? upper : null;
}

export function resolveDefaultCurrency({ currency, lang, globalDir, env = process.env } = {}) {
  const explicit = normalizeCurrency(currency);
  if (explicit) return explicit;
  if (currency == null || currency === '') {
    const configured = normalizeCurrency(loadGuardConfig(globalDir ? { globalDir } : {}).advisor?.display?.currency);
    if (configured) return configured;
  }
  return resolveLang({ language: lang, globalDir, env }) === 'zh' ? 'CNY' : 'USD';
}

const messages = {
  'config.invalidLanguage': ['Unknown language {language}; choose auto | en | zh', '未知语言 {language}，可选 auto | en | zh'],
  'config.invalidCurrency': ['Unknown currency {currency}; choose auto | CNY | USD', '未知币种 {currency}，可选 auto | CNY | USD'],
  'config.invalidTtlFormat': ['Invalid TTL duration: {raw} (examples: 30m / 12h / 1d)', '无效的 TTL 时长: {raw}（示例: 30m / 12h / 1d）'],
  'config.ttlPositive': ['TTL must be greater than 0: {raw}', 'TTL 必须大于 0: {raw}'],
  'config.quotaTtlRange': ['Quota TTL must be between 1 minute and 7 days: {raw}', '配额 TTL 需在 1 分钟到 7 天之间: {raw}'],
  'config.ttlRange': ['TTL must be between 15 minutes and 30 days: {raw}', 'TTL 需在 15 分钟到 30 天之间: {raw}'],
  'config.invalidTokens': ['Invalid token value: {raw}', '无效的 token 数值: {raw}'],
  'config.invalidPreset': ['Unknown preset {preset}; choose A / B / C', '未知档位 {preset}，可选 A / B / C'],
  'config.hardLessThanSoft': ['Hard warning threshold must be >= soft threshold', '强提醒阈值必须大于等于软提醒阈值'],
  'config.invalidToggle': ['Expected on or off', '请传 on 或 off'],
  'config.invalidPonytailMode': ['Expected compact or full', '请传 compact 或 full'],
  'config.emptyInbox': ['Inbox path cannot be empty', '收件箱路径不能为空'],
  'config.invalidBudget': ['Unknown budget mode {mode}; choose saver | balanced | quality', '未知预算倾向 {mode}，可选 saver | balanced | quality'],
  'config.invalidFxRate': ['Invalid FX rate {raw}; provide a number between 3 and 15, or auto', '无效汇率 {raw}，请传 3–15 之间的数字或 auto'],
  'config.invalidTtlKind': ['Unknown TTL kind {kind}; choose authority | fx | quota (e.g. --set-ttl authority=12h)', '未知 TTL 类型 {kind}，可选 authority | fx | quota（示例: --set-ttl authority=12h）'],
  'config.invalidChannel': ['Invalid channel name: {host}', '无效渠道名称: {host}'],
  'config.invalidChannelMode': ['Unknown billing mode {mode}; choose subscription | payg | disabled', '未知渠道计费模式 {mode}，可选 subscription | payg | disabled'],
  'config.providerArgRequired': ['{flag} requires a provider JSON string or file path', '{flag} 需要传入供给配置 JSON 或文件路径'],
  'config.providerMustBeObject': ['Provider config must be a JSON object', '供给配置必须是 JSON 对象'],
  'config.providerNeedsId': ['Provider config must include id or name', '供给配置必须提供 id 或 name'],
  'config.providerIdRequired': ['{flag} requires a provider id', '{flag} 需要提供供给 id'],
  'config.toggleProviderUsage': ['Usage: {flag} <id> on|off', '用法: {flag} <id> on|off'],
  'config.providerNotFound': ['Provider not found: {id}', '未找到供给源: {id}'],
  'config.autoInboxRemoved': ['Inbox creation is now explicit; use --init-inbox "<workspace>" or /noematic-studio-init', '收件箱改为显式创建，请使用 --init-inbox "<workspace>" 或 /noematic-studio-init'],
  'config.unknownFlag': ['Unknown option: {flag}', '未知参数: {flag}'],
  'config.hooksFileRequired': ['--hooks-file requires a path', '--hooks-file 需要传入文件路径'],
  'config.missingHookGroup': ['Missing hook group: {id}', '缺少 Hook 分组: {id}'],
  'config.planUsage': ['Usage: --set-plan <id>=<plan|none>', '用法: --set-plan <id>=<套餐|none>'],
  'config.invalidPlan': ['Invalid subscription plan: {plan} (supported: {valid}, or none to clear)', '无效订阅套餐名: {plan}（支持: {valid}，或传 none 清除）'],
  'config.planSubscriptionOnly': ['Provider {id} is not a subscription provider; cannot set plan', '供给源 {id} 不是订阅制渠道，无法设置套餐档位'],
  'config.poolWeightUsage': ['Usage: --set-pool-weight <id>=<0.2-10|auto>', '用法: --set-pool-weight <id>=<0.2-10|auto>'],
  'config.invalidPoolWeight': ['Invalid pool weight {raw}; provide a number between 0.2 and 10, or auto', '无效额度池权重 {raw}，请传 0.2–10 之间的数字或 auto'],
  'config.poolWeightSubscriptionOnly': ['Provider {id} is not a subscription provider; cannot set poolWeight', '供给源 {id} 不是订阅制渠道，无法设置额度池权重'],
  'config.hooksSyncHint': [
    'Installed hooks.json differs from guard-config.json ({groups}); run `node "{script}" --sync-hooks` to eliminate idle hook overhead.',
    '检测到已安装插件 hooks.json 与 guard-config.json 开关不同步（{groups}），可运行 `node "{script}" --sync-hooks` 同步以减少空跑开销。',
  ],
  'contractGuard.globalPolicySource': ['global guard policy (~/.agents/global/guard-policy.json)', '全局守卫策略 (~/.agents/global/guard-policy.json)'],
  'contractGuard.projectContractSource': ['project contract ({project})', '项目契约 ({project})'],
  'contractGuard.execExternal': [
    'Delegate via Yellow Lane to noematic-studio-executor (locked to {cli} / {model} via cli-brain exec), then run independent read-only audit.',
    '请按黄道标准派发 noematic-studio-executor（契约锁定 {cli} / {model}，经由 cli-brain exec 执行），交付后再走独立只读审计。',
  ],
  'contractGuard.execMcp': [
    'Delegate via Yellow Lane to noematic-studio-executor (locked to mcp_cli / {model}, command: {command}), then run independent read-only audit.',
    '请按黄道标准派发 noematic-studio-executor（契约锁定 mcp_cli / {model}，命令：{command}），交付后再走独立只读审计。',
  ],
  'contractGuard.execDefault': [
    'Delegate via Yellow Lane to noematic-studio-executor for implementation and unit tests, then run independent read-only audit.',
    '请按黄道标准派发 noematic-studio-executor 完成实现与自测，再经独立只读审核。',
  ],
  'contractGuard.forbiddenWrite': [
    '[Noematic Studio Write Protection] Blocked write to read-only directory: {target} (matched forbiddenWriteRoots: {root} in {source}). Verify you are editing inside the intended repository.',
    '[Noematic Studio 写保护红线] 已拦截对只读禁止目录的写入：{target}（命中 {source} 的 forbiddenWriteRoots: {root}）。请核对目标路径是否在正确工作仓内。',
  ],
  'contractGuard.strayRoot': [
    '[Noematic Studio Layout Guard] Do not place {file} at the repository root; write it to {expected} instead.',
    '[Noematic Studio 目录规范] 禁止在项目根目录散落 {file}，请统一写入 {expected}。',
  ],
  'contractGuard.protectedPath': [
    '[Noematic Studio Lane Guard] Main-session Manager cannot directly edit protected file `{rel}` in Green Lane (matched protectedPaths: "{pattern}"). {hint}',
    '[Noematic Studio 黄道红线拦截] 主会话 Manager 不得在绿道直接修改受保护文件：{rel}（命中项目契约 protectedPaths: "{pattern}"）。{hint}',
  ],
  'contractGuard.exceedGreenMax': [
    '[Noematic Studio Lane Guard] Main-session edits touch {count} source files this turn (exceeds greenMaxFiles={max}: {files}). {hint}',
    '[Noematic Studio 绿道文件数超限拦截] 本轮主会话拟修改 {count} 个源码文件（已超项目契约绿道上限 greenMaxFiles={max}：{files}）。{hint}',
  ],
  'contractGuard.invalidContract': [
    '{message}. Fix the project contract and run contract.mjs validate first.',
    '{message}。请先修复契约并运行 contract.mjs validate。',
  ],
  'sync.dirMissing': ['{dir} does not exist', '{dir} 不存在'],
  'sync.claudeNotSelected': ['claude was not selected in --targets', '未在 --targets 中选择 claude'],
  'sync.claudeParseError': ['Failed to parse ~/.claude/settings.json; original file kept: {error}', '~/.claude/settings.json 解析失败，已保留原文件：{error}'],
  'sync.claudeRootInvalid': ['~/.claude/settings.json root is not a JSON object; write aborted', '~/.claude/settings.json 根节点不是 JSON 对象，已中止写入'],
  'sync.claudeHooksInvalid': ['~/.claude/settings.json hooks field is not an object; write aborted', '~/.claude/settings.json 的 hooks 字段不是对象，已中止写入'],
  'sync.claudePreToolInvalid': ['~/.claude/settings.json hooks.PreToolUse is not an array; write aborted', '~/.claude/settings.json 的 hooks.PreToolUse 不是数组，已中止写入'],
  'sync.pitfallRequired': ['Provide a concise pitfall entry to append', '请提供要沉淀的通用避坑条目文本'],
  'sync.pitfallHasMarker': ['Pitfall entry cannot contain managed block markers', '避坑条目不能包含受管区块起止标记'],
  'sync.pitfallMissingEnd': ['{file} is missing closing marker {marker}', '{file} 缺少结束标记 {marker}'],
  'sync.unknownTarget': ['Unknown target: {target}', '未知同步目标: {target}'],
  'sync.targetsRequired': ['--targets requires a comma-separated list or all', '--targets 需要传入逗号分隔的目标列表或 all'],
  'config.helpUsage': ['Usage: node scripts/config-cli.mjs [options] (legacy entry: context-guard.mjs)', '用法: node scripts/config-cli.mjs [选项]（兼容旧入口 context-guard.mjs）'],
  'config.helpDisplay': ['  --set-budget saver|balanced|quality | --set-language auto|en|zh | --set-currency auto|CNY|USD | --set-fx-rate <num|auto>', '  --set-budget saver|balanced|quality | --set-language auto|en|zh | --set-currency auto|CNY|USD | --set-fx-rate <数字|auto>'],
  'config.helpTtl': ['  --set-ttl <authority|fx|quota>=<e.g. 12h / 30m / 1d>', '  --set-ttl <authority|fx|quota>=<如 12h / 30m / 1d>'],
  'config.helpPlan': ['  --set-plan <id>=<plan|none> | --set-pool-weight <id>=<0.2-10|auto>', '  --set-plan <id>=<套餐|none> | --set-pool-weight <id>=<0.2-10|auto>'],
  'config.helpAliases': ['  (legacy aliases: --set-channel / --upsert-relay(-file) / --toggle-relay / --remove-relay)', '  （兼容旧别名: --set-channel / --upsert-relay(-file) / --toggle-relay / --remove-relay）'],
  'quota.reset': ['resets {hhmm}', '{hhmm} 重置'],
  'quota.unavailable': ['{host} quota unavailable', '{host} 配额未探测'],
  'preferences.categoryComment': ['Max 5 items per category', '每类上限 5 条'],
  'preferences.categoryLimit': ['Category count out of bounds', '分类数量超限'],
  'preferences.itemLimit': ['{name} exceeds item limit', '{name} 条目超限'],
  'preferences.help': [
    'Usage: node scripts/preferences.mjs <init|list|validate|digest|add|replace|remove> [--category "<name>"] [--index <1-5>] [--text "<item>"] [--lang en|zh] [--file "<path>"] [--json]',
    '用法: node scripts/preferences.mjs <init|list|validate|digest|add|replace|remove> [--category "<分类>"] [--index <1-5>] [--text "<内容>"] [--lang en|zh] [--file "<路径>"] [--json]',
  ],
  'preferences.unknownCommand': ['Unknown command: {cmd}', '未知命令: {cmd}'],
  'advisor.disabled': ['{id}: disabled', '{id}: 已禁用'],
  'advisor.relaySummary': ['Gateway:{name}({rules})', '中转:{name}({rules})'],
  'advisor.ruleCount': ['{count} rules', '{count}规则'],
  'advisor.allModels': ['all models', '全模型'],
  'advisor.paygSummary': ['{name}: PAYG', '{name}: 按量计费'],
  'advisor.unavailable': ['unavailable', '未探测'],
  'advisor.separator': [', ', '，'],
  'advisor.unknownRoles': ['Ignored unknown roles: {roles}', '忽略未知角色: {roles}'],
  'advisor.quotaFailed': ['Quota probe failed', '配额探测失败'],
  'advisor.quotaCacheFailed': ['Failed to write quota cache', '配额缓存写入失败'],
  'advisor.authorityFallback': ['Authority feed unavailable; using local snapshot', '权威数据源不可用，使用本地快照'],
  'advisor.staleSeed': ['Static authority snapshot is {days} days old; please update defaults/authority-models.json', '静态权威数据已陈旧 {days} 天，请更新 defaults/authority-models.json'],
  'advisor.fxFallback': ['FX feed unavailable; using cached/default rate', '汇率源不可用，沿用本地汇率'],
  'advisor.invalidContract': ['Project contract is invalid', '项目契约无效'],
  'advisor.relay': ['Gateway:{name}', '中转:{name}'],
  'advisor.lowQuota': [' (low quota)', '（额度偏低）'],
  'advisor.midQuota': [' (mid-quota throttle)', '（中水位节流）'],
  'advisor.subscriptionNeedsAgy': ['Subscription (needs agy CLI · assumed healthy)', '订阅（需 agy CLI · 按健康水位）'],
  'advisor.subscriptionUnknown': ['Subscription unprobed (by capability + tier)', '订阅未探测（按能力+消耗档）'],
  'advisor.relayActual': ['Gateway custom · {price}', '中转实价 · {price}'],
  'advisor.relayPayg': ['Gateway PAYG · {multiplier}× ({price})', '中转按量 · {multiplier}× ({price})'],
  'advisor.paygActual': ['PAYG custom · {price}', '按量实价 · {price}'],
  'advisor.paygMultiplier': ['PAYG · {multiplier}× ({price})', '按量计费 · {multiplier}× ({price})'],
  'advisor.payg': ['PAYG · {price}', '按量计费 · {price}'],
  'advisor.relayReason': ['Gateway ({name}) composite score {score}', '中转({name})综合评分 {score}'],
  'advisor.reason': ['Capability & cost composite score {score}', '能力与成本综合评分 {score}'],
  'advisor.relayReasonAffinity': ['Current chat model affinity (+{bonus}), Gateway ({name}) composite score {score}', '当前对话宿主模型优先（+{bonus}），中转({name})综合评分 {score}'],
  'advisor.reasonAffinity': ['Current chat model affinity (+{bonus}), composite score {score}', '当前对话宿主模型优先（+{bonus}），综合评分 {score}'],
  'advisor.activeChat': ['active chat', '当前对话'],
  'advisor.lightDirectNote': [
    '> Light/bounded changes are handled directly by Manager in Green Lane without spawning a separate Executor.',
    '> 轻量/小范围改动由主会话 Manager 在绿道直接处理，无需额外派发 Executor。',
  ],
  'advisor.conflict': ['Auditor lock conflicts with executor; independent audit blocked', '审计角色锁定与执行角色冲突，无法独立审计'],
  'advisor.lockedDisabled': ['{role} locked model {model} provider is disabled (kept per contract)', '{role} 锁定模型 {model} 所属供给已禁用（仍按契约保留）'],
  'advisor.lockedUnavailable': ['{role} locked model {model} has no configured provider (kept per contract)', '{role} 锁定模型 {model} 未配置可用供给（仍按契约保留）'],
  'advisor.fallbackUnavailable': ['No provider configured (kept per contract)', '未配置供给（契约保留）'],
  'advisor.fallbackDisabled': ['Provider disabled (kept per contract)', '渠道已禁用（契约保留）'],
  'advisor.mapped': [' (mapped {model})', '（映射 {model}）'],
  'advisor.locked': ['Locked by project contract', '项目契约锁定'],
  'advisor.warningLowQuota': ['{role} {model} quota is low', '{role} {model} 额度偏低'],
  'advisor.needsAgyShort': ['Needs agy CLI', '需 agy CLI'],
  'advisor.unknown': ['unknown', '未知'],
  'advisor.unknownDate': ['unknown date', '未知日期'],
  'advisor.unknownAge': ['unknown age', '未知时效'],
  'advisor.days': ['{days}d', '{days} 天'],
  'advisor.none': ['none', '无'],
  'advisor.noModel': ['No available model', '无可用模型'],
  'advisor.resolveConflict': ['Resolve contract conflict', '需解决契约冲突'],
  'advisor.statusBanner': [
    '> Data Status: authority {source} {date} ({age}) · USD/CNY {fxRate} ({fxSource}) · subscriptions {pools} · budget {budget}',
    '> 数据状态：权威分 {source} {date}（{age}） · USD/CNY {fxRate}（{fxSource}） · 订阅 {pools} · 预算 {budget}',
  ],
  'advisor.tableHeader': [
    '| Role | Recommended Model | Provider Route | Live Billing / Quota | Rationale |',
    '| 角色 | 推荐模型 | 供给路由 | 实时计费/额度状态 | 推荐理由 |',
  ],
  'advisor.closeTitle': [
    '#### `{role}` Close Candidates (within ≤ 1.0 pt of #1, {count} models)',
    '#### `{role}` 候选实测算分表（与第一名相差 ≤ 1.0 分，共 {count} 个）',
  ],
  'advisor.closeHeader': [
    '| Rank | Model | Provider Route | Capability | Cost Adj | Quota/Cross | Final | Delta | Live Billing / Quota |',
    '| 排名 | 模型 | 供给路由 | 能力分 | 成本折算 | 额度/跨家族 | 最终分 | 差值 | 实时计费/余量 |',
  ],
  'advisor.crossFamily': ['cross-family', '跨家族'],
  'advisor.help': [
    'Usage: node scripts/model-advisor.mjs <recommend|status> [--task light|standard|heavy] [--budget saver|balanced|quality] [--roles manager,executor,...] [--current-model "<model>"] [--currency auto|CNY|USD] [--lang auto|en|zh] [--project "<dir>"] [--frontend] [--tester] [--refresh] [--refresh-authority] [--refresh-quotas] [--refresh-fx] [--json]',
    '用法: node scripts/model-advisor.mjs <recommend|status> [--task light|standard|heavy] [--budget saver|balanced|quality] [--roles manager,executor,...] [--current-model "<模型>"] [--currency auto|CNY|USD] [--lang auto|en|zh] [--project "<dir>"] [--frontend] [--tester] [--refresh] [--refresh-authority] [--refresh-quotas] [--refresh-fx] [--json]',
  ],
  'advisor.unknownSubcommand': ['Unknown subcommand: {sub} (supported: recommend | status)', '未知子命令: {sub}（支持 recommend | status）'],
  'sync.preferencesMissing': ['~/.agents/global/PREFERENCES.md is not initialized', '未初始化 ~/.agents/global/PREFERENCES.md'],
  'sync.pitfallsMissing': ['~/.agents/global/GLOBAL_PITFALLS.md is not initialized', '未初始化 ~/.agents/global/GLOBAL_PITFALLS.md'],
  'sync.runtimeOutdated': ['~/.agents/global/ scripts are older than the plugin', '~/.agents/global/ 脚本版本落后于插件'],
  'sync.shimMissing': ['~/.local/bin/cli-brain shortcut is missing', '~/.local/bin/cli-brain 快捷入口缺失'],
  'sync.claudePending': ['Claude Code global rules or PreToolUse Hook are pending synchronization', '检测到本机 Claude Code 尚未同步全局铁律或 PreToolUse Hook'],
  'sync.codexPending': ['Codex CLI global rules are pending synchronization', '检测到本机 Codex CLI 尚未同步全局铁律'],
  'sync.help': [
    [
      'Usage: node scripts/sync-agents.mjs <status|sync|dry-run|add-pitfall "entry"> [--targets codex,claude,gemini|all]',
      '  status       Inspect global runtime scripts, rule sync, and Claude Code hook status',
      '  sync         Sync ~/.agents/global/ runtime, pitfalls, and preferences to target agents (defaults to detected dirs; optional --targets / --refresh-defaults)',
      '  dry-run      Preview file changes without writing to disk',
      '  add-pitfall  Append a universal pitfall to GLOBAL_PITFALLS.md and sync immediately',
    ].join('\n'),
    [
      '用法: node scripts/sync-agents.mjs <status|sync|dry-run|add-pitfall "条目"> [--targets codex,claude,gemini|all]',
      '  status       检查全局工具、规则同步与 Claude Code Hook 状态',
      '  sync         将 ~/.agents/global/ 工具与通用铁律同步到目标 Agent（默认仅同步已检测到的本机目录；可加 --targets / --refresh-defaults）',
      '  dry-run      仅预览将修改的文件，不落盘',
      '  add-pitfall  向 GLOBAL_PITFALLS.md 追加一条跨端铁律并立即同步到所有 Agent',
    ].join('\n'),
  ],
  ctxHardExtraImage: ['; this conversation contains historical pasted images (`/compact` cannot fully remove them). Prefer `/noematic-studio handoff` then start a new text-only conversation with `/noematic-studio resume`', '；且本对话残留历史粘贴图片（`/compact` 无法完全卸图），更推荐先执行 `/noematic-studio 交接` 再新开纯文本对话用 `/noematic-studio 恢复`'],
  ctxHardExtra: ['; when moving between stages or batches, consider `/noematic-studio handoff` then start a new text-only conversation with `/noematic-studio resume`', '；若刚好跨阶段/跨批次，也可执行 `/noematic-studio 交接` 后新开纯文本对话用 `/noematic-studio 恢复`'],
  ctxHard: ['> **⚠️ Noematic Studio context budget warning**: live context is approximately **{live} tokens** ({mult}× the 45k baseline, above preset {preset} hard threshold {hard}). Run `/compact` now{extra}.', '> **⚠️ Noematic Studio 上下文强提醒**：当前实时上下文约 **{live} tokens**（约空载基线 45k 的 {mult}×，已超过档位 {preset} 强阈值 {hard}）。建议立刻执行 `/compact`{extra}。'],
  ctxSoftExtra: [' (historical pasted images detected; consider `/noematic-studio handoff` and a new text-only conversation at the next stage)', '（检测到本对话含历史粘贴图片，跨阶段时建议直接 `/noematic-studio 交接` 并新开纯文本对话以彻底清零图片残留）'],
  ctxSoft: ['> **💡 Noematic Studio context budget reminder**: live context is approximately **{live} tokens** ({mult}× baseline, at preset {preset} soft threshold {soft}). Consider `/compact` at an appropriate point{extra}.', '> **💡 Noematic Studio 上下文提醒**：当前实时上下文约 **{live} tokens**（约基线 {mult}×，已达档位 {preset} 软阈值 {soft}）。可在合适节点执行 `/compact`{extra}。'],
  ctxImageHandoff: ['; when transitioning batches or removing historical images, run `/noematic-studio handoff` at wrap-up then start a new text-only conversation', '；若计划跨批次或彻底洗掉图片，可在收尾时执行 `/noematic-studio 交接` 后新开纯文本对话'],
  ctxImageCleanup: [' (automatic cleanup enabled; images are deleted after subagent reads)', '（已开启读后自动清理，子代理读取完成后会自动删除原图）'],
  ctxImageNotice: ['> **🖼️ Noematic Studio image inbox reminder**: an image was pasted into chat. Next time, put screenshots in `{inbox}/` and have a `research` subagent read them{cleanup}. Initialize using `/noematic-studio-init` if needed. Run `/compact` after this turn{handoff}.', '> **🖼️ Noematic Studio 图片收件箱提醒**：检测到本轮在聊天框直接粘贴了图片。下次可将截图放入项目收件箱 `{inbox}/` 交 `research` 子代理读取{cleanup}；未初始化时可先运行 `/noematic-studio-init`。本轮结束后可执行 `/compact`{handoff}。'],
  ctxDenyCleanup: [' The inbox has automatic cleanup enabled; the hook deletes images after subagent reads.', '该收件箱已开启读取后自动清理，子代理读取完成后 Hook 会自动删除原图。'],
  ctxDenyLive: [' (current context {live} tokens)', '（当前上下文 {live} tokens）'],
  ctxDenyDefault: [' (direct image reads in the main session are blocked by default)', '（主会话默认禁止直读图片）'],
  ctxDeny: ['Noematic Studio image guard blocked a direct image read in the main session{context}. Use a one-off lightweight research Subagent to read the image with read_file and return text only. Next time, put screenshots in the project inbox {inbox}/.{cleanup} To adjust the guard, use /noematic-studio-guard.', 'Noematic Studio 图片守卫已拦截主会话直读图片{context}。请改为派一个一次性轻量 research Subagent 调用 read_file 看图并只回传纯文字结论。下次可将截图放入项目收件箱 {inbox}/。{cleanup} 如需调整守卫，请使用 /noematic-studio-guard。'],
  ctxPresetA: ['A (Saver)', 'A (省钱档)'], ctxPresetB: ['B (Balanced)', 'B (均衡档（默认推荐）)'], ctxPresetC: ['C (Relaxed)', 'C (宽松档)'], ctxPresetCustom: ['custom', 'custom (自定义)'],
  handoffProjectMissing: ['Project directory does not exist: {root}', '项目目录不存在: {root}'],
  handoffContractHint: ['> **ℹ️ Noematic Studio L3 contract reminder**: `{project}` has `{studio}/` but no `contract.json`. Before engineering changes, run `/noematic-studio-init` to initialize the project contract with locked role models, green/yellow-lane rules, and forbidden write paths.', '> **ℹ️ Noematic Studio L3 契约提示**：检测到 `{project}` 已接入 `{studio}/`，但尚无 `contract.json`。开展工程改造前，可运行 `/noematic-studio-init` 初始化项目机器契约（锁定角色模型、绿/黄道红线与禁写目录）。'],
  handoffSyncHint: ['> **🔄 Noematic Studio L1 cross-agent sync reminder**: global synchronization is pending ({reasons}). Run `/noematic-studio-guard` or `node "{script}" sync` to synchronize.', '> **🔄 Noematic Studio L1 跨端同步提醒**：检测到全局层存在待同步项（{reasons}）。如需同步，可运行 `/noematic-studio-guard` 或执行 `node "{script}" sync`。'],
  handoffUsage: ['Usage: node scripts/handoff.mjs {command} "<project directory>"{options}', '用法: node scripts/handoff.mjs {command} "<项目目录>"{options}'],
  handoffOptions: [' [options]', ' [选项]'],
  handoffSourceMissing: ['Handoff source file not found: {source}', '找不到交接包源文件: {source}'],
  handoffSourceRequired: ['Provide --from-file "<md>" or --stdin', '请传 --from-file "<md>" 或 --stdin'],
  handoffEmpty: ['Handoff content cannot be empty', '交接包内容不能为空'],
  'init.help': [
    [
      'Usage: node scripts/init-project.mjs ["<project_dir>"] [options]',
      '',
      'Options:',
      '  --with-graph           Initialize/sync CodeGraph index via upstreams.mjs graph ensure',
      '  --graph-dir "<subdir>" Scope CodeGraph indexing to a subdirectory (recommended for monorepos)',
      '  --skip-prepare         Skip upstreams.mjs prepare check',
      '  --skip-contract        Skip default .agents/noematic-studio/contract.json creation',
      '  --no-global            Skip personal L1 bootstrap',
      '  --global-only          Initialize personal L1 files only',
      '  --dry-run              Read-only preview of onboarding state without modifying files',
      '  --help, -h             Show this help',
    ].join('\n'),
    [
      '用法: node scripts/init-project.mjs ["<项目目录>"] [选项]',
      '',
      '选项:',
      '  --with-graph           同时调用 upstreams.mjs graph ensure 初始化/同步 CodeGraph 索引',
      '  --graph-dir "<子目录>"  指定 CodeGraph 索引目录（相对项目目录或绝对路径，适合大型仓库或 Monorepo 聚焦核心源码子目录）',
      '  --skip-prepare         跳过 upstreams.mjs prepare 上游依赖与缓存检查',
      '  --skip-contract        跳过默认 .agents/noematic-studio/contract.json 初始化',
      '  --no-global            跳过本机个人 L1 全局层初始化',
      '  --global-only          仅初始化本机个人 L1 全局层文件',
      '  --dry-run              仅只读预览初始化计划与现状，不创建目录或修改文件',
      '  --help, -h             显示帮助',
    ].join('\n'),
  ],
  'init.contractCreated': [
    'Created starter contract {rel}; customize roles, protectedPaths, and forbiddenWriteRoots as needed.',
    '已生成默认契约 {rel}，可按需补充 roles、protectedPaths 与 forbiddenWriteRoots。',
  ],
  'init.contractInvalid': [
    'Existing contract.json has validation issues; fix it and run contract.mjs validate "{root}".',
    '检测到现有 contract.json 存在校验问题，请修复后运行 contract.mjs validate "{root}"。',
  ],
  'init.graphHint': [
    'To build a local CodeGraph index now, run: node "{upstreams}" graph ensure "{target}" --force (scope to a source subdirectory for large monorepos).',
    '如需提前建立本地代码图谱，可运行：node "{upstreams}" graph ensure "{target}" --force（大型仓库或 Monorepo 建议指定核心源码子目录）。',
  ],
  'init.l1Pending': [
    'L1 cross-agent global sync has pending items ({reasons}); after user confirmation, run: node "{sync}" sync',
    '检测到 L1 跨端全局层有待同步项（{reasons}），如需同步请经用户确认后运行：node "{sync}" sync',
  ],
  'init.ready': [
    'Project is ready. Run /noematic-studio to start planning, or make bounded local edits directly.',
    '项目已就绪，可直接输入 /noematic-studio 开始规划，或直接按绿/黄/红三档通道规范开展局部改动。',
  ],
  'package.help': [
    'Usage: node scripts/package-plugin.mjs [--out-dir "<dir>"] [--name "<file.zip>"]',
    '用法: node scripts/package-plugin.mjs [--out-dir "<dir>"] [--name "<file.zip>"]',
  ],
};
const en = Object.fromEntries(Object.entries(messages).map(([key, pair]) => [key, pair[0]]));
const zh = Object.fromEntries(Object.entries(messages).map(([key, pair]) => [key, pair[1]]));

export function t(key, vars = {}, lang = resolveLang()) {
  const template = (lang === 'zh' ? zh : en)[key] ?? en[key] ?? key;
  return template.replace(/\{([\w]+)\}/g, (match, name) => Object.hasOwn(vars, name) ? String(vars[name]) : match);
}
