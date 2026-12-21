import { useMemo, useState } from 'react';
import type { HistoryPreference, PendingPreference, WorkspaceSnapshot } from '../lib/types';
import { Modal } from './Modal';

interface PreferencesViewProps {
  snapshot: WorkspaceSnapshot;
  onDecidePending: (id: string, status: 'active' | 'ignored', text?: string) => Promise<boolean>;
  onVerify: (id: string) => Promise<boolean>;
  onRevise: (id: string, text: string, reason?: string) => Promise<boolean>;
  onToggleStatus: (pref: HistoryPreference) => Promise<boolean>;
  onRemove: (id: string) => Promise<boolean>;
}

const BASE_CATEGORIES = ['全部', '审美风格', '交互直觉', '协作节奏', '沟通习惯'];

type DetailTargetRef = { kind: 'pending' | 'history'; id: string };

export function PreferencesView({
  snapshot,
  onDecidePending,
  onVerify,
  onRevise,
  onToggleStatus,
  onRemove,
}: PreferencesViewProps) {
  const [filter, setFilter] = useState('全部');
  const [detailRef, setDetailRef] = useState<DetailTargetRef | null>(null);
  const [editingPending, setEditingPending] = useState<PendingPreference | null>(null);
  const [editingHistory, setEditingHistory] = useState<HistoryPreference | null>(null);
  const [draftText, setDraftText] = useState('');
  const [draftReason, setDraftReason] = useState('');

  const detailTarget = useMemo(() => {
    if (!detailRef) return null;
    if (detailRef.kind === 'pending') {
      const item = snapshot.preferences.pending.find((p) => p.id === detailRef.id);
      return item ? ({ kind: 'pending' as const, item }) : null;
    }
    const item = snapshot.preferences.history.find((p) => p.id === detailRef.id);
    return item ? ({ kind: 'history' as const, item }) : null;
  }, [detailRef, snapshot.preferences.history, snapshot.preferences.pending]);

  const categories = useMemo(() => {
    const set = new Set(BASE_CATEGORIES);
    for (const p of snapshot.preferences.history) {
      if (p.status !== 'ignored' && p.category) set.add(p.category);
    }
    return Array.from(set);
  }, [snapshot.preferences.history]);

  const historyList = snapshot.preferences.history.filter(
    (p) => p.status !== 'ignored' && (filter === '全部' || p.category === filter),
  );

  return (
    <div className="stack">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <h2 className="page-title">个人偏好</h2>
          <p className="sub" style={{ marginTop: 3 }}>
            列表保持极简，点击任意条目查看完整提炼总结与脱敏原始对话
          </p>
        </div>
      </div>

      {snapshot.preferences.pending.length > 0 && (
        <div>
          <div className="eyebrow" style={{ color: 'var(--amber)' }}>
            待确认收录（{snapshot.preferences.pending.length}）
          </div>
          <div className="group-box" style={{ borderColor: 'var(--amber-border)' }}>
            {snapshot.preferences.pending.map((it) => (
              <div className="p-line" key={it.id}>
                <div className="p-main" onClick={() => setDetailRef({ kind: 'pending', id: it.id })}>
                  <div className="p-text">“{it.text}”</div>
                  <div className="row-flex" style={{ gap: 8, marginTop: 4 }}>
                    <span className="tag">{it.category}</span>
                    {it.privacyClass === 'project_only' && <span className="tag warn">仅限原项目</span>}
                    <span className="muted num">{it.createdAt.slice(5, 10)}</span>
                    <span className="muted">详情 ›</span>
                  </div>
                </div>
                <div className="row-flex" style={{ flexShrink: 0 }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => onDecidePending(it.id, 'active')}
                  >
                    收录
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setEditingPending(it);
                      setDraftText(it.text);
                    }}
                  >
                    改写
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    onClick={() => onDecidePending(it.id, 'ignored')}
                  >
                    忽略
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div>
        <div className="between" style={{ marginBottom: 8, flexWrap: 'wrap' }}>
          <span className="eyebrow" style={{ margin: 0 }}>入库历史（定期翻阅与纠偏）</span>
          <div className="row-flex" style={{ gap: 4 }}>
            {categories.map((c) => (
              <button
                type="button"
                key={c}
                className={`btn btn-sm ${filter === c ? 'btn-primary' : 'btn-quiet'}`}
                onClick={() => setFilter(c)}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        <div className="group-box">
          {historyList.length ? (
            historyList.map((it) => {
              const active = it.status === 'active';
              return (
                <div className="p-line" key={it.id} style={{ opacity: active ? 1 : 0.48 }}>
                  <div className="p-main" onClick={() => setDetailRef({ kind: 'history', id: it.id })}>
                    <div className="p-text" style={{ fontWeight: 550 }}>{it.text}</div>
                    <div className="row-flex" style={{ gap: 8, marginTop: 4 }}>
                      <span className="tag">{it.category}</span>
                      {it.privacyClass === 'project_only' && <span className="tag warn">仅限原项目</span>}
                      {it.revisions.length > 0 && <span className="tag">修订 {it.revisions.length}</span>}
                      <span className="muted num">{it.createdAt.slice(5, 10)}</span>
                      <span className="muted">详情 ›</span>
                    </div>
                  </div>
                  <div className="row-flex" style={{ gap: 4, flexShrink: 0 }}>
                    <button type="button" className="btn btn-sm btn-quiet" onClick={() => onVerify(it.id)}>
                      依然符合
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-quiet"
                      onClick={() => {
                        setEditingHistory(it);
                        setDraftText(it.text);
                        setDraftReason('');
                      }}
                    >
                      改写
                    </button>
                    <button type="button" className="btn btn-sm btn-quiet" onClick={() => onToggleStatus(it)}>
                      {active ? '暂停' : '启用'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-quiet"
                      style={{ color: 'var(--danger)' }}
                      onClick={() => onRemove(it.id)}
                    >
                      移出
                    </button>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="group-row">
              <span className="muted">当前分类暂无已收录偏好。</span>
            </div>
          )}
        </div>
      </div>

      {/* ==================== MODAL: PREFERENCE DETAIL (Level 2) ==================== */}
      {detailTarget && (
        <Modal
          title="个人偏好提炼详情"
          wide
          onClose={() => setDetailRef(null)}
          footer={
            <div className="meta-footer" style={{ paddingTop: 0, borderTop: 0 }}>
              <span>
                采集模型：
                <strong style={{ color: 'var(--ink-2)' }}>
                  {detailTarget.item.extractorModel || '历史提炼'}
                </strong>{' '}
                · {detailTarget.item.createdAt.slice(0, 10)}
              </span>
              {detailTarget.kind === 'pending' ? (
                <div className="row-flex" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    onClick={async () => {
                      if (await onDecidePending(detailTarget.item.id, 'ignored')) {
                        setDetailRef(null);
                      }
                    }}
                  >
                    忽略
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      const p = detailTarget.item;
                      setDetailRef(null);
                      setEditingPending(p);
                      setDraftText(p.text);
                    }}
                  >
                    改写
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={async () => {
                      if (await onDecidePending(detailTarget.item.id, 'active')) {
                        setDetailRef(null);
                      }
                    }}
                  >
                    确认收录
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-sm btn-quiet"
                  onClick={() => setDetailRef(null)}
                >
                  关闭
                </button>
              )}
            </div>
          }
        >
          <div className="detail-section">
            <div className="row-flex" style={{ gap: 8, marginBottom: 8 }}>
              <span className="tag">{detailTarget.item.category}</span>
              {detailTarget.item.privacyClass === 'project_only' && (
                <span className="tag warn">仅限原项目</span>
              )}
              <span className="muted num">{detailTarget.item.createdAt.slice(0, 10)}</span>
            </div>
            <div style={{ fontSize: 15, fontWeight: 650, color: 'var(--ink)', lineHeight: 1.5, overflowWrap: 'anywhere' }}>
              “{detailTarget.item.text}”
            </div>
          </div>

          <div className="detail-section">
            <div className="eyebrow">采集模型总结</div>
            <div className="summary-prose selectable">
              {detailTarget.item.narrative || detailTarget.item.rationale || '暂无详细提炼总结'}
            </div>
          </div>

          <div className="detail-section" style={{ marginBottom: 0 }}>
            <div className="eyebrow">脱敏原始对话</div>
            {detailTarget.item.turns && detailTarget.item.turns.length > 0 ? (
              <div className="transcript-box selectable">
                {detailTarget.item.turns.map((t, i) => (
                  <div className={`turn ${t.kind}`} key={i}>
                    <div className="turn-role">{t.role}</div>
                    <div className="turn-body">{t.body}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="summary-prose muted">
                该条偏好未附带原始对话片段（来自手动录入或早期批次）。
              </div>
            )}
          </div>
        </Modal>
      )}

      {editingPending && (
        <Modal
          title="改写后收录"
          onClose={() => setEditingPending(null)}
          onConfirm={async () => {
            if (!draftText.trim()) return;
            if (await onDecidePending(editingPending.id, 'active', draftText.trim())) {
              setEditingPending(null);
            }
          }}
        >
          <div className="field">
            <label>偏好描述</label>
            <textarea className="textarea" value={draftText} onChange={(e) => setDraftText(e.target.value)} />
          </div>
        </Modal>
      )}

      {editingHistory && (
        <Modal
          title="改写纠偏（自动保留修订历史）"
          onClose={() => setEditingHistory(null)}
          onConfirm={async () => {
            if (!draftText.trim()) return;
            if (await onRevise(editingHistory.id, draftText.trim(), draftReason.trim() || undefined)) {
              setEditingHistory(null);
            }
          }}
        >
          <div className="field">
            <label>更新表述</label>
            <textarea className="textarea" value={draftText} onChange={(e) => setDraftText(e.target.value)} />
          </div>
          <div className="field">
            <label>纠偏说明（可选）</label>
            <input className="input" value={draftReason} onChange={(e) => setDraftReason(e.target.value)} placeholder="例如：放宽某场景例外" />
          </div>
        </Modal>
      )}
    </div>
  );
}
