import { useMemo, useState } from 'react';
import type { ModelView, RatingEntry, ScoreResult, WorkspaceSnapshot } from '../lib/types';
import { Modal } from './Modal';

interface ModelsViewProps {
  snapshot: WorkspaceSnapshot;
  onSaveRules: (
    weights: { authority: number; recent: number; history: number },
    effortWeights: { High: number; Medium: number; Low: number; unknown: number },
  ) => Promise<boolean>;
  onAddDimension: (name: string) => Promise<boolean>;
  onAddRating: (payload: {
    modelId: string;
    host: string;
    dimId: string;
    effort: 'High' | 'Medium' | 'Low';
    score: number;
    reason: string;
  }) => Promise<boolean>;
  onRevokeRating: (eventId: string) => Promise<boolean>;
  onToggleAuthSource: (id: string, status: 'online' | 'down') => Promise<boolean>;
  onSyncAuthSources: () => Promise<boolean>;
}

const RADAR_COLORS = ['var(--accent)', 'var(--indigo)', 'var(--violet)', 'var(--amber)'];

function getModelDimScore(model: ModelView, dimId: string): ScoreResult {
  if (dimId === 'all') return model.overall;
  return model.byDim[dimId] ?? model.overall;
}

function formatCompactTokens(tokens: number | null | undefined): string {
  if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens <= 0) return '暂无';
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`;
  return String(Math.round(tokens));
}

function efficiencyTierMeta(tier: 'high' | 'balanced' | 'heavy' | null | undefined): { label: string; cls: string } | null {
  if (tier === 'high') return { label: '高性价比', cls: 'ok' };
  if (tier === 'balanced') return { label: '性价比均衡', cls: 'indigo' };
  if (tier === 'heavy') return { label: '重消耗', cls: 'warn' };
  return null;
}

function ratingVerdictMeta(r: RatingEntry): { label: string; cls: string } {
  if (r.verdict === 'praise') return { label: '✦ 显式力赞', cls: 'ok' };
  if (r.verdict === 'smooth') return { label: '✓ 顺滑达成', cls: 'ok' };
  if (r.verdict === 'minor_fix') return { label: '◐ 小修可用', cls: 'warn' };
  if (r.verdict === 'rework') return { label: '↺ 返工瑕疵', cls: 'bad' };
  if (r.verdict === 'fail') return { label: '✕ 严重翻车', cls: 'bad' };
  if (r.sourceTag === '委派交付') return { label: '委派交付', cls: 'indigo' };
  if (r.origin === 'manual') return { label: '人工录入', cls: '' };
  if (r.score < 70) return { label: '↺ 返工瑕疵', cls: 'bad' };
  return { label: r.sourceTag || '对话实测', cls: 'ok' };
}

function ratingDisplayScore(r: RatingEntry): number {
  return typeof r.effectiveScore === 'number' && Number.isFinite(r.effectiveScore) ? r.effectiveScore : r.score;
}

function ratingBriefText(r: RatingEntry): string {
  const raw = (r.brief || r.reason || r.narrative || '历史评价记录').trim();
  return raw.length > 26 ? `${raw.slice(0, 24)}…` : raw;
}

export function ModelsView({
  snapshot,
  onSaveRules,
  onAddDimension,
  onAddRating,
  onRevokeRating,
  onToggleAuthSource,
  onSyncAuthSources,
}: ModelsViewProps) {
  const [tab, setTab] = useState<'board' | 'sources'>('board');
  const [selectedDim, setSelectedDim] = useState<string>('all');
  const [selectedHost, setSelectedHost] = useState<string>('全部');
  const [compareMode, setCompareMode] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [radarOpen, setRadarOpen] = useState(false);

  const [inspectTarget, setInspectTarget] = useState<{ modelId: string; dimId: string } | null>(null);
  const [detailRatingId, setDetailRatingId] = useState<string | null>(null);

  const [rulesOpen, setRulesOpen] = useState(false);
  const [dimOpen, setDimOpen] = useState(false);
  const [ratingOpen, setRatingOpen] = useState(false);
  const [syncingAuth, setSyncingAuth] = useState(false);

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

  const dimNameMap = useMemo(
    () => new Map(snapshot.dimensions.map((d) => [d.id, d.name])),
    [snapshot.dimensions],
  );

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

  const togglePick = (id: string) => {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 4) return prev;
      return [...prev, id];
    });
  };

  const toggleCompareMode = () => {
    setCompareMode((prev) => {
      if (prev) setCompareIds([]);
      return !prev;
    });
  };

  const handleSyncAuth = async () => {
    setSyncingAuth(true);
    try {
      await onSyncAuthSources();
    } finally {
      setSyncingAuth(false);
    }
  };

  const filteredRatings = inspectModel && inspectTarget
    ? inspectModel.ratings.filter(
        (r) => inspectTarget.dimId === 'all' || r.dimId === inspectTarget.dimId,
      )
    : [];
  const detailRating =
    inspectModel && detailRatingId
      ? inspectModel.ratings.find((r) => r.id === detailRatingId) ?? null
      : null;

  return (
    <div className="stack">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <h2 className="page-title">模型经验</h2>
          <p className="sub" style={{ marginTop: 3 }}>
            综合多源权威基准与个人历史实测，点击任意模型查看得分构成与历史评价
          </p>
        </div>
        <div className="row-flex">
          {tab === 'board' && (
            <button
              type="button"
              className={`btn btn-sm ${compareMode ? 'btn-active-mode' : ''}`}
              onClick={toggleCompareMode}
            >
              {compareMode ? '✕ 退出对比' : '⇄ 模型对比'}
            </button>
          )}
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
            ⚙ 规则
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setDimOpen(true)}>
            + 维度
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => {
              setRateModel(snapshot.models[0]?.id ?? 'gemini-4-neon');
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
          className={`tab-btn ${tab === 'sources' ? 'active' : ''}`}
          onClick={() => {
            setCompareMode(false);
            setCompareIds([]);
            setTab('sources');
          }}
        >
          权威来源 ({onlineAuthCount}/{snapshot.authSources.length})
        </button>
      </div>

      {tab === 'sources' && (
        <div className="stack-sm">
          <div className="focus-card between" style={{ padding: '14px 16px' }}>
            <div>
              <strong style={{ fontSize: 13.5 }}>
                多源权威基准（{onlineAuthCount}/{snapshot.authSources.length} 已生效）
              </strong>
              <div className="muted" style={{ marginTop: 2 }}>
                同步已核验公开基准快照以稳固 40% 权威桶分值；未收录模型自动归一化跳过，绝不编分
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={syncingAuth}
              onClick={() => void handleSyncAuth()}
            >
              {syncingAuth ? '同步中…' : '↻ 同步权威基准'}
            </button>
          </div>
          <div className="group-box">
            {snapshot.authSources.map((s) => {
              const online = ['online', 'healthy', 'ok', 'available'].includes(s.status);
              return (
                <div className="group-row" key={s.id}>
                  <div>
                    <div className="row-flex" style={{ gap: 7 }}>
                      <strong style={{ fontSize: 13 }}>{s.name}</strong>
                      <span className={`tag ${online ? 'ok' : s.status === 'down' ? 'bad' : ''}`}>
                        {online ? '已生效' : s.status === 'down' ? '已停用' : '待同步'}
                      </span>
                      {(s.modelCount ?? 0) > 0 && (
                        <span className="tag mono">{s.modelCount} 个模型</span>
                      )}
                    </div>
                    <div className="muted" style={{ marginTop: 2 }}>
                      {s.focus} · {s.updatedAt.slice(0, 10)}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    onClick={() => onToggleAuthSource(s.id, online ? 'down' : 'online')}
                  >
                    {online ? '模拟失效' : '恢复生效'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'board' && (
        <div className="stack-sm">
          <div className="between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div className="row-flex" style={{ gap: 4, flex: '1 1 420px', minWidth: 0 }}>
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
            <div className="row-flex" style={{ gap: 10, marginLeft: 'auto', flexShrink: 0 }}>
              <span className="muted">
                <span className="dot" style={{ background: 'var(--indigo)', marginRight: 3 }} />
                权威 ·{' '}
                <span className="dot" style={{ marginRight: 3 }} />
                近期 ·{' '}
                <span className="dot violet" style={{ marginRight: 3 }} />
                历史
              </span>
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
          </div>

          <div className={`group-box ${compareMode ? 'lb-compare' : ''}`}>
            <div className="lb-head">
              {compareMode && <span>选</span>}
              <span style={{ textAlign: 'center' }}>#</span>
              <span>模型</span>
              <span>得分构成</span>
              <span style={{ textAlign: 'right' }}>综合分</span>
            </div>
            {ranked.length ? (
              ranked.map(({ model: m, res }, idx) => {
                const isPicked = compareIds.includes(m.id);
                const authScore = res.buckets.authority.score;
                const barTitle = `权威 ${Math.round(res.normalized.authority * 100)}% · 近期 ${Math.round(
                  res.normalized.recent * 100,
                )}% · 历史 ${Math.round(res.normalized.history * 100)}%`;
                return (
                  <div
                    className={`lb-item ${compareMode && isPicked ? 'selected' : ''}`}
                    key={m.id}
                    style={{ cursor: 'pointer' }}
                    onClick={() => {
                      if (compareMode) {
                        togglePick(m.id);
                      } else {
                        setDetailRatingId(null);
                        setInspectTarget({ modelId: m.id, dimId: selectedDim });
                      }
                    }}
                  >
                    {compareMode && (
                      <input
                        type="checkbox"
                        className="lb-check"
                        checked={isPicked}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => togglePick(m.id)}
                      />
                    )}
                    <span className="num muted" style={{ textAlign: 'center', fontWeight: 650 }}>
                      {idx + 1}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div className="row-flex" style={{ gap: 6 }}>
                        <span style={{ fontWeight: 600, fontSize: 13.5 }}>{m.name}</span>
                        <span className="tag">{m.host}</span>
                        {selectedDim === 'speed' && efficiencyTierMeta(m.efficiency?.tier) && (
                          <span className={`tag ${efficiencyTierMeta(m.efficiency?.tier)!.cls}`}>
                            {efficiencyTierMeta(m.efficiency?.tier)!.label}
                          </span>
                        )}
                        {res.total === null && (m.usageStats?.count ?? 0) > 0 && (
                          <span className="tag">待评分</span>
                        )}
                      </div>
                      <div className="muted num" style={{ marginTop: 2 }}>
                        {authScore !== null ? `权威 ${authScore.toFixed(1)} · ` : ''}
                        {res.totalSamples} 条评价
                        {(m.usageStats?.count ?? 0) > 0
                          ? selectedDim === 'speed' && m.usageStats?.avgTokensPerSession
                            ? ` · 场均 ${formatCompactTokens(m.usageStats.avgTokensPerSession)} Token（${m.usageStats.count} 场）`
                            : ` · ${m.usageStats!.count} 场调用（${(m.usageStats!.totalTokens / 1_000_000).toFixed(2)}M Token）`
                          : ''}
                      </div>
                    </div>
                    <div title={barTitle}>
                      <div className="stack-bar">
                        {res.normalized.authority > 0 && (
                          <span
                            style={{ width: `${res.normalized.authority * 100}%`, background: 'var(--indigo)' }}
                          />
                        )}
                        {res.normalized.recent > 0 && (
                          <span
                            style={{ width: `${res.normalized.recent * 100}%`, background: 'var(--accent)' }}
                          />
                        )}
                        {res.normalized.history > 0 && (
                          <span
                            style={{ width: `${res.normalized.history * 100}%`, background: 'var(--violet)' }}
                          />
                        )}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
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
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="group-row">
                <span className="muted">
                  尚无模型记录。可在「权威来源」同步基准，或在「连接与设置 → 历史数据冷启动」导入。
                </span>
              </div>
            )}
          </div>

          {compareMode && (
            <div className="compare-dock">
              <div className="row-flex">
                <span className="tag indigo">对比模式</span>
                <span className="sub">
                  已选 <strong className="num">{picked.length}</strong> / 4 个模型（勾选 2–4 个展开雷达对比）
                </span>
              </div>
              <div className="row-flex">
                <button type="button" className="btn btn-sm btn-quiet" onClick={toggleCompareMode}>
                  退出对比
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={picked.length < 2}
                  onClick={() => setRadarOpen(true)}
                >
                  查看雷达对比 ›
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== MODAL: MODEL DETAIL (Level 1 1-line <-> Level 2 Drill-down) ==================== */}
      {inspectModel && inspectRes && inspectTarget && (
        <Modal
          title={
            detailRating
              ? `${inspectModel.name} · ${dimNameMap.get(detailRating.dimId) ?? detailRating.dimId}`
              : `${inspectModel.name} · ${
                  inspectTarget.dimId === 'all'
                    ? '综合维度'
                    : dimNameMap.get(inspectTarget.dimId) ?? inspectTarget.dimId
                }`
          }
          wide
          hideFooter={!detailRating}
          footer={
            detailRating ? (
              <div className="meta-footer" style={{ paddingTop: 0, borderTop: 0 }}>
                <span>
                  采集模型：
                  <strong style={{ color: 'var(--ink-2)' }}>
                    {detailRating.extractorModel || (detailRating.origin === 'manual' ? '手动录入' : '历史导入')}
                  </strong>{' '}
                  · 思考档位 {detailRating.effort} · 归属
                  {detailRating.recentEligible ? '近 5 条' : '更早历史'}
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-quiet"
                  style={{ color: 'var(--danger)' }}
                  onClick={async () => {
                    if (await onRevokeRating(detailRating.eventId)) {
                      setDetailRatingId(null);
                    }
                  }}
                >
                  撤销此条评价
                </button>
              </div>
            ) : undefined
          }
          onClose={() => {
            setDetailRatingId(null);
            setInspectTarget(null);
          }}
        >
          {!detailRating ? (
            <div>
              <div className="hero-score-card">
                <div className="hero-score-left">
                  <div className="muted">综合得分</div>
                  <div className="hero-score-num num">
                    {inspectRes.total !== null ? inspectRes.total.toFixed(1) : '—'}
                  </div>
                  <div className="muted num" style={{ marginTop: 4 }}>
                    {inspectRes.totalSamples} 条评价
                    {(inspectModel.usageStats?.count ?? 0) > 0
                      ? ` · ${inspectModel.usageStats!.count} 场`
                      : ''}
                  </div>
                </div>
                <div>
                  {(
                    [
                      ['权威基准', inspectRes.buckets.authority.score, inspectRes.normalized.authority, 'var(--indigo)'],
                      ['近 5 条', inspectRes.buckets.recent.score, inspectRes.normalized.recent, 'var(--accent)'],
                      ['历史实测', inspectRes.buckets.history.score, inspectRes.normalized.history, 'var(--violet)'],
                    ] as const
                  ).map(([label, score, weight, color]) => (
                    <div className="weight-row" key={label}>
                      <span className="row-flex" style={{ gap: 5 }}>
                        <span className="dot" style={{ background: color }} />
                        <span>{label}</span>
                      </span>
                      <div className="bar">
                        <i style={{ width: `${score ?? 0}%`, background: color }} />
                      </div>
                      <span className="num muted" style={{ textAlign: 'right' }}>
                        {score !== null ? (
                          <>
                            <strong style={{ color: 'var(--ink)' }}>{score.toFixed(1)}</strong> ·{' '}
                            {Math.round(weight * 100)}%
                          </>
                        ) : (
                          '暂无 · 0%'
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {inspectModel.efficiency && (
                <div className="eff-strip">
                  <div className="between" style={{ marginBottom: 8 }}>
                    <span className="eyebrow" style={{ margin: 0 }}>Token 效率与性价比实测</span>
                    {efficiencyTierMeta(inspectModel.efficiency.tier) && (
                      <span className={`tag ${efficiencyTierMeta(inspectModel.efficiency.tier)!.cls}`}>
                        {efficiencyTierMeta(inspectModel.efficiency.tier)!.label}
                      </span>
                    )}
                  </div>
                  <div className="eff-grid">
                    <div>
                      <div className="muted">场均消耗</div>
                      <div className="num eff-val">
                        {inspectModel.efficiency.avgTokensPerSession
                          ? `${formatCompactTokens(inspectModel.efficiency.avgTokensPerSession)} / 场`
                          : '暂无'}
                      </div>
                    </div>
                    <div>
                      <div className="muted">轮均消耗</div>
                      <div className="num eff-val">
                        {inspectModel.efficiency.avgTokensPerTurn
                          ? `${formatCompactTokens(inspectModel.efficiency.avgTokensPerTurn)} / 轮`
                          : '暂无'}
                      </div>
                    </div>
                    <div>
                      <div className="muted">一次达成率</div>
                      <div className="num eff-val">
                        {inspectModel.efficiency.passRate !== null
                          ? `${Math.round(inspectModel.efficiency.passRate * 100)}%`
                          : '暂无'}
                      </div>
                    </div>
                    <div>
                      <div className="muted">权威单任务参考成本</div>
                      <div className="num eff-val">
                        {inspectModel.efficiency.aaCostLabel || '暂无'}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div className="eyebrow">历史评价（点击任意一行查看完整总结与脱敏原文）</div>
              <div className="group-box">
                {filteredRatings.length ? (
                  filteredRatings.map((r) => {
                    const disp = ratingDisplayScore(r);
                    const scoreCls = disp >= 80 ? '' : disp >= 70 ? 'mid' : 'low';
                    const badge = ratingVerdictMeta(r);
                    return (
                      <button
                        type="button"
                        className="r-line"
                        key={r.id}
                        onClick={() => setDetailRatingId(r.id)}
                      >
                        <span className={`r-score num ${scoreCls}`}>{Math.round(disp)}</span>
                        <strong
                          style={{
                            fontSize: 12.5,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={dimNameMap.get(r.dimId) ?? r.dimId}
                        >
                          {dimNameMap.get(r.dimId) ?? r.dimId}
                        </strong>
                        <span className={`tag ${badge.cls}`}>{badge.label}</span>
                        <span className="r-brief">{ratingBriefText(r)}</span>
                        <span className="muted num" style={{ textAlign: 'right' }}>
                          {r.observedAt.slice(5, 10)}
                        </span>
                        <span className="muted" style={{ textAlign: 'right' }}>
                          详情 ›
                        </span>
                      </button>
                    );
                  })
                ) : (
                  <div className="group-row">
                    <span className="muted">该维度暂无历史评价明细。</span>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div>
              <div className="between" style={{ marginBottom: 14 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-quiet"
                  style={{ padding: '4px 8px' }}
                  onClick={() => setDetailRatingId(null)}
                >
                  ← 返回列表
                </button>
                <span className="muted num">{detailRating.observedAt.slice(0, 10)}</span>
              </div>

              <div className="row-flex" style={{ gap: 9, marginBottom: 14, flexWrap: 'wrap' }}>
                <span
                  className={`r-score num ${
                    ratingDisplayScore(detailRating) >= 80
                      ? ''
                      : ratingDisplayScore(detailRating) >= 70
                      ? 'mid'
                      : 'low'
                  }`}
                  style={{ fontSize: 24 }}
                >
                  {Math.round(ratingDisplayScore(detailRating))}
                </span>
                <strong style={{ fontSize: 15 }}>
                  {dimNameMap.get(detailRating.dimId) ?? detailRating.dimId}
                </strong>
                <span className={`tag ${ratingVerdictMeta(detailRating).cls}`}>
                  {ratingVerdictMeta(detailRating).label}
                </span>
                {detailRating.sourceTag && (
                  <span className={`tag ${detailRating.sourceTag === '委派交付' ? 'indigo' : ''}`}>
                    {detailRating.sourceTag}
                  </span>
                )}
              </div>

              <div className="detail-section">
                <div className="eyebrow">采集模型总结</div>
                <div className="summary-prose selectable">
                  {detailRating.narrative || detailRating.reason || '暂无详细总结'}
                </div>
                {detailRating.relatedPref && (
                  <div className="row-flex" style={{ marginTop: 8, gap: 6 }}>
                    <span className="tag ok">同片段提炼偏好</span>
                    <span style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>
                      “{detailRating.relatedPref}”
                    </span>
                  </div>
                )}
              </div>

              <div className="detail-section" style={{ marginBottom: 0 }}>
                <div className="eyebrow">脱敏原始记录</div>
                {detailRating.turns && detailRating.turns.length > 0 ? (
                  <div className="transcript-box selectable">
                    {detailRating.turns.map((t, i) => (
                      <div className={`turn ${t.kind}`} key={i}>
                        <div className="turn-role">{t.role}</div>
                        <div className="turn-body">{t.body}</div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="summary-prose muted">
                    该条评价为人工录入或早期导入记录，未附带原始对话片段。
                  </div>
                )}
              </div>
            </div>
          )}
        </Modal>
      )}

      {/* ==================== MODAL: RADAR COMPARE ==================== */}
      {radarOpen && (
        <Modal
          title="多模型能力雷达对比"
          wide
          infoOnly
          onClose={() => setRadarOpen(false)}
        >
          <div className="radar-compare-grid">
            <div className="focus-card" style={{ padding: 14, textAlign: 'center' }}>
              <div className="row-flex" style={{ justifyContent: 'center', marginBottom: 8 }}>
                {picked.map((m, i) => (
                  <span key={m.id} className="tag" style={{ color: RADAR_COLORS[i % 4] }}>
                    <span className="dot" style={{ background: RADAR_COLORS[i % 4] }} />
                    {m.name}
                  </span>
                ))}
              </div>
              {picked.length >= 2 && snapshot.dimensions.length >= 3 ? (
                <svg viewBox="0 0 360 300" style={{ width: '100%', maxWidth: 268, display: 'block', margin: '0 auto' }}>
                  {[25, 50, 75, 100].map((v) => {
                    const pts = snapshot.dimensions
                      .map((_, i) => {
                        const a = (Math.PI * 2 * i) / snapshot.dimensions.length - Math.PI / 2;
                        return `${180 + Math.cos(a) * (v / 100) * 90},${150 + Math.sin(a) * (v / 100) * 90}`;
                      })
                      .join(' ');
                    return <polygon key={v} points={pts} fill="none" stroke="var(--line-strong)" />;
                  })}
                  {snapshot.dimensions.map((d, i) => {
                    const a = (Math.PI * 2 * i) / snapshot.dimensions.length - Math.PI / 2;
                    return (
                      <g key={d.id}>
                        <line
                          x1={180}
                          y1={150}
                          x2={180 + Math.cos(a) * 90}
                          y2={150 + Math.sin(a) * 90}
                          stroke="var(--line)"
                        />
                        <text
                          x={180 + Math.cos(a) * 118}
                          y={150 + Math.sin(a) * 116}
                          fill="var(--ink-2)"
                          fontSize={11}
                          textAnchor="middle"
                          dominantBaseline="middle"
                        >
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
                        return `${180 + Math.cos(a) * (val / 100) * 90},${150 + Math.sin(a) * (val / 100) * 90}`;
                      })
                      .join(' ');
                    return (
                      <polygon
                        key={m.id}
                        points={pts}
                        fill={RADAR_COLORS[mi % 4]}
                        fillOpacity={0.15}
                        stroke={RADAR_COLORS[mi % 4]}
                        strokeWidth={2}
                      />
                    );
                  })}
                </svg>
              ) : (
                <p className="sub">请至少勾选 2 个模型进行雷达对比。</p>
              )}
            </div>
            <div className="group-box">
              {snapshot.dimensions.map((d) => (
                <div className="group-row" key={d.id} style={{ display: 'block', padding: '9px 13px' }}>
                  <div className="between" style={{ marginBottom: 6, alignItems: 'flex-start', flexWrap: 'wrap', gap: 6 }}>
                    <strong style={{ fontSize: 12 }}>{d.name}</strong>
                    <div className="row-flex" style={{ gap: 8 }}>
                      {picked.map((m, i) => {
                        const sc = getModelDimScore(m, d.id).total;
                        return (
                          <span
                            key={m.id}
                            className="num row-flex"
                            style={{ gap: 4, fontSize: 11.5, fontWeight: 650, color: RADAR_COLORS[i % 4] }}
                            title={m.name}
                          >
                            <span className="dot" style={{ background: RADAR_COLORS[i % 4] }} />
                            {sc !== null ? sc.toFixed(1) : '—'}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {picked.map((m, i) => (
                      <div className="bar" key={m.id}>
                        <i
                          style={{
                            width: `${getModelDimScore(m, d.id).total ?? 0}%`,
                            background: RADAR_COLORS[i % 4],
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </Modal>
      )}

      {rulesOpen && (
        <Modal
          title="评分与思考档位加权规则"
          onClose={() => setRulesOpen(false)}
          onConfirm={async () => {
            if (wAuth <= 0 || wRec <= 0 || wHist <= 0 || wAuth + wRec + wHist !== 100) return;
            const ok = await onSaveRules(
              { authority: wAuth, recent: wRec, history: wHist },
              { High: 100, Medium: eMed, Low: eLow, unknown: eUnk },
            );
            if (ok) setRulesOpen(false);
          }}
        >
          <div className="eyebrow">三桶默认权重（每项须大于 0%，总和须为 100%）</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
            <div className="field">
              <label>多源权威 (%)</label>
              <input className="input num" type="number" min={1} max={98} value={wAuth} onChange={(e) => setWAuth(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>近 5 条评价 (%)</label>
              <input className="input num" type="number" min={1} max={98} value={wRec} onChange={(e) => setWRec(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>更早历史 (%)</label>
              <input className="input num" type="number" min={1} max={98} value={wHist} onChange={(e) => setWHist(Number(e.target.value))} />
            </div>
          </div>
          {(wAuth <= 0 || wRec <= 0 || wHist <= 0 || wAuth + wRec + wHist !== 100) && (
            <div className="notice-strip" style={{ marginBottom: 12 }}>
              三项权重均须大于 0% 且总和为 100%（当前合计 {wAuth + wRec + wHist}%）。
            </div>
          )}

          <div className="eyebrow" style={{ marginTop: 8 }}>思考强度折算权重（High 固定 100%）</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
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
            if (await onAddDimension(newDimName.trim())) {
              setNewDimName('');
              setDimOpen(false);
            }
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
            const ok = await onAddRating({
              modelId: rateModel.trim(),
              host: rateHost.trim() || 'Antigravity',
              dimId: rateDim,
              effort: rateEffort,
              score: rateScore,
              reason: rateReason.trim() || '手动评分',
            });
            if (ok) setRatingOpen(false);
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            <div className="field">
              <label>模型标识</label>
              <input className="input" value={rateModel} onChange={(e) => setRateModel(e.target.value)} placeholder="gemini-4-neon" />
            </div>
            <div className="field">
              <label>所属平台</label>
              <input className="input" value={rateHost} onChange={(e) => setRateHost(e.target.value)} placeholder="Antigravity" />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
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
