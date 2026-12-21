import { useState } from 'react';
import { studioRpc } from '../lib/rpc';
import type { WorkspaceSnapshot } from '../lib/types';
import { Modal } from './Modal';

interface UsageViewProps {
  snapshot: WorkspaceSnapshot;
  onSaveBudget: (limit: number) => Promise<boolean>;
  onReload: () => Promise<void>;
  onToast: (msg: string) => void;
}

const HOST_LABELS: Record<string, string> = {
  antigravity: 'Antigravity',
  codex: 'Codex',
  claude: 'Claude Code',
};

function formatFetchedTime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return null;
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} 更新`;
}

export function UsageView({
  snapshot,
  onSaveBudget,
  onReload,
  onToast,
}: UsageViewProps) {
  const [usageTab, setUsageTab] = useState<'all' | 'history' | 'task'>('all');
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [budgetVal, setBudgetVal] = useState(snapshot.settings.apiBudget.limit);
  const [busy, setBusy] = useState(false);

  const connected = snapshot.quotas.filter((q) => q.connected);
  const rows = snapshot.usage.filter((u) => usageTab === 'all' || u.source === usageTab);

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

  const handleRefreshQuotas = () =>
    runAction(async () => {
      await studioRpc('quotas.refresh', {});
      await onReload();
      onToast('已刷新已接入平台额度');
    });

  return (
    <div className="stack">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <h2 className="page-title">额度与用量</h2>
          <p className="sub" style={{ marginTop: 3 }}>
            主显 5h 短期窗口余量，次要展示周额度与重置时间；每分钟静默自动刷新，订阅额度不折算现金
          </p>
        </div>
        <div className="row-flex">
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() => void handleRefreshQuotas()}
          >
            ↻ 刷新额度
          </button>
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
        </div>
      </div>

      {connected.length ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
          {connected.map((h) => {
            const has5h = typeof h.left5h === 'number';
            const hasWeek = typeof h.leftWeek === 'number';
            const warn5h = has5h && (h.left5h as number) < 30;
            const modeLabel =
              h.billingKind === 'subscription' ? '订阅额度' : h.billingKind === 'payg' ? '按量计费' : '计费未知';

            const updatedLabel = formatFetchedTime(h.fetchedAt);

            return (
              <div
                className="focus-card"
                key={h.host}
                style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column' }}
              >
                <div className="between" style={{ marginBottom: 10, gap: 8 }}>
                  <div className="row-media" style={{ gap: 6 }}>
                    <span className={`dot ${!has5h && h.billingKind !== 'payg' ? 'muted' : warn5h ? 'warn' : ''}`} />
                    <strong style={{ whiteSpace: 'nowrap' }}>{h.host}</strong>
                    {h.groupLabel && (
                      <span
                        className="muted"
                        style={{ fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                      >
                        {h.groupLabel}
                      </span>
                    )}
                  </div>
                  <div className="row-flex" style={{ gap: 6, flexShrink: 0 }}>
                    <span className="muted" style={{ whiteSpace: 'nowrap' }}>{updatedLabel || modeLabel}</span>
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
                    {h.billingKind === 'payg'
                      ? h.reset5h || '按量计费'
                      : has5h
                      ? `5h 窗口 · ${h.reset5h || '实时窗口'}`
                      : '等待读取额度'}
                  </div>
                </div>
                <div className="bar">
                  <i
                    className={warn5h ? 'warn' : ''}
                    style={{ width: `${has5h ? Math.max(0, Math.min(100, h.left5h as number)) : 0}%` }}
                  />
                </div>

                <div style={{ marginTop: 'auto', paddingTop: 12 }}>
                  <div style={{ paddingTop: 10, borderTop: '1px solid var(--line)' }}>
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
                ['history', '历史对话'],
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
                <div style={{ minWidth: 0 }}>
                  <div className="row-flex" style={{ gap: 7, flexWrap: 'nowrap' }}>
                    <span className={`tag ${u.source === 'task' ? 'indigo' : ''}`} style={{ flexShrink: 0 }}>
                      {u.source === 'task' ? '协作任务' : '历史对话'}
                    </span>
                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: 550,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={u.label}
                    >
                      {u.label}
                    </span>
                  </div>
                  <div className="muted" style={{ marginTop: 2 }}>
                    {HOST_LABELS[u.host] ?? u.host} · {u.observedAt.slice(0, 16).replace('T', ' ')}
                  </div>
                </div>
                <strong className="num" style={{ flexShrink: 0 }}>{u.tokens.toLocaleString()} Token</strong>
              </div>
            ))
          ) : (
            <div className="group-row">
              <span className="muted">尚无用量明细记录（可在「连接与设置 → 历史数据冷启动」按需导入）。</span>
            </div>
          )}
        </div>
      </div>

      {budgetOpen && (
        <Modal
          title="月度参考预算（非账户真实余额）"
          onClose={() => setBudgetOpen(false)}
          onConfirm={async () => {
            if (budgetVal <= 0) return;
            if (await onSaveBudget(budgetVal)) {
              setBudgetOpen(false);
            }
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
    </div>
  );
}
