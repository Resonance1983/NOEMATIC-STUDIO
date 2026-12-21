import { useState } from 'react';
import type { HistoryPreference, PendingPreference, WorkspaceSnapshot } from '../lib/types';
import { Modal } from './Modal';

interface PreferencesViewProps {
  snapshot: WorkspaceSnapshot;
  onDecidePending: (id: string, status: 'active' | 'ignored', text?: string) => Promise<void>;
  onVerify: (id: string) => Promise<void>;
  onRevise: (id: string, text: string, reason?: string) => Promise<void>;
  onToggleStatus: (pref: HistoryPreference) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
}

const CATEGORIES = ['全部', '视觉审美', '交互体验', '协作风格', '表达习惯'];

export function PreferencesView({
  snapshot,
  onDecidePending,
  onVerify,
  onRevise,
  onToggleStatus,
  onRemove,
}: PreferencesViewProps) {
  const [filter, setFilter] = useState('全部');
  const [editingPending, setEditingPending] = useState<PendingPreference | null>(null);
  const [editingHistory, setEditingHistory] = useState<HistoryPreference | null>(null);
  const [draftText, setDraftText] = useState('');
  const [draftReason, setDraftReason] = useState('');

  const projectNames = new Map(snapshot.projects.map((p) => [p.id, p.name]));
  const projectLabel = (id: string | null) => (id ? projectNames.get(id) ?? `${id.slice(0, 8)}…` : null);

  const historyList = snapshot.preferences.history.filter(
    (p) => p.status !== 'ignored' && (filter === '全部' || p.category === filter),
  );

  return (
    <div className="stack">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <h2 className="page-title">个人偏好</h2>
          <p className="sub" style={{ marginTop: 3 }}>
            对话中零打扰，候选偏好静默汇总于此供你确认与定期纠偏
          </p>
        </div>
      </div>

      {snapshot.preferences.pending.length > 0 && (
        <div>
          <div className="eyebrow" style={{ color: 'var(--amber)' }}>
            待确认收录（{snapshot.preferences.pending.length}）
          </div>
          <div className="group-box" style={{ borderColor: 'rgba(245, 158, 11, 0.30)' }}>
            {snapshot.preferences.pending.map((it) => (
              <div className="group-row" key={it.id} style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 260 }}>
                  <div className="row-flex" style={{ gap: 6, marginBottom: 4 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 600 }}>“{it.text}”</span>
                    {it.privacyClass === 'project_only' && <span className="tag warn">仅限原项目</span>}
                  </div>
                  <div className="muted">
                    {it.category}
                    {it.sourceProject ? ` · 来自 ${projectLabel(it.sourceProject)}` : ''}
                    {it.rationale ? ` · ${it.rationale}` : ''}
                  </div>
                </div>
                <div className="row-flex">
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
            {CATEGORIES.map((c) => (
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
                <div className="group-row" key={it.id} style={{ opacity: active ? 1 : 0.48, flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: 260 }}>
                    <div className="row-flex" style={{ gap: 6, marginBottom: 3 }}>
                      <span style={{ fontSize: 13 }}>{it.text}</span>
                      {it.privacyClass === 'project_only' && <span className="tag warn">仅限原项目</span>}
                      {it.revisions.length > 0 && <span className="tag">已修订 {it.revisions.length} 次</span>}
                    </div>
                    <div className="muted">
                      {it.category}
                      {it.sourceProject ? ` · ${projectLabel(it.sourceProject)}` : ''} · 收录于 {it.createdAt.slice(0, 10)} ·{' '}
                      {it.verifiedAt ? `上次核验 ${it.verifiedAt.slice(0, 10)}` : '待核验'}
                    </div>
                  </div>
                  <div className="row-flex" style={{ gap: 4 }}>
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

      {editingPending && (
        <Modal
          title="改写后收录"
          onClose={() => setEditingPending(null)}
          onConfirm={async () => {
            if (!draftText.trim()) return;
            await onDecidePending(editingPending.id, 'active', draftText.trim());
            setEditingPending(null);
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
            await onRevise(editingHistory.id, draftText.trim(), draftReason.trim() || undefined);
            setEditingHistory(null);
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
