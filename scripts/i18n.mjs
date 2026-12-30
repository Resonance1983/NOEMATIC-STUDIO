import { loadGuardConfig } from './core.mjs';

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
  'config.providerArgRequired': ['{flag} requires a provider JSON string or file path', '{flag} 需要传入供给配置 JSON 或文件路径'],
  'config.providerMustBeObject': ['Provider config must be a JSON object', '供给配置必须是 JSON 对象'],
  'config.providerNeedsId': ['Provider config must include id or name', '供给配置必须提供 id 或 name'],
  'config.providerIdRequired': ['{flag} requires a provider id', '{flag} 需要提供供给 id'],
  'config.toggleProviderUsage': ['Usage: {flag} <id> on|off', '用法: {flag} <id> on|off'],
  'config.providerNotFound': ['Provider not found: {id}', '未找到供给源: {id}'],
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
    'Delegate to noematic-studio-executor using the contract-locked {cli} / {model} via cli-brain exec, then run an independent read-only audit.',
    '请派发 noematic-studio-executor，通过 cli-brain exec 使用契约锁定的 {cli} / {model}，交付后执行独立只读审计。',
  ],
  'contractGuard.execMcp': [
    'Delegate to noematic-studio-executor using the contract-locked mcp_cli / {model} and command {command}, then run an independent read-only audit.',
    '请派发 noematic-studio-executor，使用契约锁定的 mcp_cli / {model} 和命令 {command}，交付后执行独立只读审计。',
  ],
  'contractGuard.execDefault': [
    'Delegate implementation and unit tests to noematic-studio-executor, then run an independent read-only audit.',
    '请派发 noematic-studio-executor 完成实现与单元测试，再执行独立只读审计。',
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
    '[Noematic Studio Write Protection] The main-session Manager cannot directly edit protected file `{rel}` (matched protectedPaths "{pattern}"). {hint}',
    '[Noematic Studio 写保护] 主会话 Manager 不得直接修改受保护文件 `{rel}`（命中 protectedPaths "{pattern}"）。{hint}',
  ],
  'contractGuard.preWorkGateBlocked': [
    '[Noematic Studio Pre-Work Gate] Manager, stop editing (`{rel}`). Give a 3–5 line assessment covering scope, risk, execution approach, and audit strategy. Then open an ask_question card with “{marker} Confirm starting work with this plan?” and wait for approval before editing.',
    '[Noematic Studio 动工确认] Manager 请暂停编辑（`{rel}`）。先用 3–5 行说明范围、风险、执行方式和审计策略，再用 ask_question 弹出「{marker} 确认按上述方案动工吗？」确认卡，获准后再编辑。',
  ],
  'contractGuard.preWorkGateDeclined': [
    '[Noematic Studio Pre-Work Gate] The user chose to hold or adjust the plan on the latest {marker} card. Writes (`{rel}`) are locked until the user approves a new {marker} confirmation card.',
    '[Noematic Studio 动工确认] 用户在最近的 {marker} 确认卡中选择了暂缓或调整。写入（`{rel}`）已保持锁定，请重新弹出 {marker} 确认卡并获准后再动工。',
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
  'config.helpUsage': ['Usage: node scripts/config-cli.mjs [options]', '用法: node scripts/config-cli.mjs [选项]'],
  'config.helpDisplay': ['  --set-budget saver|balanced|quality | --set-language auto|en|zh | --set-currency auto|CNY|USD | --set-fx-rate <num|auto>', '  --set-budget saver|balanced|quality | --set-language auto|en|zh | --set-currency auto|CNY|USD | --set-fx-rate <数字|auto>'],
  'config.helpTtl': ['  --set-ttl <authority|fx|quota>=<e.g. 12h / 30m / 1d>', '  --set-ttl <authority|fx|quota>=<如 12h / 30m / 1d>'],
  'config.helpPlan': ['  --set-plan <id>=<plan|none> | --set-pool-weight <id>=<0.2-10|auto>', '  --set-plan <id>=<套餐|none> | --set-pool-weight <id>=<0.2-10|auto>'],
  'config.helpPreWorkGate': ['  --toggle-prework-gate on|off      Require confirmation before starting work', '  --toggle-prework-gate on|off      动工前要求用户确认'],
  'config.helpProtectedPaths': ['  --toggle-protected-paths on|off  Enforce protected paths from the project contract', '  --toggle-protected-paths on|off  执行项目契约中的受保护路径规则'],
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
    '> The Manager can handle light, bounded changes directly after the applicable project checks.',
    '> 轻量且范围明确的改动通过适用的项目检查后，可由主会话 Manager 直接处理。',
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
  handoffContractHint: ['> **ℹ️ Noematic Studio L3 contract reminder**: `{project}` has `{studio}/` but no `contract.json`. Run `/noematic-studio-init` to set up role locks, the Pre-Work Gate, and write restrictions.', '> **ℹ️ Noematic Studio L3 契约提示**：检测到 `{project}` 已接入 `{studio}/`，但尚无 `contract.json`。可运行 `/noematic-studio-init` 配置角色锁定、动工确认和写入限制。'],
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
    'Project is ready. Run /noematic-studio to start planning and follow the project contract before editing.',
    '项目已就绪。输入 /noematic-studio 开始规划，动工前请遵守项目契约。',
  ],
  'upstreams.graphBusy': ['CodeGraph is being updated by another process. Try again shortly.', '另一个进程正在更新 CodeGraph，请稍后重试。'],
  'upstreams.httpError': ['{host} returned HTTP {status}', '{host} 返回了 HTTP {status}。'],
  'upstreams.graphInstallFailed': ['npm could not install CodeGraph {version}', 'npm 无法安装 CodeGraph {version}'],
  'upstreams.graphStartFailed': ['CodeGraph {version} could not start', 'CodeGraph {version} 启动失败'],
  'upstreams.graphVersionMismatch': ['CodeGraph reported an unexpected version', 'CodeGraph 报告的版本与预期不符'],
  'upstreams.graphVersionUnsupported': ['Unsupported CodeGraph release version', '不支持此 CodeGraph 发布版本'],
  'upstreams.githubCommitQueryFailed': ['Could not query the GitHub commit. Check Git and your network connection.', '无法查询 GitHub 提交。请检查 Git 和网络连接。'],
  'upstreams.mainCommitInvalid': ['Could not parse the upstream main branch commit ID', '无法解析上游 main 分支的提交 ID'],
  'upstreams.documentFormatChanged': ['The upstream document format changed ({path})', '上游文档格式已变更（{path}）'],
  'upstreams.pluginDirectoryUnavailable': ['Could not inspect the plugin directory ({path})', '无法检查插件目录（{path}）'],
  'upstreams.fastDefinitionMissing': ['No readable agy-fast manifest or MCP definition was found in the candidate installation', '在候选安装目录中未找到可读取的 agy-fast 清单或 MCP 配置'],
  'upstreams.graphCacheUnavailable': ['The CodeGraph cache is unavailable. Run prepare again.', 'CodeGraph 缓存不可用。请重新运行 prepare。'],
  'upstreams.graphIndexMissing': ['CodeGraph failed to create a readable SQLite index', 'CodeGraph 未能创建可读取的 SQLite 索引'],
  'upstreams.githubSearchMissingProjects': ['The GitHub search response is missing the candidate project list', 'GitHub 搜索响应缺少候选项目列表'],
  'package.help': [
    'Usage: node scripts/package-plugin.mjs [--out-dir "<dir>"] [--name "<file.zip>"]',
    '用法: node scripts/package-plugin.mjs [--out-dir "<dir>"] [--name "<file.zip>"]',
  ],
  'shellGuard.stdinPipe': [
    '[Noematic Studio Shell Guard] Blocked piping stdin directly into claude/codex (causes buffer deadlocks or UTF-8 corruption in Windows PowerShell 5.1). Use the wrapper instead: cli-brain audit --project "<project_dir>" --input "<file>" or cli-brain exec --project "<project_dir>" --prompt-file "<file>".',
    '[Noematic Studio Shell 守卫] 已拦截通过管道向 claude/codex 传入 stdin（Windows PowerShell 5.1 传大文本极易缓冲区死锁或乱码）。请改用统一包装器：cli-brain audit --project "<项目目录>" --input "<文件>" 或 cli-brain exec --project "<项目目录>" --prompt-file "<文件>"。',
  ],
  'shellGuard.claudePlanHang': [
    '[Noematic Studio Shell Guard] Blocked headless `claude -p --permission-mode plan` (hangs waiting for interactive approval). For read-only audits, use: cli-brain audit --project "<project_dir>" --input "<file>" (enforces --tools "").',
    '[Noematic Studio Shell 守卫] 已拦截无头模式 `claude -p --permission-mode plan`（该组合会卡死等待交互权限）。纯只读审计必须改用：cli-brain audit --project "<项目目录>" --input "<文件>"（内部强制 --tools ""）。',
  ],
  'shellGuard.claudeMissingTools': [
    '[Noematic Studio Shell Guard] Detected headless read-only audit via `claude -p` without explicitly disabling tools (may hang on interactive permission prompts). Use: cli-brain audit --project "<project_dir>" --input "<file>" (or pass --tools "").',
    '[Noematic Studio Shell 守卫] 检测到无头只读审计调用 `claude -p` 但未显式禁用工具（易触发交互权限挂死）。请改用：cli-brain audit --project "<项目目录>" --input "<文件>"（或显式添加 --tools ""）。',
  ],
  'shellGuard.gitPushDenied': [
    '[Noematic Studio Git Guard] Project contract ({project}) forbids git push (git.allowPush=false). Obtain explicit user consent or update {contractPath} first.',
    '[Noematic Studio Git 守卫] 项目契约 ({project}) 明确禁止 git push（git.allowPush=false）。如需推送必须由用户显式授权或修改 {contractPath}。',
  ],
  'shellGuard.gitPushAsk': [
    '[Noematic Studio Git Guard] Detected remote `git push`. Confirm that the user explicitly authorized pushing.',
    '[Noematic Studio Git 守卫] 检测到远程推送 `git push`，请确认是否已获得用户明确授权。',
  ],
  'shellGuard.gitDestructiveAsk': [
    '[Noematic Studio Git Guard] Detected a destructive Git operation that may permanently discard uncommitted changes or branch history. Confirm user authorization.',
    '[Noematic Studio Git 守卫] 检测到破坏性 Git 操作（可能永久丢失未提交改动或分支历史），请用户确认授权。',
  ],
  'shellGuard.preWorkGateExecBlocked': [
    '[Noematic Studio Pre-Work Gate] Manager, stop launching `cli-brain exec`. Present a concise 3–5 line assessment and open an ask_question confirmation card marked with {marker} before starting external CLI execution.',
    '[Noematic Studio 动工确认] Manager 请暂停调用 `cli-brain exec`。先用 3–5 行汇报综合判断，并通过 ask_question 弹出带 {marker} 标记的动工确认卡，获准后再启动外部 CLI 执行。',
  ],
  'contract.object': ['{field} must be a JSON object', '{field} 必须是 JSON 对象'],
  'contract.upgradeV2': [
    'Legacy `lanes` configuration is removed in v2.0.0; migrate to `preWorkGate` and `boundaries.protectedPaths` (schemaVersion: 2).',
    'v2.0.0 已移除旧版 `lanes` 三车道配置；请升级迁移到 `preWorkGate` 与 `boundaries.protectedPaths`（schemaVersion: 2）。',
  ],
  'contract.boolean': ['{field} must be a boolean', '{field} 必须是布尔值'],
  'contract.string': ['{field} must be a string', '{field} 必须是字符串'],
  'contract.nonEmptyString': ['{field} must be a non-empty string', '{field} 必须是非空字符串'],
  'contract.stringArray': ['{field} must be an array of non-empty strings', '{field} 必须是非空字符串数组'],
  'contract.nonNegativeInteger': ['{field} must be an integer >= 0', '{field} 必须是 >= 0 的整数'],
  'contract.choice': ['{field} must be one of: {choices}', '{field} 只能是: {choices}'],
  'contract.required': ['{field} is required', '{field} 为必填项'],
  'contract.invalid': ['Invalid project contract ({path}): {errors}', '项目契约无效（{path}）：{errors}'],
  'contract.invalidJson': ['contract.json is not valid JSON', 'contract.json 无法解析为有效 JSON'],
  'contract.readFailed': ['Failed to read contract.json ({code})', '无法读取 contract.json（{code}）'],
  'contract.notFound': ['Project contract file not found', '未找到项目契约文件'],
  'contract.help': [
    [
      'Usage: node scripts/contract.mjs <init|show|validate> "<project_dir>"',
      '  init     Initialize default v2 contract at <project_dir>/.agents/noematic-studio/contract.json (does not overwrite)',
      '  show     Print resolved project contract',
      '  validate Validate project contract schema',
    ].join('\n'),
    [
      '用法: node scripts/contract.mjs <init|show|validate> "<项目目录>"',
      '  init     在 <项目目录>/.agents/noematic-studio/contract.json 初始化默认 v2 契约（不覆盖已有文件）',
      '  show     显示已解析的项目契约',
      '  validate 校验项目契约格式',
    ].join('\n'),
  ],
  'autoAccelerate.ponytailRevision': [' (upstream {rev})', '（上游 {rev}）'],
  'autoAccelerate.ponytailCompact': [
    [
      '{marker}{revision} Minimal complete change discipline:',
      '1. Selection order: omit if unnecessary -> reuse existing project patterns -> stdlib/platform built-ins -> existing deps -> minimal complete implementation.',
      '2. Never shrink scope: inspect all impacted callers, tests, fixtures, configs, and exports; preserve boundary checks and error handling.',
      '3. Reject over-engineering: avoid speculative abstractions or unused switches; add brief comments only where intent is non-obvious; verify non-trivial logic with tests.',
      '4. End with 1–2 lines listing any skipped checks and known risks.',
    ].join('\n'),
    [
      '{marker}{revision} 最小完整改动铁律：',
      '1. 选型顺位：无需存在则不写 → 复用本项目已有实现/模式 → 标准库或平台原生能力 → 已有依赖 → 最小完整实现。',
      '2. 绝不缩水范围：改前查全受影响调用方/测试/夹具/配置/导出并同步修齐；绝不削减边界校验与防丢数错误处理。',
      '3. 拒绝过度工程：不加无需求抽象、多余包装或预设开关；仅在意图不明显处写单行注释；新增非平凡逻辑须补最小单测自检。',
      '4. 交付末尾附 1–2 行：明确列出跳过的检查项与需知风险。',
    ].join('\n'),
  ],
  'autoAccelerate.codegraph': [
    '{marker} Local CodeGraph index detected (projectPath: {projectRoot}). When changing public interfaces, refactoring, or checking caller impact, prefer `codegraph_explore` (or run: node "{script}" graph explore "{projectRoot}" "<query>"), then verify lines with read_file.',
    '{marker} 已检测到本地代码图谱（projectPath: {projectRoot}）。改公共接口、重构或查调用方影响面时，优先用 codegraph_explore（无 MCP 时运行：node "{script}" graph explore "{projectRoot}" "<查询>"），再用 read_file 核对原文件。',
  ],
  'autoAccelerate.codegraphAuditor': [
    '{marker} Local CodeGraph index detected (projectPath: {projectRoot}). When checking callers and blast radius, prefer MCP tool `codegraph_explore` (passing projectPath), then verify exact lines with read_file.',
    '{marker} 已检测到本地代码图谱（projectPath: {projectRoot}）。核对调用方与影响面时，优先调用 MCP 工具 codegraph_explore（传入 projectPath），再用 read_file 核实具体行号。',
  ],
  'autoAccelerate.contractHeader': [
    '{marker} Hard contract for project {project} ({projectRoot}):',
    '{marker} 项目 {project}（{projectRoot}）硬契约：',
  ],
  'autoAccelerate.contractHostPreaudit': [
    '1. [HOST-PREAUDIT-ONLY] Host read-only pre-audit mode: this subagent has no shell access and performs static boundary checks only; final verdict remains with the contract external/MCP Auditor.',
    '1. 当前为 [HOST-PREAUDIT-ONLY] 宿主只读初审模式：本子代理无 Shell 权限，仅按契约边界执行静态核查，最终裁决仍由 Manager 按契约外部/MCP 大脑完成。',
  ],
  'autoAccelerate.contractExternal': [
    [
      '1. Approved external brain: invoke external CLI {cli} with locked model {model} via cli-brain (never silently downgrade or substitute the host model).',
      '2. Safe invocation command: cli-brain {command} (if PATH is not refreshed, run: node "{script}" {command}).',
      '3. Never pipe large text into claude/codex via PowerShell, and never pass --permission-mode plan to claude -p; report back to Manager if the external CLI is unavailable.',
    ].join('\n'),
    [
      '1. 已批准真实大脑：必须通过统一包装器调用外部 CLI {cli}，锁定模型 {model}（严禁静默降级或绕开直接由宿主模型替代）。',
      '2. 唯一安全调用命令：cli-brain {command}（若 PATH 未生效则运行：node "{script}" {command}）。',
      '3. 禁止使用 PowerShell 管道向 claude/codex 传大文本，禁止对 claude -p 使用 --permission-mode plan；外部 CLI 不可用时必须暂停向 Manager 报备。',
    ].join('\n'),
  ],
  'autoAccelerate.contractMcp': [
    [
      '1. Approved MCP/CLI brain: locked model {model} (never silently downgrade).',
      '2. Invoke the designated read-only MCP tool or command: {command}; report back to Manager if unavailable.',
    ].join('\n'),
    [
      '1. 已批准真实大脑（mcp_cli）：锁定模型 {model}（严禁静默降级）。',
      '2. 指定调用方式：优先调用对应只读 MCP 工具或执行命令：{command}；不可用时须向 Manager 报备。',
    ].join('\n'),
  ],
  'autoAccelerate.contractHostModel': [
    '1. Approved host model tier: {model}.',
    '1. 已批准模型档位：{model}。',
  ],
  'autoAccelerate.contractForbidden': [
    '- Never write inside read-only forbidden roots: {roots}.',
    '- 严禁写入以下只读保护目录：{roots}。',
  ],
  'autoAccelerate.contractNoPush': [
    '- Never run git push.',
    '- 禁止执行 git push。',
  ],
  'autoAccelerate.preWorkGateSubagentBlocked': [
    '[Noematic Studio Pre-Work Gate] Blocked launching write-capable subagent `{typeName}` before user confirmation. Present a concise 3–5 line assessment and open an ask_question confirmation card marked with {marker} first.',
    '[Noematic Studio 动工确认] 已拦截在用户确认前启动写权限子代理 `{typeName}`。请先用 3–5 行汇报综合判断，并通过 ask_question 弹出带 {marker} 标记的确认卡，获准后再派发执行。',
  ],
  'autoAccelerate.auditorExternalMisroute': [
    '[Noematic Studio Contract Guard] Project {project} locks its independent Auditor to external CLI ({cli} / {model}), but noematic-studio-auditor disables shell access. Manager must run: cli-brain audit --project "{projectRoot}" --input "<bundle>" (or node "{script}" audit ...); add [HOST-PREAUDIT-ONLY] to Prompt for host-only pre-audit.',
    '[Noematic Studio 契约拦截] 项目 {project} 锁定独立审计大脑为外部 CLI（{cli} / {model}），但 noematic-studio-auditor 子代理禁用 Shell 无法调用外部 CLI。请由 Manager 直接运行：cli-brain audit --project "{projectRoot}" --input "<审计包文件>"（或 node "{script}" audit ...）；若仅需宿主辅助初审，请在 Prompt 中注明 [HOST-PREAUDIT-ONLY]。',
  ],
  'autoAccelerate.auditorMcpMisroute': [
    '[Noematic Studio Contract Guard] Project {project} locks its independent Auditor to mcp_cli ({model}), but noematic-studio-auditor disables shell access for command: {command}. Manager must invoke the read-only MCP tool or command directly; add [HOST-PREAUDIT-ONLY] to Prompt for host-only pre-audit.',
    '[Noematic Studio 契约拦截] 项目 {project} 锁定独立审计大脑为 mcp_cli（{model}），但 noematic-studio-auditor 子代理禁用 Shell 无法运行命令行：{command}。请由 Manager 直接调用对应只读 MCP 工具或运行该命令；若仅需宿主辅助初审，请在 Prompt 中注明 [HOST-PREAUDIT-ONLY]。',
  ],
  'handoff.nextAction': [' Next: {action}', ' 下一步：{action}'],
  'handoff.gitDrift': [
    ' (Note: Git HEAD moved from {previous} to {current}; verify changes on resume)',
    '（注意：Git HEAD 已从 {previous} 变为 {current}，恢复时请先核对改动）',
  ],
  'handoff.ready': [
    '[Noematic Studio Handoff Ready] Detected cross-session handoff for {title} ({path}, updated {updated}, stage: {stage}, status: {status}).{next}{drift} When resuming, read this file directly with read_file and verify Git HEAD.',
    '[Noematic Studio 交接包就绪] 检测到 {title} 的跨会话交接包（{path}，更新于 {updated}，阶段：{stage}，状态：{status}）。{next}{drift} 恢复工程时请直接用 read_file 读取并核对 Git HEAD。',
  ],
  'handoff.gateEnabled': [
    'Pre-Work Gate enabled (marker={marker}, guardSubagents={subagents})',
    '动工确认门已开启（标记={marker}，拦截写权限子代理={subagents}）',
  ],
  'handoff.gateDisabled': ['Pre-Work Gate disabled', '动工确认门已关闭'],
  'handoff.contractActive': [
    '[Noematic Studio L3 Contract Active] {project} ({path}): {gate}, protected paths: {protectedPaths}, forbidden roots: {forbiddenRoots}, allowPush={allowPush}, locked roles({roles}), {review}, {fallback}. Before editing files or dispatching write workers, give a 3–5 line assessment and confirm via a marked ask_question card.',
    '[Noematic Studio L3 项目契约生效] {project}（{path}）：{gate}、受保护路径 {protectedPaths} 条、禁写目录 {forbiddenRoots} 个、允许 push={allowPush}、锁定角色({roles})、{review}、{fallback}。动工改文件或派写权限执行者前，请先给 3–5 行综合判断并弹出确认卡。',
  ],
  'handoff.reviewPolicy': [
    'Manager adversarial review (maxReworkRounds={maxReworkRounds}, passCriteria={passCriteria}, onExceed={onExceedMaxReworkRounds}, p2Policy={p2Policy})',
    'Manager对抗审查(返工上限={maxReworkRounds}轮,标准={passCriteria},超限={onExceedMaxReworkRounds},P2={p2Policy})',
  ],
  'handoff.delegationFallback': [
    'delegation fallback (allowManagerDecision={allowManagerDecision}, mustNotifyUser={mustNotifyUser}, preserveAuditIndependence={preserveAuditIndependence})',
    '派活异常兜底(Manager自主决策={allowManagerDecision},必须告知用户={mustNotifyUser},保持独立审计={preserveAuditIndependence})',
  ],
  'handoff.pendingNudge': [
    ' ({count} accumulated — consider running a batch piggyback review soon)',
    '（已积压 {count} 项，建议尽快安排一次顺带核查并清理）',
  ],
  'handoff.pendingVerify': [
    '[Noematic Studio Pending Verifications] {project} has {count} low-risk change(s) queued for the next formal audit (latest: {id} {summary}){nudge}.',
    '[Noematic Studio 待顺带核查] {project} 有 {count} 项低风险变更待下次正式审计顺带核查（最新：{id} {summary}）{nudge}。',
  ],
  'handoff.cacheStale': ['stale', '待刷新'],
  'handoff.cacheFresh': ['fresh', '有效'],
  'handoff.cacheStatus': [
    'Advisor TTL: authority {authority}; quotas {quotas}',
    '模型顾问缓存：权威分 {authority}；额度 {quotas}',
  ],
  'handoff.pitfallOutsideProject': ['Pitfall directory escapes project root: {path}', '错题本目录超出项目根目录范围: {path}'],
  'handoff.pitfallBusy': ['PITFALLS.md is locked by another process; retry shortly', 'PITFALLS.md 正被其他进程锁定，请稍后重试'],
  'handoff.pitfallHeading': ['# Project Pitfalls', '# 项目错题本'],
  'handoff.pitfallNotFile': ['PITFALLS.md target is not a regular file: {path}', 'PITFALLS.md 目标不是普通文件: {path}'],
  'handoff.pitfallRequired': ['Missing required pitfall option: {flag}', '缺少必填错题参数: {flag}'],
  'handoff.pitfall.symptom': ['**Symptom**: {value}', '**现象**：{value}'],
  'handoff.pitfall.cause': ['**Root Cause**: {value}', '**根因**：{value}'],
  'handoff.pitfall.fix': ['**Fix**: {value}', '**修复**：{value}'],
  'handoff.pitfall.prevention': ['**Prevention**: {value}', '**预防**：{value}'],
  'handoff.pitfall.files': ['**Files**: {value}', '**涉及文件**：{value}'],
  'verifyQueue.summaryRequired': ['Verification item requires a non-empty --summary', '待核查项必须提供非空 --summary'],
  'verifyQueue.auditHeader': [
    '{marker} {count} low-risk change(s) queued for piggyback verification in this formal audit:',
    '{marker} 本次正式审计需顺带核查 {count} 项低风险变更：',
  ],
  'verifyQueue.filesOverflow': ['{files} (+{overflow} more)', '{files}（另 {overflow} 个）'],
  'verifyQueue.files': ['files: {files}', '文件: {files}'],
  'verifyQueue.risk': ['risk: {risk}', '风险: {risk}'],
  'verifyQueue.selfCheck': ['self-check: {selfCheck}', '自检: {selfCheck}'],
  'verifyQueue.auditInstructions': [
    'Auditor instructions: alongside the main audit, inspect the **latest code state** for each item\'s risk focus and emit an explicit `pass` or `issue` verdict per item ID. Manager should clear passed items afterward via `verify-queue.mjs resolve "<project_dir>" --ids "<passed_ids>"`.',
    '审计指引：在完成主审计的同时，请对照**最新代码状态**逐项检查上述风险关注点，并按条目 ID 明确给出 `pass` 或 `issue` 裁决。审计通过后由 Manager 运行 `verify-queue.mjs resolve "<项目目录>" --ids "<通过的ID>"` 清理。',
  ],
  'verifyQueue.help': [
    [
      'Usage: node scripts/verify-queue.mjs <add|list|resolve|clear|prompt> "<project_dir>" [options]',
      '  add "<dir>" --summary "..." [--files "a.js,b.js"] [--risk "..."] [--self-check "..."] [--rev "..."] [--from-file "<json>"]',
      '  list "<dir>" [--json]',
      '  resolve "<dir>" --ids "pv-001,pv-002" | --all',
      '  clear "<dir>"',
      '  prompt "<dir>" [--lang en|zh]',
    ].join('\n'),
    [
      '用法: node scripts/verify-queue.mjs <add|list|resolve|clear|prompt> "<项目目录>" [选项]',
      '  add "<dir>" --summary "..." [--files "a.js,b.js"] [--risk "..."] [--self-check "..."] [--rev "..."] [--from-file "<json>"]',
      '  list "<dir>" [--json]',
      '  resolve "<dir>" --ids "pv-001,pv-002" | --all',
      '  clear "<dir>"',
      '  prompt "<dir>" [--lang en|zh]',
    ].join('\n'),
  ],
  'verifyQueue.sourceMissing': ['--from-file not found: {file}', '找不到 --from-file 文件: {file}'],
  'verifyQueue.sourceObject': ['--from-file must contain a JSON object', '--from-file 内容必须是 JSON 对象'],
  'verifyQueue.empty': ['No pending verification items.', '暂无待顺带核查项。'],
  'verifyQueue.listHeader': ['Pending verification queue ({count} item(s), {path}):', '待顺带核查队列（{count} 项，{path}）：'],
  'verifyQueue.resolveIdsRequired': ['resolve requires --ids "pv-001,..." or --all', 'resolve 必须指定 --ids "pv-001,..." 或 --all'],
  'cliBrain.timeoutPositive': ['Invalid --timeout value: must be a positive number of seconds', '无效的 --timeout 数值，必须为正数（秒）'],
  'cliBrain.unsupportedCli': ['Unsupported CLI: {cli} (supported: claude | codex)', '暂不支持的 CLI: {cli}（支持 claude | codex）'],
  'cliBrain.executableMissing': ['Local external CLI "{cli}" not found; ensure it is installed and on PATH', '找不到本机外部 CLI "{cli}"，请确认已安装并加入 PATH'],
  'cliBrain.unsafeBatchArguments': ['Batch launcher (.cmd/.bat) cannot safely pass these arguments; use the native CLI executable instead', '通用 .cmd/.bat 启动器无法安全传递本次参数，请改用 CLI 原生 .exe 或标准 npm 启动器'],
  'cliBrain.cliConflict': ['Contract conflict: project {project} locks {role} CLI to {locked} (requested {requested}). Pass --override-contract to override.', '契约冲突：项目 {project} 的 {role} 锁定 CLI 为 {locked}（请求了 {requested}）。如确需覆盖请显式加 --override-contract。'],
  'cliBrain.modelConflict': ['Contract conflict: project {project} locks {role} model to {locked} (requested {requested}). Pass --override-contract to override.', '契约冲突：项目 {project} 的 {role} 锁定模型为 {locked}（请求了 {requested}）。如确需覆盖请显式加 --override-contract。'],
  'cliBrain.fileMissing': ['{flag} file not found: {file}', '找不到 {flag} 文件: {file}'],
  'cliBrain.sandboxConflict': ['Security conflict: read-only mode {mode} cannot use --sandbox "{sandbox}"', '安全冲突：{mode} 只读模式禁止通过 --sandbox 指定 "{sandbox}"'],
  'cliBrain.contractSandboxConflict': ['Security conflict: contract {role}.sandbox="{sandbox}" conflicts with read-only mode {mode}', '安全冲突：项目契约 {role}.sandbox="{sandbox}" 与只读模式 {mode} 冲突'],
  'cliBrain.claudeAuditPrompt': [
    'Perform an independent read-only audit strictly based on the diff and acceptance checklist provided on stdin, and output a structured JSON verdict.',
    '请严格按 stdin 提供的代码差异与验收清单执行独立只读审计，输出结构化 JSON 裁决。',
  ],
  'cliBrain.claudePromptRequired': ['claude invocation requires --prompt or --prompt-file', 'claude 调用必须提供 --prompt 或 --prompt-file'],
  'cliBrain.codexPromptRequired': ['codex invocation requires --prompt, --prompt-file, or --input', 'codex 调用必须提供 --prompt、--prompt-file 或 --input'],
  'cliBrain.timedOut': ['cli-brain execution timed out (>{seconds}s)', 'cli-brain 执行超时（>{seconds}s）'],
  'cliBrain.unverifiedProbe': ['Probe succeeded, but routing metadata could not be verified from CLI output.', '探测成功，但未能从 CLI 输出中核验路由元数据。'],
  'cliBrain.help': [
    [
      'cli-brain — Unified external LLM CLI wrapper (avoids Windows PowerShell pipe deadlocks and read-only hangs)',
      '',
      'Usage:',
      '  cli-brain audit --project "<dir>" --input "<bundle>" [--prompt "<text>" | --prompt-file "<md>"] [--output "<out>"] [--no-pending-verify]',
      '  cli-brain exec  --project "<dir>" --prompt-file "<task.md>" [--cwd "<dir>"] [--sandbox workspace-write]',
      '  cli-brain probe --cli claude|codex [--model "<id>"] [--project "<dir>"]',
    ].join('\n'),
    [
      'cli-brain — 统一外部 LLM CLI 安全包装器（消除 Windows PowerShell 管道死锁与只读参数坑）',
      '',
      '用法:',
      '  cli-brain audit --project "<dir>" --input "<bundle>" [--prompt "<指令>" | --prompt-file "<md>"] [--output "<out>"] [--no-pending-verify]',
      '  cli-brain exec  --project "<dir>" --prompt-file "<task.md>" [--cwd "<dir>"] [--sandbox workspace-write]',
      '  cli-brain probe --cli claude|codex [--model "<id>"] [--project "<dir>"]',
    ].join('\n'),
  ],
  ctxInboxPending: [
    '[Noematic Studio Image Inbox] Detected {count} pending image(s) in {inbox}/ ({files}). Use a lightweight read-only research Subagent to read them and return text only.{cleanup}',
    '[Noematic Studio 图片收件箱] 检测到 {inbox}/ 中有 {count} 张待看图片（{files}）。请派一次性只读 research 子代理读图并仅回传纯文本结论。{cleanup}',
  ],
  ctxConfigHint: [
    'context-guard.mjs is a hook-only runner in v2.0.0. Use `node scripts/config-cli.mjs --status` to inspect or change settings.',
    'v2.0.0 中 context-guard.mjs 仅作为 Hook 运行器使用。查看或修改配置请改用 `node scripts/config-cli.mjs --status`。',
  ],
  '--global-only cannot be combined with --no-global': [
    '--global-only cannot be combined with --no-global',
    '--global-only 不能与 --no-global 同时使用',
  ],
  'Failed to write advisor cache': ['Failed to write advisor cache', '写入模型顾问缓存失败'],
  'The installation target overlaps the source directory': ['The installation target overlaps the source directory', '安装目标目录与源码目录存在重叠'],
  'Forbidden personal or secret file: {file}': ['Forbidden personal or secret file: {file}', '禁止包含个人隐私或敏感文件: {file}'],
  'Symbolic link in plugin source: {file}': ['Symbolic link in plugin source: {file}', '插件源码中不允许存在符号链接: {file}'],
  'Target exists. Use --force to update the installation.': ['Target exists. Use --force to update the installation.', '目标目录已存在，请加 --force 覆盖更新安装。'],
};
const en = Object.fromEntries(Object.entries(messages).map(([key, pair]) => [key, pair[0]]));
const zh = Object.fromEntries(Object.entries(messages).map(([key, pair]) => [key, pair[1]]));

export function t(key, vars = {}, lang = resolveLang()) {
  const template = (lang === 'zh' ? zh : en)[key] ?? en[key] ?? key;
  return template.replace(/\{([\w]+)\}/g, (match, name) => Object.hasOwn(vars, name) ? String(vars[name]) : match);
}
