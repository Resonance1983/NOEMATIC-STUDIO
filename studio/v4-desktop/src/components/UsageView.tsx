import { useState } from 'react';
import type { WorkspaceSnapshot } from '../lib/types';
import { Modal } from './Modal';

interface UsageViewProps {
  snapshot: WorkspaceSnapshot;
  onSaveBudget: (limit: number) => Promise<void>;
}

export function UsageView({ snapshot, onSaveBudget }: UsageViewProps) {
  const [usageTab, setUsageTab] = useState<'all' | 'history' | 'task'>('all');
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [coldOpen, setColdOpen] = useState(false);
  const [budgetVal, setBudgetVal] = useState(snapshot.settings.apiBudget.limit);

  const connected = snapshot.quotas.filter((q) => q.connected);
  const rows = snapshot.usage.filter((u) => usageTab === 'all' || u.source === usageTab);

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
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setColdOpen(true)}>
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
                    {u.host} · {u.observedAt.slice(0, 16).replace('T', ' ')}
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
        <Modal title="三层渐进式历史冷启动向导" infoOnly onClose={() => setColdOpen(false)}>
          <div className="group-box">
            <div className="group-row" style={{ alignItems: 'flex-start' }}>
              <div>
                <strong style={{ fontSize: 13 }}>第一层 · 本机零费用用量扫描</strong>
                <div className="muted">仅读取已授权的本机聚合统计元数据，不上传正文，可按批次一键撤回。</div>
              </div>
              <span className="tag">Phase 3 接入</span>
            </div>
            <div className="group-row" style={{ alignItems: 'flex-start' }}>
              <div>
                <strong style={{ fontSize: 13 }}>第二层 · 脱敏预览与分批提炼</strong>
                <div className="muted">本地脱敏预览后经专用采集 API 提炼历史评价（归入历史桶）与待确认偏好。</div>
              </div>
              <span className="tag">Phase 3 接入</span>
            </div>
            <div className="group-row" style={{ alignItems: 'flex-start' }}>
              <div>
                <strong style={{ fontSize: 13 }}>第三层 · 30 秒人工快速初始化</strong>
                <div className="muted">当前即可在「模型经验」中手动录入常用模型评分，立即可供 Manager 选型参考。</div>
              </div>
              <span className="tag ok">立即可用</span>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
