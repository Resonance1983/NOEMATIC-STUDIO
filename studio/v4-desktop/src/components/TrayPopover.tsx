import type { WorkspaceSnapshot } from '../lib/types';

interface TrayPopoverProps {
  snapshot: WorkspaceSnapshot;
  activeProjectId: string;
  refreshing: boolean;
  lastRefresh: string;
  onSelectProject: (id: string) => void;
  onRefresh: () => void;
  onOpenMain: (nav?: 'projects' | 'preferences') => void;
  onCopyResume: () => void;
  onTogglePause: () => void;
}

export function TrayPopover({
  snapshot,
  activeProjectId,
  refreshing,
  lastRefresh,
  onSelectProject,
  onRefresh,
  onOpenMain,
  onCopyResume,
  onTogglePause,
}: TrayPopoverProps) {
  const connectedHosts = snapshot.quotas.filter((q) => q.connected);
  const project =
    snapshot.projects.find((p) => p.id === activeProjectId) ?? snapshot.projects[0] ?? null;
  const latestHandoff = project?.handoffs[0] ?? null;

  return (
    <div className="tray-shell">
      <div className="tray-sec between" style={{ background: 'var(--side)' }}>
        <div className="row-flex">
          <div className="mark">N</div>
          <strong style={{ fontSize: 13 }}>NOEMATIC</strong>
        </div>
        <div className="row-flex">
          <button
            type="button"
            className="btn btn-sm btn-quiet"
            onClick={onRefresh}
            title="刷新状态"
          >
            <span className={refreshing ? 'spinning' : ''}>↻</span>
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => onOpenMain()}
          >
            主窗口
          </button>
        </div>
      </div>

      <div className="tray-sec stack-sm" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        {connectedHosts.length ? (
          connectedHosts.map((h) => {
            const hasVal = typeof h.left5h === 'number';
            const warn = hasVal && (h.left5h as number) < 30;
            const subtitle =
              h.billingKind === 'payg'
                ? h.reset5h || '按量计费'
                : h.billingKind === 'unknown' || !hasVal
                ? '等待读取'
                : `5h · ${h.reset5h || '实时窗口'}`;
            return (
              <div key={h.host}>
                <div className="between" style={{ marginBottom: 4, gap: 8 }}>
                  <div className="row-media" style={{ gap: 6 }}>
                    <span className={`dot ${!hasVal && h.billingKind !== 'payg' ? 'muted' : warn ? 'warn' : ''}`} />
                    <strong style={{ fontSize: 12.5, whiteSpace: 'nowrap', flexShrink: 0 }}>{h.host}</strong>
                    <span
                      className="muted"
                      style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}
                      title={subtitle}
                    >
                      {subtitle}
                    </span>
                  </div>
                  <strong
                    className="num"
                    style={{
                      fontSize: 12.5,
                      flexShrink: 0,
                      whiteSpace: 'nowrap',
                      color: !hasVal ? 'var(--ink-3)' : warn ? 'var(--amber)' : 'var(--ink)',
                    }}
                  >
                    {hasVal ? `${Math.round(h.left5h as number)}%` : h.billingKind === 'payg' ? '按量' : '未知'}
                  </strong>
                </div>
                <div className="bar">
                  <i className={warn ? 'warn' : ''} style={{ width: `${hasVal ? Math.max(0, Math.min(100, h.left5h as number)) : 0}%` }} />
                </div>
              </div>
            );
          })
        ) : (
          <div className="muted" style={{ padding: '12px 0' }}>
            尚未接入任何开发工具。点击右上角「主窗口」前往连接与设置。
          </div>
        )}
      </div>

      <div className="tray-sec">
        {project ? (
          <>
            <div className="between" style={{ marginBottom: 6 }}>
              <select
                className="select"
                style={{ width: 'auto', maxWidth: 200, padding: '3px 8px', fontSize: 12, fontWeight: 600 }}
                value={project.id}
                onChange={(e) => onSelectProject(e.target.value)}
              >
                {snapshot.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-sm btn-quiet"
                style={{ color: 'var(--accent)' }}
                onClick={onCopyResume}
              >
                复制接续口令
              </button>
            </div>
            <div
              style={{
                fontSize: 12.5,
                color: 'var(--ink-2)',
                display: '-webkit-box',
                WebkitLineClamp: 3,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
                overflowWrap: 'anywhere',
              }}
            >
              {latestHandoff
                ? `v${latestHandoff.version} · ${latestHandoff.nextStep || latestHandoff.goal}`
                : '尚无交接记录 · 显式调用 /noematic-studio 开始'}
            </div>
          </>
        ) : (
          <div className="between">
            <span className="muted">尚无已绑定项目</span>
            <button
              type="button"
              className="btn btn-sm btn-quiet"
              style={{ color: 'var(--accent)' }}
              onClick={() => onOpenMain('projects')}
            >
              去添加 ›
            </button>
          </div>
        )}
      </div>

      {snapshot.preferences.pending.length > 0 && (
        <button
          type="button"
          className="tray-sec tray-alert between"
          style={{
            width: '100%',
            background: 'var(--amber-soft)',
            color: 'var(--amber)',
            textAlign: 'left',
          }}
          onClick={() => onOpenMain('preferences')}
        >
          <span style={{ fontSize: 12, fontWeight: 600 }}>
            ✦ {snapshot.preferences.pending.length} 条跨项目偏好待确认
          </span>
          <span style={{ fontSize: 11.5 }}>审阅 ›</span>
        </button>
      )}

      <div className="tray-sec between" style={{ background: 'var(--side)', paddingTop: 10, paddingBottom: 10 }}>
        <div className="row-flex">
          <button
            type="button"
            className={`switch ${!snapshot.settings.paused ? 'on' : ''}`}
            onClick={onTogglePause}
            aria-label="切换全局自动采集"
          />
          <span className="muted">{snapshot.settings.paused ? '已暂停采集' : '自动采集中'}</span>
        </div>
        <span className="muted num">{lastRefresh}</span>
      </div>
    </div>
  );
}
