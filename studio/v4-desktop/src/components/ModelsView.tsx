import { useMemo, useState } from 'react';
import type { ModelView, ScoreResult, WorkspaceSnapshot } from '../lib/types';
import { Modal } from './Modal';

interface ModelsViewProps {
  snapshot: WorkspaceSnapshot;
  onSaveRules: (weights: { authority: number; recent: number; history: number }, effortWeights: { High: number; Medium: number; Low: number; unknown: number }) => Promise<void>;
  onAddDimension: (name: string) => Promise<void>;
  onAddRating: (payload: { modelId: string; host: string; dimId: string; effort: 'High' | 'Medium' | 'Low'; score: number; reason: string }) => Promise<void>;
  onRevokeRating: (eventId: string) => Promise<void>;
  onToggleAuthSource: (id: string, status: 'online' | 'down') => Promise<void>;
}

const RADAR_COLORS = ['var(--accent)', 'var(--indigo)', 'var(--violet)', 'var(--amber)'];

function getModelDimScore(model: ModelView, dimId: string): ScoreResult {
  if (dimId === 'all') return model.overall;
  return model.byDim[dimId] ?? model.overall;
}

export function ModelsView({
  snapshot,
  onSaveRules,
  onAddDimension,
  onAddRating,
  onRevokeRating,
  onToggleAuthSource,
}: ModelsViewProps) {
  const [tab, setTab] = useState<'board' | 'compare' | 'sources'>('board');
  const [selectedDim, setSelectedDim] = useState<string>('all');
  const [selectedHost, setSelectedHost] = useState<string>('全部');
  const [compareIds, setCompareIds] = useState<string[]>(() =>
    snapshot.models.slice(0, 3).map((m) => m.id),
  );
  const [inspectTarget, setInspectTarget] = useState<{ modelId: string; dimId: string } | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [dimOpen, setDimOpen] = useState(false);
  const [ratingOpen, setRatingOpen] = useState(false);

  const [wAuth, setWAuth] = useState(snapshot.settings.weights.authority);
  const [wRec, setWRec] = useState(snapshot.settings.weights.recent);
  const [wHist, setWHist] = useState(snapshot.settings.weights.history);
  const [eMed, setEMed] = useState(snapshot.settings.effortWeights.Medium);
  const [eLow, setELow] = useState(snapshot.settings.effortWeights.Low);
  const [eUnk, setEUnk] = useState(snapshot.settings.effortWeights.unknown);

  const [newDimName, setNewDimName] = useState('');
  const [rateModel, setRateModel] = useState('');
  const [rateHost, setRateHost] = useState('Antigravity');
  const [rateDim, setRateDim] = useState('ui');
  const [rateEffort, setRateEffort] = useState<'High' | 'Medium' | 'Low'>('High');
  const [rateScore, setRateScore] = useState(92);
  const [rateReason, setRateReason] = useState('');

  const hosts = useMemo(() => {
    const s = new Set<string>(snapshot.models.map((m) => m.host));
    for (const q of snapshot.quotas) s.add(q.host);
    return ['全部', ...Array.from(s)];
  }, [snapshot.models, snapshot.quotas]);

  const ranked = useMemo(() => {
    return snapshot.models
      .filter((m) => selectedHost === '全部' || m.host === selectedHost)
      .map((m) => ({ model: m, res: getModelDimScore(m, selectedDim) }))
      .sort((a, b) => {
        const diff = (b.res.total ?? -1) - (a.res.total ?? -1);
        if (diff !== 0) return diff;
        return (b.model.usageStats?.totalTokens ?? 0) - (a.model.usageStats?.totalTokens ?? 0);
      });
  }, [snapshot.models, selectedHost, selectedDim]);

  const picked = useMemo(
    () => snapshot.models.filter((m) => compareIds.includes(m.id)),
    [snapshot.models, compareIds],
  );

  const onlineAuthCount = snapshot.authSources.filter((s) =>
    ['online', 'healthy', 'ok', 'available'].includes(s.status),
  ).length;

  const inspectModel = inspectTarget
    ? snapshot.models.find((m) => m.id === inspectTarget.modelId) ?? null
    : null;
  const inspectRes =
    inspectModel && inspectTarget ? getModelDimScore(inspectModel, inspectTarget.dimId) : null;

  return (
    <div className="stack">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <h2 className="page-title">模型经验</h2>
          <p className="sub" style={{ marginTop: 3 }}>
            点击任意模型查看加权公式、多源权威依据与历史评价明细
          </p>
        </div>
        <div className="row-flex">
          <button
            type="button"
            className="btn btn-sm btn-quiet"
            onClick={() => {
              setWAuth(snapshot.settings.weights.authority);
              setWRec(snapshot.settings.weights.recent);
              setWHist(snapshot.settings.weights.history);
              setEMed(snapshot.settings.effortWeights.Medium);
              setELow(snapshot.settings.effortWeights.Low);
              setEUnk(snapshot.settings.effortWeights.unknown);
              setRulesOpen(true);
            }}
          >
            ⚙ 评分与档位规则
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setDimOpen(true)}>
            + 维度
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => {
              setRateModel(snapshot.models[0]?.id ?? 'gemini-neon');
              setRateHost(snapshot.models[0]?.host ?? 'Antigravity');
              setRateDim(snapshot.dimensions[0]?.id ?? 'ui');
              setRateEffort('High');
              setRateScore(92);
              setRateReason('');
              setRatingOpen(true);
            }}
          >
            + 录入评价
          </button>
        </div>
      </div>

      <div className="tabs">
        <button
          type="button"
          className={`tab-btn ${tab === 'board' ? 'active' : ''}`}
          onClick={() => setTab('board')}
        >
          能力排行
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === 'compare' ? 'active' : ''}`}
          onClick={() => setTab('compare')}
        >
          雷达对比 ({picked.length})
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === 'sources' ? 'active' : ''}`}
          onClick={() => setTab('sources')}
        >
          权威来源 ({onlineAuthCount}/{snapshot.authSources.length})
        </button>
      </div>

      {tab === 'sources' && (
        <div className="group-box">
          {snapshot.authSources.map((s) => {
            const online = ['online', 'healthy', 'ok', 'available'].includes(s.status);
            return (
              <div className="group-row" key={s.id}>
                <div>
                  <strong style={{ fontSize: 13 }}>{s.name}</strong>
                  <div className="muted">
                    {s.focus} · 状态 {online ? '在线' : s.status === 'down' ? '暂不可用' : '待同步'}
                  </div>
                </div>
                <div className="row-flex">
                  <span className={`tag ${online ? 'ok' : s.status === 'down' ? 'bad' : ''}`}>
                    {online ? '正常' : s.status === 'down' ? '已失效' : '未同步'}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    onClick={() => onToggleAuthSource(s.id, online ? 'down' : 'online')}
                  >
                    {online ? '模拟失效' : '标为正常'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'compare' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
          <div className="focus-card">
            <div className="row-flex" style={{ marginBottom: 10 }}>
              {picked.map((m, i) => (
                <span key={m.id} className="tag" style={{ color: RADAR_COLORS[i % 4] }}>
                  {m.name}
                </span>
              ))}
            </div>
            {picked.length >= 2 && snapshot.dimensions.length >= 3 ? (
              <svg viewBox="0 0 320 280" style={{ width: '100%', maxWidth: 340, display: 'block', margin: '0 auto' }}>
                {[25, 50, 75, 100].map((v) => {
                  const pts = snapshot.dimensions
                    .map((_, i) => {
                      const a = (Math.PI * 2 * i) / snapshot.dimensions.length - Math.PI / 2;
                      return `${160 + Math.cos(a) * (v / 100) * 94},${140 + Math.sin(a) * (v / 100) * 94}`;
                    })
                    .join(' ');
                  return <polygon key={v} points={pts} fill="none" stroke="var(--line-strong)" />;
                })}
                {snapshot.dimensions.map((d, i) => {
                  const a = (Math.PI * 2 * i) / snapshot.dimensions.length - Math.PI / 2;
                  const x = 160 + Math.cos(a) * 94;
                  const y = 140 + Math.sin(a) * 94;
                  const lx = 160 + Math.cos(a) * 118;
                  const ly = 140 + Math.sin(a) * 118;
                  return (
                    <g key={d.id}>
                      <line x1={160} y1={140} x2={x} y2={y} stroke="var(--line)" />
                      <text x={lx} y={ly} fill="var(--ink-2)" fontSize={11} textAnchor="middle" dominantBaseline="middle">
                        {d.name}
                      </text>
                    </g>
                  );
                })}
                {picked.map((m, mi) => {
                  const pts = snapshot.dimensions
                    .map((d, i) => {
                      const val = getModelDimScore(m, d.id).total ?? 0;
                      const a = (Math.PI * 2 * i) / snapshot.dimensions.length - Math.PI / 2;
                      return `${160 + Math.cos(a) * (val / 100) * 94},${140 + Math.sin(a) * (val / 100) * 94}`;
                    })
                    .join(' ');
                  return (
                    <polygon
                      key={m.id}
                      points={pts}
                      fill={RADAR_COLORS[mi % 4]}
                      fillOpacity={0.14}
                      stroke={RADAR_COLORS[mi % 4]}
                      strokeWidth={2}
                    />
                  );
                })}
              </svg>
            ) : (
              <p className="sub">请在能力排行中勾选至少 2 个模型进行雷达对比。</p>
            )}
          </div>
          <div className="group-box">
            {snapshot.dimensions.map((d) => (
              <div className="group-row" key={d.id} style={{ display: 'block' }}>
                <div className="between" style={{ marginBottom: 6 }}>
                  <strong style={{ fontSize: 12.5 }}>{d.name}</strong>
                  <div className="row-flex" style={{ gap: 10 }}>
                    {picked.map((m, i) => {
                      const sc = getModelDimScore(m, d.id).total;
                      return (
                        <button
                          type="button"
                          key={m.id}
                          className="num"
                          style={{ fontSize: 12, fontWeight: 650, color: RADAR_COLORS[i % 4] }}
                          onClick={() => setInspectTarget({ modelId: m.id, dimId: d.id })}
                        >
                          {m.name.split(' ')[0]} {sc !== null ? sc.toFixed(1) : '—'}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {picked.map((m, i) => (
                    <div className="bar" key={m.id}>
                      <i style={{ width: `${getModelDimScore(m, d.id).total ?? 0}%`, background: RADAR_COLORS[i % 4] }} />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'board' && (
        <div className="stack-sm">
          <div className="between" style={{ flexWrap: 'wrap' }}>
            <div className="row-flex" style={{ gap: 4 }}>
              <button
                type="button"
                className={`btn btn-sm ${selectedDim === 'all' ? 'btn-primary' : 'btn-quiet'}`}
                onClick={() => setSelectedDim('all')}
              >
                综合
              </button>
              {snapshot.dimensions.map((d) => (
                <button
                  type="button"
                  key={d.id}
                  className={`btn btn-sm ${selectedDim === d.id ? 'btn-primary' : 'btn-quiet'}`}
                  onClick={() => setSelectedDim(d.id)}
                >
                  {d.name}
                </button>
              ))}
            </div>
            <select
              className="select"
              style={{ width: 'auto', padding: '4px 9px', fontSize: 12 }}
              value={selectedHost}
              onChange={(e) => setSelectedHost(e.target.value)}
            >
              {hosts.map((h) => (
                <option key={h} value={h}>
                  平台：{h}
                </option>
              ))}
            </select>
          </div>

          <div className="group-box">
            <div className="lb-head">
              <span>对比</span>
              <span style={{ textAlign: 'center' }}>#</span>
              <span>模型</span>
              <span>得分构成</span>
              <span style={{ textAlign: 'right' }}>综合分</span>
            </div>
            {ranked.length ? (
              ranked.map(({ model: m, res }, idx) => (
                <div className="lb-item" key={m.id}>
                  <input
                    type="checkbox"
                    checked={compareIds.includes(m.id)}
                    onChange={(e) => {
                      if (e.target.checked) {
                        if (compareIds.length < 4) setCompareIds([...compareIds, m.id]);
                      } else {
                        setCompareIds(compareIds.filter((id) => id !== m.id));
                      }
                    }}
                  />
                  <span className="num muted" style={{ textAlign: 'center', fontWeight: 650 }}>
                    {idx + 1}
                  </span>
                  <button
                    type="button"
                    style={{ textAlign: 'left' }}
                    onClick={() => setInspectTarget({ modelId: m.id, dimId: selectedDim })}
                  >
                    <div className="row-flex" style={{ gap: 6 }}>
                      <span style={{ fontWeight: 600, fontSize: 13.5 }}>{m.name}</span>
                      {res.total === null && (m.usageStats?.count ?? 0) > 0 && <span className="tag">已使用 · 待评分</span>}
                      {res.total !== null && res.preliminary && <span className="tag warn">初步估计</span>}
                    </div>
                    <div className="muted num">
                      {m.host} · {res.totalSamples} 条评分样本
                      {(m.usageStats?.count ?? 0) > 0
                        ? ` · 历史调用 ${m.usageStats!.count} 次（${(m.usageStats!.totalTokens / 1_000_000).toFixed(2)}M Token）`
                        : ''}
                    </div>
                  </button>
                  <div>
                    <div className="stack-bar">
                      {res.normalized.authority > 0 && (
                        <span style={{ width: `${res.normalized.authority * 100}%`, background: 'var(--indigo)' }} />
                      )}
                      {res.normalized.recent > 0 && (
                        <span style={{ width: `${res.normalized.recent * 100}%`, background: 'var(--accent)' }} />
                      )}
                      {res.normalized.history > 0 && (
                        <span style={{ width: `${res.normalized.history * 100}%`, background: 'var(--violet)' }} />
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    style={{ textAlign: 'right' }}
                    onClick={() => setInspectTarget({ modelId: m.id, dimId: selectedDim })}
                  >
                    <span
                      className="num"
                      style={{
                        fontSize: res.total !== null ? 18 : 13,
                        fontWeight: 700,
                        color: res.total !== null ? 'var(--accent)' : 'var(--ink-3)',
                      }}
                    >
                      {res.total !== null ? res.total.toFixed(1) : '待评分'}
                    </span>
                    <span className="muted"> ›</span>
                  </button>
                </div>
              ))
            ) : (
              <div className="group-row">
                <span className="muted">尚无模型评分记录。点击右上角「+ 录入评价」或通过显式对话积累实测数据。</span>
              </div>
            )}
          </div>
        </div>
      )}

      {inspectModel && inspectRes && inspectTarget && (
        <Modal
          title={`${inspectModel.name} · ${
            inspectTarget.dimId === 'all'
              ? '综合维度'
              : snapshot.dimensions.find((d) => d.id === inspectTarget.dimId)?.name ?? inspectTarget.dimId
          }`}
          infoOnly
          onClose={() => setInspectTarget(null)}
        >
          <div className="between" style={{ marginBottom: 12 }}>
            <div>
              <span className="num" style={{ fontSize: 28, fontWeight: 750, color: 'var(--accent)' }}>
                {inspectRes.total !== null ? inspectRes.total.toFixed(1) : '—'}
              </span>
              <span className="muted" style={{ marginLeft: 8 }}>
                有效样本 {inspectRes.nEff.toFixed(2)} {inspectRes.preliminary ? '· 初步估计' : '· 证据充分'}
              </span>
            </div>
          </div>

          <div className="group-box" style={{ marginBottom: 14 }}>
            {(
              [
                ['多源权威', inspectRes.buckets.authority, inspectRes.normalized.authority, 'var(--indigo)'],
                ['近 5 条评价', inspectRes.buckets.recent, inspectRes.normalized.recent, 'var(--accent)'],
                ['更早历史', inspectRes.buckets.history, inspectRes.normalized.history, 'var(--violet)'],
              ] as const
            ).map(([label, b, eff, color]) => (
              <div className="group-row" key={label} style={{ padding: '9px 12px' }}>
                <div className="row-flex">
                  <span className="dot" style={{ background: color }} />
                  <strong style={{ fontSize: 12.5 }}>{label}</strong>
                  <span className="muted">样本 {b.samples}</span>
                </div>
                <span className="num" style={{ fontSize: 12.5 }}>
                  {b.score !== null ? `${b.score.toFixed(1)} 分 · 生效权重 ${(eff * 100).toFixed(0)}%` : '暂无数据（已自动归一化）'}
                </span>
              </div>
            ))}
          </div>

          <div className="eyebrow">历史评价依据（支持事件级撤销）</div>
          <div className="group-box">
            {inspectModel.ratings
              .filter((r) => inspectTarget.dimId === 'all' || r.dimId === inspectTarget.dimId)
              .map((r) => (
                <div className="group-row" key={r.id} style={{ padding: '9px 12px' }}>
                  <div>
                    <div className="row-flex" style={{ gap: 6 }}>
                      <strong className="num" style={{ fontSize: 13 }}>{r.score}</strong>
                      <span className="tag">{r.effort}</span>
                      {r.splitWeight < 1 && (
                        <span className="tag">拆分 {Math.round(r.splitWeight * 100)}%</span>
                      )}
                      {r.origin === 'import' && <span className="tag">历史导入</span>}
                    </div>
                    <div className="muted" style={{ marginTop: 2 }}>
                      {r.reason || '结构化实测记录'} · {r.observedAt.slice(0, 10)}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    style={{ color: 'var(--danger)' }}
                    onClick={() => onRevokeRating(r.eventId)}
                  >
                    撤销
                  </button>
                </div>
              ))}
            {inspectModel.ratings.filter((r) => inspectTarget.dimId === 'all' || r.dimId === inspectTarget.dimId).length === 0 && (
              <div className="group-row">
                <span className="muted">该维度暂无人工或对话评价明细。</span>
              </div>
            )}
          </div>
        </Modal>
      )}

      {rulesOpen && (
        <Modal
          title="评分与思考档位加权规则"
          onClose={() => setRulesOpen(false)}
          onConfirm={async () => {
            if (wAuth + wRec + wHist !== 100) return;
            await onSaveRules(
              { authority: wAuth, recent: wRec, history: wHist },
              { High: 100, Medium: eMed, Low: eLow, unknown: eUnk },
            );
            setRulesOpen(false);
          }}
        >
          <div className="eyebrow">三桶默认权重（总和须为 100%）</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
            <div className="field">
              <label>多源权威 (%)</label>
              <input className="input num" type="number" min={0} max={100} value={wAuth} onChange={(e) => setWAuth(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>近 5 条评价 (%)</label>
              <input className="input num" type="number" min={0} max={100} value={wRec} onChange={(e) => setWRec(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>更早历史 (%)</label>
              <input className="input num" type="number" min={0} max={100} value={wHist} onChange={(e) => setWHist(Number(e.target.value))} />
            </div>
          </div>
          {wAuth + wRec + wHist !== 100 && (
            <div className="notice-strip" style={{ marginBottom: 12 }}>
              当前权重之和为 {wAuth + wRec + wHist}%，请调整为 100%。
            </div>
          )}

          <div className="eyebrow" style={{ marginTop: 8 }}>思考强度折算权重（High 固定 100%）</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
            <div className="field">
              <label>Medium (%)</label>
              <input className="input num" type="number" min={10} max={100} value={eMed} onChange={(e) => setEMed(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>Low (%)</label>
              <input className="input num" type="number" min={10} max={100} value={eLow} onChange={(e) => setELow(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>未知档位 (%)</label>
              <input className="input num" type="number" min={10} max={100} value={eUnk} onChange={(e) => setEUnk(Number(e.target.value))} />
            </div>
          </div>
        </Modal>
      )}

      {dimOpen && (
        <Modal
          title="新增能力维度"
          onClose={() => setDimOpen(false)}
          onConfirm={async () => {
            if (!newDimName.trim()) return;
            await onAddDimension(newDimName.trim());
            setNewDimName('');
            setDimOpen(false);
          }}
        >
          <div className="field">
            <label>维度名称</label>
            <input
              className="input"
              value={newDimName}
              onChange={(e) => setNewDimName(e.target.value)}
              placeholder="例如：UE 蓝图与架构"
            />
          </div>
        </Modal>
      )}

      {ratingOpen && (
        <Modal
          title="手动录入模型评价（默认 High 档位）"
          onClose={() => setRatingOpen(false)}
          onConfirm={async () => {
            if (!rateModel.trim() || rateScore < 0 || rateScore > 100) return;
            await onAddRating({
              modelId: rateModel.trim(),
              host: rateHost.trim() || 'Antigravity',
              dimId: rateDim,
              effort: rateEffort,
              score: rateScore,
              reason: rateReason.trim() || '手动评分',
            });
            setRatingOpen(false);
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="field">
              <label>模型标识</label>
              <input className="input" value={rateModel} onChange={(e) => setRateModel(e.target.value)} placeholder="gemini-neon" />
            </div>
            <div className="field">
              <label>所属平台</label>
              <input className="input" value={rateHost} onChange={(e) => setRateHost(e.target.value)} placeholder="Antigravity" />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
            <div className="field">
              <label>维度</label>
              <select className="select" value={rateDim} onChange={(e) => setRateDim(e.target.value)}>
                {snapshot.dimensions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>思考档位</label>
              <select className="select" value={rateEffort} onChange={(e) => setRateEffort(e.target.value as 'High' | 'Medium' | 'Low')}>
                <option value="High">High (100%)</option>
                <option value="Medium">Medium ({snapshot.settings.effortWeights.Medium}%)</option>
                <option value="Low">Low ({snapshot.settings.effortWeights.Low}%)</option>
              </select>
            </div>
            <div className="field">
              <label>评分（0–100）</label>
              <input className="input num" type="number" min={0} max={100} value={rateScore} onChange={(e) => setRateScore(Number(e.target.value))} />
            </div>
          </div>
          <div className="field">
            <label>评价依据</label>
            <input className="input" value={rateReason} onChange={(e) => setRateReason(e.target.value)} placeholder="简述本次表现依据" />
          </div>
        </Modal>
      )}
    </div>
  );
}
