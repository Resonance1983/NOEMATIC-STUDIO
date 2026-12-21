import { useState } from 'react';
import { studioRpc } from '../lib/rpc';
import type {
  ApiEndpointMeta,
  AppearanceMode,
  ConnectPreviewResult,
  GuardConfig,
  WorkspaceSnapshot,
} from '../lib/types';
import { Modal } from './Modal';

interface SettingsViewProps {
  snapshot: WorkspaceSnapshot;
  onSetAppearance: (mode: AppearanceMode) => Promise<void>;
  onTogglePause: () => Promise<void>;
  onSaveGuards: (guards: GuardConfig) => Promise<void>;
  onSaveApi: (channel: 'primary' | 'privateBackup', meta: ApiEndpointMeta) => Promise<void>;
  onReload: () => Promise<void>;
  onToast: (msg: string) => void;
}

const GUARD_GROUP_IDS: Record<'safety' | 'efficiency' | 'quality', string[]> = {
  safety: ['nativeWrite', 'nativeGit', 'binding'],
  efficiency: ['budget', 'workflow'],
  quality: ['privacy', 'workflow'],
};

const LEVEL_TEXT: Record<'H' | 'C' | 'S' | 'U', string> = {
  H: '宿主原生强拦截',
  C: 'Core 硬底线强制',
  S: '统一工作协议',
  U: '暂不支持 / 待实测',
};

const COVERAGE_TEXT: Record<string, string> = {
  privacy: '隐私隔离与静默禁采',
  binding: '项目身份与工作树校验',
  workflow: '显式 /noematic-studio 协议',
  nativeWrite: '宿主原生写目录拦截',
  nativeGit: '宿主原生高危 Git 拦截',
  budget: '对话水位与效能提醒',
};

type HostKey = 'antigravity' | 'codex' | 'claude';

const HOST_META: Array<{ key: HostKey; label: string; entry: string; cfgHint: string; skillHint: string }> = [
  {
    key: 'antigravity',
    label: 'Antigravity',
    entry: '显式入口 /noematic-studio',
    cfgHint: '例如：C:\\Users\\<用户>\\.gemini\\antigravity\\mcp_config.json',
    skillHint: '例如：C:\\Users\\<用户>\\.gemini\\config\\skills\\noematic-studio\\SKILL.md',
  },
  {
    key: 'codex',
    label: 'Codex',
    entry: '显式入口 $noematic-studio',
    cfgHint: '例如：C:\\Users\\<用户>\\.codex\\config.toml',
    skillHint: '例如：C:\\Users\\<用户>\\.codex\\skills\\noematic-studio\\SKILL.md',
  },
  {
    key: 'claude',
    label: 'Claude Code',
    entry: '显式入口 /noematic-studio',
    cfgHint: '例如：C:\\Users\\<用户>\\.claude.json',
    skillHint: '例如：C:\\Users\\<用户>\\.claude\\skills\\noematic-studio\\SKILL.md',
  },
];

