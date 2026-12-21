import { useState } from 'react';
import { studioRpc } from '../lib/rpc';
import type {
  ExtractPreviewResult,
  UsagePreviewResult,
  WorkspaceSnapshot,
} from '../lib/types';
import { Modal } from './Modal';

interface UsageViewProps {
  snapshot: WorkspaceSnapshot;
  activeProjectId: string;
  onSaveBudget: (limit: number) => Promise<void>;
  onReload: () => Promise<void>;
  onToast: (msg: string) => void;
}

const HOST_LABELS: Record<string, string> = {
  antigravity: 'Antigravity',
  codex: 'Codex',
  claude: 'Claude Code',
};

const LAYER_LABELS: Record<number, string> = {
  1: '一层 · 本机用量扫描',
  2: '二层 · 脱敏提炼',
  3: '三层 · 快速校准',
};

export function UsageView({
  snapshot,
  activeProjectId,
  onSaveBudget,
  onReload,
  onToast,
}: UsageViewProps) {
  const [usageTab, setUsageTab] = useState<'all' | 'history' | 'task'>('all');
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [coldOpen, setColdOpen] = useState(false);
  const [coldLayer, setColdLayer] = useState<1 | 2 | 3>(1);
  const [budgetVal, setBudgetVal] = useState(snapshot.settings.apiBudget.limit);
  const [busy, setBusy] = useState(false);

  // Layer 1 state
  const [l1Host, setL1Host] = useState<'antigravity' | 'codex' | 'claude'>('codex');
  const [l1Dir, setL1Dir] = useState('');
  const [l1PreviewDir, setL1PreviewDir] = useState('');
  const [l1Preview, setL1Preview] = useState<UsagePreviewResult | null>(null);

  // Layer 2 state
  const [l2Host, setL2Host] = useState<'antigravity' | 'codex' | 'claude'>('codex');
  const [l2ProjectId, setL2ProjectId] = useState(activeProjectId);
  const [l2Text, setL2Text] = useState('');
  const [l2Preview, setL2Preview] = useState<ExtractPreviewResult | null>(null);

  // Layer 3 state
  const [l3Model, setL3Model] = useState('');
  const [l3Host, setL3Host] = useState<'antigravity' | 'codex' | 'claude'>('antigravity');
  const [l3Dim, setL3Dim] = useState(snapshot.dimensions[0]?.id ?? 'code');
  const [l3Score, setL3Score] = useState(88);
  const [l3PrefCat, setL3PrefCat] = useState('审美风格');
  const [l3PrefText, setL3PrefText] = useState('');

  const connected = snapshot.quotas.filter((q) => q.connected);
  const rows = snapshot.usage.filter((u) => usageTab === 'all' || u.source === usageTab);
  const batches = snapshot.importBatches ?? [];

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      onToast(`操作未完成：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleL1Preview = () =>
    runAction(async () => {
      if (!l1Dir.trim()) {
        onToast('请先填写已授权的本地统计目录路径');
        return;
      }
      const dir = l1Dir.trim();
      const res = await studioRpc<UsagePreviewResult>('coldstart.preview_usage', {
        host: l1Host,
        sourceDir: dir,
      });
      setL1PreviewDir(dir);
      setL1Preview(res);
    });

  const handleL1Import = () =>
    runAction(async () => {
      if (!l1Preview || !l1PreviewDir) return;
      const res = await studioRpc<{ inserted: number; skippedDuplicates: number }>(
        'coldstart.import_usage',
        { host: l1Host, sourceDir: l1PreviewDir, confirm: true },
      );
      await onReload();
      setL1Preview(null);
      setColdOpen(false);
      onToast(`已导入 ${res.inserted} 条用量记录（跳过重复 ${res.skippedDuplicates} 条）`);
    });

  const handleL2Preview = () =>
    runAction(async () => {
      const lines = l2Text
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (!lines.length) {
        onToast('请先输入至少一条待脱敏的历史片段');
        return;
      }
      const res = await studioRpc<ExtractPreviewResult>('coldstart.preview_extract', {
        projectId: l2ProjectId || undefined,
        host: l2Host,
        snippets: lines.map((text) => ({ text })),
      });
      setL2Preview(res);
    });

  const handleL2Run = () =>
    runAction(async () => {
      if (!l2Preview) return;
      const lines = l2Text
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await studioRpc<{ queuedCount: number; ratingsImported: number; preferencesPending: number }>(
        'coldstart.run_extract',
        {
          projectId: l2ProjectId || undefined,
          host: l2Host,
          snippets: lines.map((text) => ({ text })),
          confirm: true,
          enqueueOnly: true,
        },
      );
      await onReload();
      setL2Preview(null);
      setL2Text('');
      setColdOpen(false);
      onToast(
        res.queuedCount > 0
          ? `已脱敏并加密入队 ${res.queuedCount} 批任务（需已配置对应采集端点；变更端点将自动撤销以防泄露）`
          : `已提炼 ${res.ratingsImported} 条历史评价与 ${res.preferencesPending} 条待确认偏好`,
      );
    });

  const handleL3Calibrate = () =>
    runAction(async () => {
      const ratings = l3Model.trim()
        ? [{ modelId: l3Model.trim(), host: l3Host, dimId: l3Dim, score: l3Score, effort: 'High' }]
        : [];
      const preferences = l3PrefText.trim()
        ? [{ category: l3PrefCat.trim() || '审美风格', text: l3PrefText.trim() }]
        : [];
      if (!ratings.length && !preferences.length) {
        onToast('请至少填写一项模型评分或个人偏好');
        return;
      }
      const res = await studioRpc<{ ratingsAdded: number; preferencesAdded: number }>(
        'coldstart.quick_calibrate',
        { ratings, preferences, confirm: true },
      );
      await onReload();
      setL3Model('');
      setL3PrefText('');
      setColdOpen(false);
      onToast(`已完成快速初始化：写入 ${res.ratingsAdded} 条评分、${res.preferencesAdded} 条偏好`);
    });

  const handleRevertBatch = (batchId: string) =>
    runAction(async () => {
      const res = await studioRpc<{
        removedUsage: number;
        revokedRatings: number;
        removedPreferences: number;
      }>('coldstart.revert', { batchId, confirm: true });
      await onReload();
      onToast(
        `已撤回批次：移除 ${res.removedUsage} 条用量、撤销 ${res.revokedRatings} 条评价、移除 ${res.removedPreferences} 条偏好`,
      );
    });

  return (
    <div className="stack">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <h2 className="page-title">额度与用量</h2>
          <p className="sub" style={{ marginTop: 3 }}>
            主显 5h 短期窗口余量，次要展示周额度与重置时间；订阅额度不折算现金，未知不冒充为零
          </p>
        </div>
        <div className="row-flex">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setBudgetVal(snapshot.settings.apiBudget.limit);
              setBudgetOpen(true);
            }}
          >
            参考预算 {snapshot.settings.apiBudget.currency} {snapshot.settings.apiBudget.limit}/月
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => {
              setL2ProjectId(activeProjectId || snapshot.projects[0]?.id || '');
              setL1Preview(null);
              setL2Preview(null);
              setColdOpen(true);
            }}
          >
            导入历史数据
          </button>
        </div>
      </div>

      {connected.length ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(248px, 1fr))', gap: 14 }}>
          {connected.map((h) => {
            const has5h = typeof h.left5h === 'number';
            const hasWeek = typeof h.leftWeek === 'number';
            const warn5h = has5h && (h.left5h as number) < 30;
            const modeLabel =
              h.billingKind === 'subscription' ? '订阅额度' : h.billingKind === 'payg' ? '按量计费' : '计费未知';

            return (
              <div className="focus-card" key={h.host} style={{ padding: '16px 18px' }}>
                <div className="between" style={{ marginBottom: 10 }}>
                  <div className="row-flex" style={{ gap: 6 }}>
                    <span className={`dot ${h.stale || !has5h ? 'muted' : warn5h ? 'warn' : ''}`} />
                    <strong>{h.host}</strong>
                  </div>
                  <div className="row-flex" style={{ gap: 6 }}>
                    {h.stale && <span className="tag warn">过期旧值</span>}
                    <span className="muted">{modeLabel}</span>
                  </div>
                </div>

                <div className="between" style={{ alignItems: 'baseline', marginBottom: 6 }}>
                  <div
                    className="num"
                    style={{
                      fontSize: 28,
                      fontWeight: 750,
                      lineHeight: 1,
                      color: !has5h ? 'var(--ink-3)' : warn5h ? 'var(--amber)' : 'var(--ink)',
                    }}
                  >
                    {has5h ? `${Math.round(h.left5h as number)}%` : h.billingKind === 'payg' ? '按量' : '未知'}
                  </div>
                  <div className="muted">
                    {h.errorCode
                      ? `状态：${h.errorCode}`
                      : h.billingKind === 'payg'
                      ? h.reset5h || '按量计费'
                      : has5h
                      ? `5h 窗口 · ${h.reset5h || '重置时间未知'}`
                      : '等待读取额度'}
                  </div>
                </div>
                <div className="bar">
                  <i
                    className={warn5h ? 'warn' : ''}
                    style={{ width: `${has5h ? Math.max(0, Math.min(100, h.left5h as number)) : 0}%` }}
                  />
                </div>

                <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--line)' }}>
                  {h.billingKind === 'payg' ? (
                    <div className="muted">按量计费 · 无周额度窗口</div>
                  ) : hasWeek ? (
                    <>
                      <div className="between" style={{ marginBottom: 5 }}>
                        <span className="muted">周额度余量</span>
                        <span className="num sub" style={{ fontWeight: 600 }}>
                          {Math.round(h.leftWeek as number)}%{' '}
                          <span className="muted" style={{ fontWeight: 400 }}>
                            · {h.resetWeek || '周重置'}
                          </span>
                        </span>
                      </div>
                      <div className="bar thin">
                        <i style={{ width: `${Math.max(0, Math.min(100, h.leftWeek as number))}%` }} />
                      </div>
                    </>
                  ) : (
                    <div className="muted">周额度余量：未知</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="focus-card">
          <strong style={{ fontSize: 14 }}>暂无已接入平台额度读数</strong>
          <p className="sub" style={{ marginTop: 5 }}>
            前往「连接与设置」完成开发工具接入后，此处将展示各平台的 5h 窗口与周额度余量。
          </p>
        </div>
      )}

      <div>
        <div className="between" style={{ marginBottom: 8 }}>
          <span className="eyebrow" style={{ margin: 0 }}>历史用量记录</span>
          <div className="seg">
            {(
              [
                ['all', '全部'],
                ['history', '历史导入'],
                ['task', '协作任务'],
              ] as const
            ).map(([k, label]) => (
              <button
                type="button"
                key={k}
                className={`seg-btn ${usageTab === k ? 'active' : ''}`}
                onClick={() => setUsageTab(k)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="group-box">
          {rows.length ? (
            rows.map((u) => (
              <div className="group-row" key={u.id}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 550 }}>{u.label}</div>
                  <div className="muted">
                    {HOST_LABELS[u.host] ?? u.host} · {u.observedAt.slice(0, 16).replace('T', ' ')}
                  </div>
                </div>
                <strong className="num">{u.tokens.toLocaleString()} Token</strong>
              </div>
            ))
          ) : (
            <div className="group-row">
              <span className="muted">尚无用量明细记录（不主动扫描历史，需经显式授权导入）。</span>
            </div>
          )}
        </div>
      </div>

      {batches.length > 0 && (
        <div>
          <div className="eyebrow">历史冷启动批次（支持一键可逆撤回）</div>
          <div className="group-box">
            {batches.map((b) => (
              <div className="group-row" key={b.id}>
                <div>
                  <div className="row-flex" style={{ gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>{LAYER_LABELS[b.layer] ?? `第 ${b.layer} 层`}</strong>
                    {b.host && <span className="tag">{HOST_LABELS[b.host] ?? b.host}</span>}
                    <span className={`tag ${b.status === 'active' ? 'ok' : ''}`}>
                      {b.status === 'active' ? '生效中' : '已撤回'}
                    </span>
                  </div>
                  <div className="muted" style={{ marginTop: 2 }}>
                    共 {b.itemCount} 项 · {b.createdAt.slice(0, 16).replace('T', ' ')}
                    {b.revertedAt ? ` · 撤回于 ${b.revertedAt.slice(0, 16).replace('T', ' ')}` : ''}
                  </div>
                </div>
                {b.status === 'active' && (
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    disabled={busy}
                    onClick={() => void handleRevertBatch(b.id)}
                  >
                    撤回此批次
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {budgetOpen && (
        <Modal
          title="月度参考预算（非账户真实余额）"
          onClose={() => setBudgetOpen(false)}
          onConfirm={async () => {
            if (budgetVal <= 0) return;
            await onSaveBudget(budgetVal);
            setBudgetOpen(false);
          }}
        >
          <div className="field">
            <label>月度参考上限（{snapshot.settings.apiBudget.currency}）</label>
            <input
              className="input num"
              type="number"
              min={1}
              value={budgetVal}
              onChange={(e) => setBudgetVal(Number(e.target.value))}
            />
          </div>
        </Modal>
      )}

      {coldOpen && (
        <Modal
          title="三层渐进式历史冷启动向导"
          infoOnly
          onClose={() => setColdOpen(false)}
        >
          <div className="seg" style={{ marginBottom: 14 }}>
            {(
              [
                [1, '一层 · 用量扫描'],
                [2, '二层 · 脱敏提炼'],
                [3, '三层 · 30秒校准'],
              ] as const
            ).map(([layer, label]) => (
              <button
                type="button"
                key={layer}
                className={`seg-btn ${coldLayer === layer ? 'active' : ''}`}
                onClick={() => setColdLayer(layer)}
              >
                {label}
              </button>
            ))}
          </div>

          {coldLayer === 1 && (
            <div className="stack-sm">
              <div className="notice-strip">
                <span>✦</span>
                <span>仅读取你显式指定的本机统计元数据目录，绝不自动探测全局配置或上传对话正文，可按批次一键撤回。</span>
              </div>
              <div className="field">
                <label>来源平台</label>
                <select
                  className="select"
                  value={l1Host}
                  onChange={(e) => {
                    setL1Host(e.target.value as 'antigravity' | 'codex' | 'claude');
                    setL1Preview(null);
                  }}
                >
                  <option value="antigravity">Antigravity</option>
                  <option value="codex">Codex</option>
                  <option value="claude">Claude Code</option>
                </select>
              </div>
              <div className="field">
                <label>已授权的本地统计目录（绝对路径）</label>
                <input
                  className="input mono"
                  placeholder="例如：D:\GameDevelop\Exports\usage-meta"
                  value={l1Dir}
                  onChange={(e) => {
                    setL1Dir(e.target.value);
                    setL1Preview(null);
                  }}
                />
              </div>
              {l1Preview && (
                <div className="group-box">
                  <div className="group-row">
                    <span className="sub">扫描文件数</span>
                    <strong className="num">{l1Preview.scannedFiles}</strong>
                  </div>
                  <div className="group-row">
                    <span className="sub">待导入记录 / 重复跳过</span>
                    <strong className="num">
                      {l1Preview.itemCount} 条 / {l1Preview.skippedDuplicates} 重复
                    </strong>
                  </div>
                  <div className="group-row">
                    <span className="sub">汇总 Token（仅同平台）</span>
                    <strong className="num">{l1Preview.totalTokens.toLocaleString()}</strong>
                  </div>
                </div>
              )}
              <div className="row-flex" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void handleL1Preview()}>
                  扫描预览
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={busy || !l1Preview}
                  onClick={() => void handleL1Import()}
                >
                  确认导入
                </button>
              </div>
            </div>
          )}

          {coldLayer === 2 && (
            <div className="stack-sm">
              <div className="notice-strip">
                <span>⚠</span>
                <span>本地先脱敏密钥/令牌/路径再预览；导入评价永久归入历史桶（不挤占近期 5 条），偏好进入待确认池。</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="field">
                  <label>来源平台</label>
                  <select
                    className="select"
                    value={l2Host}
                    onChange={(e) => {
                      setL2Host(e.target.value as 'antigravity' | 'codex' | 'claude');
                      setL2Preview(null);
                    }}
                  >
                    <option value="antigravity">Antigravity</option>
                    <option value="codex">Codex</option>
                    <option value="claude">Claude Code</option>
                  </select>
                </div>
                <div className="field">
                  <label>归属项目（决定隐私通道）</label>
                  <select
                    className="select"
                    value={l2ProjectId}
                    onChange={(e) => {
                      setL2ProjectId(e.target.value);
                      setL2Preview(null);
                    }}
                  >
                    <option value="">全局（按标准通道）</option>
                    {snapshot.projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}（{p.privacyMode === 'standard' ? '标准' : p.privacyMode === 'private' ? '私密' : '静默'}）
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="field">
                <label>历史复盘或偏好摘录（每行一条）</label>
                <textarea
                  className="input"
                  rows={4}
                  placeholder="粘贴你希望脱敏后提炼的历史复盘片段（系统将先在本地擦除密钥与路径）"
                  value={l2Text}
                  onChange={(e) => {
                    setL2Text(e.target.value);
                    setL2Preview(null);
                  }}
                />
              </div>
              {l2Preview && (
                <div className="group-box">
                  <div className="group-row">
                    <span className="sub">路由通道与脱敏结果</span>
                    <span className="tag ok">
                      {l2Preview.targetChannel === 'private_backup' ? '私密专用通道（禁回退）' : '常规 → 私密备用'} · 含敏感项并已脱敏 {l2Preview.redactedCount} 条
                    </span>
                  </div>
                  {l2Preview.items.slice(0, 3).map((item, idx) => (
                    <div className="group-row" key={idx} style={{ alignItems: 'flex-start' }}>
                      <span className="muted mono" style={{ fontSize: 11.5 }}>{item.text}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="row-flex" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void handleL2Preview()}>
                  本地脱敏预览
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={busy || !l2Preview}
                  onClick={() => void handleL2Run()}
                >
                  确认加密入队
                </button>
              </div>
            </div>
          )}

          {coldLayer === 3 && (
            <div className="stack-sm">
              <div className="notice-strip">
                <span>✦</span>
                <span>30 秒手工录入一条基准模型评分或核心偏好，无需导入历史即可立刻启用 Manager 选型参考（可撤回）。</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="field">
                  <label>常用模型名称（可选）</label>
                  <input
                    className="input"
                    placeholder="例如：gpt-6.2-sol"
                    value={l3Model}
                    onChange={(e) => setL3Model(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label>所属平台</label>
                  <select
                    className="select"
                    value={l3Host}
                    onChange={(e) => setL3Host(e.target.value as 'antigravity' | 'codex' | 'claude')}
                  >
                    <option value="antigravity">Antigravity</option>
                    <option value="codex">Codex</option>
                    <option value="claude">Claude Code</option>
                  </select>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="field">
                  <label>擅长维度</label>
                  <select className="select" value={l3Dim} onChange={(e) => setL3Dim(e.target.value)}>
                    {snapshot.dimensions.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>基准分（0-100，默认 High）</label>
                  <input
                    className="input num"
                    type="number"
                    min={0}
                    max={100}
                    value={l3Score}
                    onChange={(e) => setL3Score(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                  />
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', gap: 10 }}>
                <div className="field">
                  <label>核心偏好分类</label>
                  <input
                    className="input"
                    value={l3PrefCat}
                    onChange={(e) => setL3PrefCat(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label>核心跨项目偏好（可选）</label>
                  <input
                    className="input"
                    placeholder="例如：界面极简留白、低饱和、拒绝复杂炫技特效"
                    value={l3PrefText}
                    onChange={(e) => setL3PrefText(e.target.value)}
                  />
                </div>
              </div>
              <div className="row-flex" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={busy}
                  onClick={() => void handleL3Calibrate()}
                >
                  确认写入基准
                </button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