export function SettingsView({
  snapshot,
  onSetAppearance,
  onTogglePause,
  onSaveGuards,
  onSaveApi,
  onReload,
  onToast,
}: SettingsViewProps) {
  const [guardModal, setGuardModal] = useState<'safety' | 'efficiency' | 'quality' | null>(null);
  const [guardDraft, setGuardDraft] = useState<GuardConfig>(snapshot.guards.config);
  const [apiModal, setApiModal] = useState<'primary' | 'privateBackup' | null>(null);
  const [apiDraft, setApiDraft] = useState<ApiEndpointMeta>(snapshot.settings.apis.primary);

  // Connect wizard modal
  const [connectHost, setConnectHost] = useState<HostKey | null>(null);
  const [connectCfgPath, setConnectCfgPath] = useState('');
  const [connectSkillPath, setConnectSkillPath] = useState('');
  const [connectUninstall, setConnectUninstall] = useState(false);
  const [connectPreview, setConnectPreview] = useState<ConnectPreviewResult | null>(null);
  const [busy, setBusy] = useState(false);

  const g = snapshot.guards.config;
  const { primary, privateBackup } = snapshot.settings.apis;
  const arbiter = snapshot.arbiter;

  const safeSum = g.safety.enabled
    ? `拦截高危推送 · 小改动上限 ${g.safety.greenMaxFiles} 文件 · 只读目录受保护`
    : '已关闭（项目契约红线仍生效）';
  const effSum = g.efficiency.enabled
    ? `对话水位 ${g.efficiency.contextPreset} 档（${g.efficiency.softK}k/${g.efficiency.hardK}k）· 图片${g.efficiency.imageGuard ? '防驻留已开' : '未拦截'}`
    : '已关闭';
  const qualSum = g.quality.enabled
    ? `禁止作者自审（核心硬底线） · ${g.quality.requireTestEvidence ? '验收需测试实证' : '宽松验收'}`
    : '禁止自审核心底线仍保持生效';

  const openGuard = (kind: 'safety' | 'efficiency' | 'quality') => {
    setGuardDraft(structuredClone(snapshot.guards.config));
    setGuardModal(kind);
  };

  const openConnect = (host: HostKey) => {
    setConnectHost(host);
    setConnectCfgPath('');
    setConnectSkillPath('');
    setConnectUninstall(false);
    setConnectPreview(null);
  };

  const runBusy = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      onToast(`操作未完成：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleConnectPreview = () =>
    runBusy(async () => {
      if (!connectHost || !connectCfgPath.trim() || !connectSkillPath.trim()) {
        onToast('请显式填写配置文件路径与技能文件路径');
        return;
      }
      const res = await studioRpc<ConnectPreviewResult>('connect.preview', {
        host: connectHost,
        uninstall: connectUninstall,
        targetPaths: {
          configPath: connectCfgPath.trim(),
          skillPath: connectSkillPath.trim(),
        },
      });
      setConnectPreview(res);
    });

  const handleConnectApply = () =>
    runBusy(async () => {
      if (!connectHost || !connectPreview?.previewId) return;
      const res = await studioRpc<{ state: string; code?: string }>('connect.apply', {
        previewId: connectPreview.previewId,
        confirm: true,
      });
      await onReload();
      if (res.state === 'installed' || res.state === 'unlinked') {
        setConnectHost(null);
        setConnectPreview(null);
        onToast(res.state === 'installed' ? '已授权写入托管段，待宿主重启加载验证' : '已安全卸载托管段');
      } else {
        onToast(`接入未应用：${res.code ?? res.state}`);
      }
    });

  const handleDrainQueue = () =>
    runBusy(async () => {
      const res = await studioRpc<{
        paused?: boolean;
        attempted: number;
        delivered: number;
        failed: number;
        revoked: number;
        expired: number;
      }>('arbiter.drain', { limit: 20 });
      await onReload();
      if (res.paused) {
        onToast('全局采集已暂停，队列保持静默');
      } else {
        onToast(
          `队列巡检完成：投递 ${res.delivered} · 失败/待重试 ${res.failed} · 撤销 ${res.revoked} · 过期清理 ${res.expired}`,
        );
      }
    });

  const handlePurgeQueue = (status: 'expired' | 'all') =>
    runBusy(async () => {
      const res = await studioRpc<{ removed: number }>('arbiter.purge', { status });
      await onReload();
      onToast(`已清理 ${res.removed} 条本地缓存队列项`);
    });

  const renderMatrix = (kind: 'safety' | 'efficiency' | 'quality') => {
    const ids = GUARD_GROUP_IDS[kind];
    const rows = snapshot.guards.capabilities.filter((c) => ids.includes(c.guardId));
    return (
      <div style={{ marginTop: 14 }}>
        <div className="eyebrow">各平台实际生效级别（如实展示，不虚标）</div>
        <div className="group-box">
          {rows.length ? (
            rows.map((row) => (
              <div className="group-row" key={`${row.host}-${row.guardId}`} style={{ padding: '8px 12px' }}>
                <strong style={{ fontSize: 12, textTransform: 'capitalize' }}>{row.host}</strong>
                <span className="muted">
                  {COVERAGE_TEXT[row.guardId] ?? row.coverage ?? row.guardId} · {LEVEL_TEXT[row.level]}
                </span>
                <span className={`tag ${row.level === 'U' ? 'warn' : 'ok'}`}>{row.level}</span>
              </div>
            ))
          ) : (
            <div className="group-row">
              <span className="muted">尚未探测宿主能力矩阵。</span>
            </div>
          )}
        </div>
      </div>
    );
  };

  const activeHostMeta = HOST_META.find((h) => h.key === connectHost) ?? null;

  return (
    <div className="settings-wrap">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <h2 className="page-title">连接与设置</h2>
          <p className="sub" style={{ marginTop: 3 }}>
            底层避坑细节自动默认生效，此处仅保留跨项目真正可控的选项
          </p>
        </div>
      </div>

      <div>
        <div className="eyebrow">外观与常规</div>
        <div className="group-box">
          <div className="group-row">
            <div>
              <strong style={{ fontSize: 13 }}>外观主题</strong>
              <div className="muted">切换白天 Frost、黑夜 Obsidian 或跟随系统</div>
            </div>
            <div className="seg">
              {(
                [
                  ['frost', '白天'],
                  ['obsidian', '黑夜'],
                  ['system', '跟随系统'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  type="button"
                  key={mode}
                  className={`seg-btn ${snapshot.settings.appearance === mode ? 'active' : ''}`}
                  onClick={() => onSetAppearance(mode)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="group-row">
            <div>
              <strong style={{ fontSize: 13 }}>全局自动采集</strong>
              <div className="muted">暂停后不再记录新数据，恢复不默认补读历史</div>
            </div>
            <button
              type="button"
              className={`switch ${!snapshot.settings.paused ? 'on' : ''}`}
              onClick={onTogglePause}
              aria-label="切换全局自动采集"
            />
          </div>
        </div>
      </div>

      <div>
        <div className="eyebrow">开发工具连接（先预览差异再授权写入；未接入平台不在托盘显示）</div>
        <div className="group-box">
          {HOST_META.map(({ key: hostKey, label, entry }) => {
            const quotaRow = snapshot.quotas.find(
              (q) => q.host.toLowerCase() === label.toLowerCase() || q.host.toLowerCase() === hostKey,
            );
            const connected = !!quotaRow?.connected;
            return (
              <div className="group-row interactive" key={hostKey} onClick={() => openConnect(hostKey)}>
                <div className="row-flex" style={{ gap: 10 }}>
                  <span className={`dot ${connected ? '' : 'muted'}`} />
                  <div>
                    <strong style={{ fontSize: 13 }}>{label}</strong>
                    <div className="muted">
                      {connected ? `已全局接入 · ${entry}` : `未接入 · ${entry} · 需显式路径预览授权`}
                    </div>
                  </div>
                </div>
                <div className="row-flex" style={{ gap: 8 }}>
                  <span className={`tag ${connected ? 'ok' : ''}`}>{connected ? '已接入' : '未接入'}</span>
                  <span className="muted">配置 ›</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div>
        <div className="eyebrow">专用采集 API 与单向容灾（仅存端点元信息，绝不明文落密钥）</div>
        <div className="notice-strip" style={{ marginBottom: 8 }}>
          <span>⚠</span>
          <span>提醒：采集分析片段可能包含敏感信息。常规失效自动切私密备用；私密失效绝不回退常规。</span>
        </div>
        <div className="group-box">
          <div
            className="group-row interactive"
            onClick={() => {
              setApiDraft({ ...primary });
              setApiModal('primary');
            }}
          >
            <div>
              <div className="row-flex">
                <strong style={{ fontSize: 13 }}>常规采集 API（主通道）</strong>
                <span className={`tag ${primary.status === 'online' && primary.endpoint.trim() ? 'ok' : 'bad'}`}>
                  {primary.status === 'online' && primary.endpoint.trim() ? '正常' : '未配置 / 失效'}
                </span>
              </div>
              <div className="muted">{primary.provider} · 服务「标准」项目</div>
            </div>
            <span className="muted">配置 ›</span>
          </div>

          <div
            className="group-row interactive"
            onClick={() => {
              setApiDraft({ ...privateBackup });
              setApiModal('privateBackup');
            }}
          >
            <div>
              <div className="row-flex">
                <strong style={{ fontSize: 13 }}>私密专用 API（敏感通道 & 备用）</strong>
                <span className={`tag ${privateBackup.status === 'online' && privateBackup.endpoint.trim() ? 'ok' : 'bad'}`}>
                  {privateBackup.status === 'online' && privateBackup.endpoint.trim() ? '正常' : '未配置 · 禁回退'}
                </span>
              </div>
              <div className="muted">{privateBackup.provider} · 服务「私密」项目及故障备份</div>
            </div>
            <span className="muted">配置 ›</span>
          </div>

          {arbiter && (
            <div className="group-row">
              <div>
                <div className="row-flex" style={{ gap: 8 }}>
                  <strong style={{ fontSize: 12.5 }}>本地加密容灾队列</strong>
                  <span className="tag ok">{arbiter.dpapiProtected ? '系统凭证加密保护' : '本地加密'}</span>
                </div>
                <div className="muted num" style={{ marginTop: 2 }}>
                  待发 {arbiter.queued} · 失败 {arbiter.failed} · 已撤销 {arbiter.revoked} · 已过期 {arbiter.expired} · 占用{' '}
                  {(arbiter.totalBytes / 1024).toFixed(1)} KB / {(arbiter.maxBytes / (1024 * 1024)).toFixed(0)} MB
                </div>
              </div>
              <div className="row-flex" style={{ gap: 6 }}>
                <button type="button" className="btn btn-sm btn-quiet" disabled={busy} onClick={() => void handleDrainQueue()}>
                  巡检队列
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-quiet"
                  disabled={busy || arbiter.queued + arbiter.failed + arbiter.revoked + arbiter.expired === 0}
                  onClick={() => void handlePurgeQueue('all')}
                >
                  清空队列
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div>
        <div className="eyebrow">工程守卫（跨项目通用 · 按感知层级精简为 3 类）</div>
        <div className="group-box">
          {(
            [
              ['safety', '安全防线', '按平台实测生效', safeSum],
              ['efficiency', '费用与效能', '支持端轻提醒', effSum],
              ['quality', '质量把关', 'Studio 强制核验', qualSum],
            ] as const
          ).map(([key, title, sense, summary]) => (
            <div className="group-row" key={key}>
              <div>
                <div className="row-flex" style={{ gap: 7 }}>
                  <strong style={{ fontSize: 13 }}>{title}</strong>
                  <span className="tag">{sense}</span>
                </div>
                <div className="muted" style={{ marginTop: 2 }}>{summary}</div>
              </div>
              <div className="row-flex" style={{ gap: 12 }}>
                <button type="button" className="btn btn-sm btn-quiet" onClick={() => openGuard(key)}>
                  详细设置 ›
                </button>
                <button
                  type="button"
                  className={`switch ${g[key].enabled ? 'on' : ''}`}
                  onClick={() => {
                    const next = structuredClone(g);
                    next[key].enabled = !next[key].enabled;
                    onSaveGuards(next);
                  }}
                  aria-label={`切换${title}`}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div>
        <div className="eyebrow">诊断与存储状态</div>
        <div className="group-box">
          <details className="diag">
            <summary>查看技术诊断详情</summary>
            <div className="muted mono selectable" style={{ marginTop: 8 }}>
              私有库：{snapshot.diagnostics.dbPath} · 协议 v{snapshot.diagnostics.protocolVersion} · 结构 v
              {snapshot.diagnostics.schemaVersion} · 运行时 {snapshot.diagnostics.nodeVersion || '本地服务'}
              {arbiter ? ` · 策略版本 r${arbiter.policyRev} / 端点版本 r${arbiter.endpointRev}` : ''}
            </div>
          </details>
        </div>
      </div>

      {activeHostMeta && (
        <Modal
          title={`${activeHostMeta.label} · 托管接入与卸载预览`}
          infoOnly
          onClose={() => setConnectHost(null)}
        >
          <div className="stack-sm">
            <div className="notice-strip">
              <span>✦</span>
              <span>严禁静默修改全局配置。请显式填入目标文件路径，先预览变更差异与哈希，再手动授权写入或卸载。</span>
            </div>
            <div className="seg" style={{ width: 'fit-content' }}>
              <button
                type="button"
                className={`seg-btn ${!connectUninstall ? 'active' : ''}`}
                onClick={() => {
                  setConnectUninstall(false);
                  setConnectPreview(null);
                }}
              >
                接入托管段
              </button>
              <button
                type="button"
                className={`seg-btn ${connectUninstall ? 'active' : ''}`}
                onClick={() => {
                  setConnectUninstall(true);
                  setConnectPreview(null);
                }}
              >
                安全卸载托管段
              </button>
            </div>
            <div className="field">
              <label>目标配置文件路径</label>
              <input
                className="input mono"
                placeholder={activeHostMeta.cfgHint}
                value={connectCfgPath}
                onChange={(e) => {
                  setConnectCfgPath(e.target.value);
                  setConnectPreview(null);
                }}
              />
            </div>
            <div className="field">
              <label>目标技能文件路径（必须以 noematic-studio\SKILL.md 结尾）</label>
              <input
                className="input mono"
                placeholder={activeHostMeta.skillHint}
                value={connectSkillPath}
                onChange={(e) => {
                  setConnectSkillPath(e.target.value);
                  setConnectPreview(null);
                }}
              />
            </div>
            {connectPreview && (
              <div className="group-box">
                <div className="group-row">
                  <strong style={{ fontSize: 12.5 }}>预览状态</strong>
                  <span className={`tag ${connectPreview.state === 'previewed' ? 'ok' : 'bad'}`}>
                    {connectPreview.state === 'previewed'
                      ? '无冲突，可安全应用'
                      : `存在冲突（${connectPreview.code ?? connectPreview.state}），已拒绝覆盖`}
                  </span>
                </div>
                {(connectPreview.diff ?? []).map((item, idx) => (
                  <div className="group-row" key={idx} style={{ alignItems: 'flex-start' }}>
                    <div>
                      <div className="mono" style={{ fontSize: 11.5 }}>{item.path}</div>
                      <div className="muted">
                        {item.action}
                        {item.section ? ` · ${item.section}` : ''}
                      </div>
                    </div>
                    <span className="tag">{item.changed === false ? '无变化' : '待变更'}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="row-flex" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void handleConnectPreview()}>
                探测并预览差异
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={busy || connectPreview?.state !== 'previewed' || !connectPreview.previewId}
                onClick={() => void handleConnectApply()}
              >
                {connectUninstall ? '确认安全卸载' : '确认授权写入'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {guardModal === 'safety' && (
        <Modal
          title="安全防线 · 详细设置（项目契约红线高于全局开关）"
          onClose={() => setGuardModal(null)}
          onConfirm={async () => {
            await onSaveGuards(guardDraft);
            setGuardModal(null);
          }}
        >
          <label className="row-flex" style={{ marginBottom: 10 }}>
            <input
              type="checkbox"
              checked={guardDraft.safety.blockHighRiskGit}
              onChange={(e) =>
                setGuardDraft({ ...guardDraft, safety: { ...guardDraft.safety, blockHighRiskGit: e.target.checked } })
              }
            />
            <span className="sub">拦截未经授权的远端推送、硬重置与强删分支</span>
          </label>
          <label className="row-flex" style={{ marginBottom: 12 }}>
            <input
              type="checkbox"
              checked={guardDraft.safety.requirePlanOnBigChange}
              onChange={(e) =>
                setGuardDraft({
                  ...guardDraft,
                  safety: { ...guardDraft.safety, requirePlanOnBigChange: e.target.checked },
                })
              }
            />
            <span className="sub">红道跨模块大改动强制先出方案确认再动工（日常小改零摩擦）</span>
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="field">
              <label>小改动参考文件上限</label>
              <input
                className="input num"
                type="number"
                min={1}
                value={guardDraft.safety.greenMaxFiles}
                onChange={(e) =>
                  setGuardDraft({
                    ...guardDraft,
                    safety: { ...guardDraft.safety, greenMaxFiles: Math.max(1, Number(e.target.value) || 3) },
                  })
                }
              />
            </div>
            <div className="field">
              <label>触碰受保护文件策略</label>
              <select
                className="select"
                value={guardDraft.safety.onProtected}
                onChange={(e) =>
                  setGuardDraft({ ...guardDraft, safety: { ...guardDraft.safety, onProtected: e.target.value } })
                }
              >
                <option value="ask">确认一次并记忆</option>
                <option value="force_ask">每次强制确认</option>
              </select>
            </div>
          </div>
          <div className="field">
            <label>默认只读保护目录（逗号分隔）</label>
            <input
              className="input mono"
              value={guardDraft.safety.globalReadonly}
              onChange={(e) =>
                setGuardDraft({ ...guardDraft, safety: { ...guardDraft.safety, globalReadonly: e.target.value } })
              }
            />
          </div>
          {renderMatrix('safety')}
        </Modal>
      )}

      {guardModal === 'efficiency' && (
        <Modal
          title="费用与效能 · 详细设置（到阈值轻提醒）"
          onClose={() => setGuardModal(null)}
          onConfirm={async () => {
            await onSaveGuards(guardDraft);
            setGuardModal(null);
          }}
        >
          <div className="field">
            <label>对话长度水位档位</label>
            <select
              className="select"
              value={guardDraft.efficiency.contextPreset}
              onChange={(e) => {
                const p = e.target.value;
                const presets: Record<string, [number, number]> = { A: [120, 160], B: [150, 220], C: [200, 280] };
                const [softK, hardK] = presets[p] ?? [guardDraft.efficiency.softK, guardDraft.efficiency.hardK];
                setGuardDraft({ ...guardDraft, efficiency: { ...guardDraft.efficiency, contextPreset: p, softK, hardK } });
              }}
            >
              <option value="A">A 省钱档（120k 软提醒 / 160k 强提醒）</option>
              <option value="B">B 均衡档（150k 软提醒 / 220k 强提醒 · 推荐）</option>
              <option value="C">C 宽松档（200k 软提醒 / 280k 强提醒）</option>
              <option value="自定义">自定义阈值</option>
            </select>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="field">
              <label>软提醒（k Tokens）</label>
              <input
                className="input num"
                type="number"
                value={guardDraft.efficiency.softK}
                onChange={(e) =>
                  setGuardDraft({
                    ...guardDraft,
                    efficiency: { ...guardDraft.efficiency, contextPreset: '自定义', softK: Number(e.target.value) || 150 },
                  })
                }
              />
            </div>
            <div className="field">
              <label>强提醒（k Tokens）</label>
              <input
                className="input num"
                type="number"
                value={guardDraft.efficiency.hardK}
                onChange={(e) =>
                  setGuardDraft({
                    ...guardDraft,
                    efficiency: { ...guardDraft.efficiency, contextPreset: '自定义', hardK: Number(e.target.value) || 220 },
                  })
                }
              />
            </div>
          </div>
          <label className="row-flex" style={{ marginBottom: 8 }}>
            <input
              type="checkbox"
              checked={guardDraft.efficiency.imageGuard}
              onChange={(e) =>
                setGuardDraft({ ...guardDraft, efficiency: { ...guardDraft.efficiency, imageGuard: e.target.checked } })
              }
            />
            <span className="sub">启用图片防驻留保护（避免大量截图导致主会话变慢变贵）</span>
          </label>
          {renderMatrix('efficiency')}
        </Modal>
      )}

      {guardModal === 'quality' && (
        <Modal
          title="质量把关 · 详细设置"
          onClose={() => setGuardModal(null)}
          onConfirm={async () => {
            await onSaveGuards(guardDraft);
            setGuardModal(null);
          }}
        >
          <div className="notice-strip" style={{ marginBottom: 12 }}>
            <span>✦</span>
            <span>禁止作者自审属于核心硬底线，由 Studio 强制执行，不可通过普通开关放宽。</span>
          </div>
          <label className="row-flex" style={{ marginBottom: 10 }}>
            <input
              type="checkbox"
              checked={guardDraft.quality.requireTestEvidence}
              onChange={(e) =>
                setGuardDraft({
                  ...guardDraft,
                  quality: { ...guardDraft.quality, requireTestEvidence: e.target.checked },
                })
              }
            />
            <span className="sub">阶段交付必须附带可核实的回归测试证据</span>
          </label>
          {renderMatrix('quality')}
        </Modal>
      )}

      {apiModal && (
        <Modal
          title={`配置 ${apiModal === 'primary' ? '常规采集 API' : '私密专用 API（兼备用）'}`}
          onClose={() => setApiModal(null)}
          onConfirm={async () => {
            await onSaveApi(apiModal, apiDraft);
            setApiModal(null);
          }}
        >
          <div className="notice-strip" style={{ marginBottom: 12 }}>
            <span>⚠</span>
            <span>提醒：采集分析片段可能包含敏感信息，请仅填入信任端点；密钥由系统凭证管理器隔离保管，切勿在此粘贴密钥。</span>
          </div>
          <div className="field">
            <label>服务名称</label>
            <input
              className="input"
              value={apiDraft.provider}
              onChange={(e) => setApiDraft({ ...apiDraft, provider: e.target.value })}
            />
          </div>
          <div className="field">
            <label>端点地址（不含密钥）</label>
            <input
              className="input mono"
              value={apiDraft.endpoint}
              onChange={(e) => setApiDraft({ ...apiDraft, endpoint: e.target.value })}
            />
          </div>
          <div className="field">
            <label>通道状态</label>
            <select
              className="select"
              value={apiDraft.status}
              onChange={(e) => setApiDraft({ ...apiDraft, status: e.target.value })}
            >
              <option value="online">已就绪</option>
              <option value="down">未启用 / 暂不可用</option>
            </select>
          </div>
        </Modal>
      )}
    </div>
  );
}
