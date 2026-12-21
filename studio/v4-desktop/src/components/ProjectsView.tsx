import { useState } from 'react';
import type { PrivacyMode, ProjectView, RoleKey, WorkspaceSnapshot } from '../lib/types';
import { Modal } from './Modal';

const ROLE_TITLES: Record<RoleKey, string> = {
  manager: '主控协调',
  architect: '架构规划',
  frontend: '前端视觉',
  executor: '核心编码',
  tester: '回归测试',
  auditor: '独立验收',
};

interface ProjectsViewProps {
  snapshot: WorkspaceSnapshot;
  activeProjectId: string;
  onSelectProject: (id: string) => void;
  onBindProject: (projectRoot: string, name?: string) => Promise<boolean>;
  onOpenDocs: (projectRoot: string) => Promise<void>;
  onCopyResume: (project: ProjectView) => Promise<void>;
  onSetPrivacy: (project: ProjectView, patch: { privacyMode?: PrivacyMode; collectPerf?: boolean; collectPref?: boolean }) => Promise<boolean>;
  onSetTeam: (project: ProjectView, patch: { teamMode?: 'auto' | 'locked'; lockedRoles?: Record<string, string> }) => Promise<boolean>;
  onSaveHandoff: (project: ProjectView, payload: { goal: string; done: string; openItems: string; nextStep: string }) => Promise<boolean>;
}

export function ProjectsView({
  snapshot,
  activeProjectId,
  onSelectProject,
  onBindProject,
  onOpenDocs,
  onCopyResume,
  onSetPrivacy,
  onSetTeam,
  onSaveHandoff,
}: ProjectsViewProps) {
  const [handoffIndex, setHandoffIndex] = useState(0);
  const [showUnrecorded, setShowUnrecorded] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [newPath, setNewPath] = useState('');
  const [newName, setNewName] = useState('');
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [hGoal, setHGoal] = useState('');
  const [hDone, setHDone] = useState('');
  const [hOpen, setHOpen] = useState('');
  const [hNext, setHNext] = useState('');

  const project =
    snapshot.projects.find((p) => p.id === activeProjectId) ?? snapshot.projects[0] ?? null;
  const handoff = project ? project.handoffs[handoffIndex] ?? project.handoffs[0] ?? null : null;
  const silent = project?.privacyMode === 'silent';

  const recordedRoles = project?.roles.recordedRoles ?? [];
  const recordedSet = new Set(recordedRoles.map((r) => r.role));
  const contractRolesMap = project?.contractRoles ?? {};
  const contractOnlyRoles = (['manager', 'architect', 'frontend', 'executor', 'tester', 'auditor'] as RoleKey[]).filter(
    (k) => !recordedSet.has(k) && Boolean(contractRolesMap[k]),
  );
  const unrecordedRoles = (project?.roles.unrecordedRoles ?? []).filter((k) => !contractRolesMap[k]);

  return (
    <div className="proj-wrap">
      <div>
        <div className="between" style={{ marginBottom: 8, padding: '0 4px' }}>
          <span className="eyebrow" style={{ margin: 0 }}>项目</span>
          <button
            type="button"
            className="btn btn-sm btn-quiet"
            onClick={() => setAddOpen(true)}
          >
            + 添加
          </button>
        </div>
        {snapshot.projects.length ? (
          snapshot.projects.map((p) => (
            <button
              type="button"
              key={p.id}
              className={`proj-rail-item ${project?.id === p.id ? 'active' : ''}`}
              onClick={() => {
                onSelectProject(p.id);
                setHandoffIndex(0);
              }}
            >
              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {p.name}
              </span>
              <span
                className={`dot ${
                  p.privacyMode === 'private' ? 'violet' : p.privacyMode === 'silent' ? 'warn' : ''
                }`}
              />
            </button>
          ))
        ) : (
          <div className="muted" style={{ padding: '10px 6px' }}>
            暂无已绑定项目，点击「+ 添加」确认绑定目录。
          </div>
        )}
      </div>

      {project ? (
        <div className="stack">
          <div>
            <div className="between" style={{ marginBottom: 14, flexWrap: 'wrap', alignItems: 'flex-start' }}>
              <div style={{ flex: '1 1 280px', minWidth: 0 }}>
                <div className="row-flex" style={{ gap: 10 }}>
                  <h2 className="page-title">{project.name}</h2>
                  <span className="tag">{project.stage || '已绑定'}</span>
                  {project.gitChanged && <span className="tag warn">有未同步改动</span>}
                </div>
                <div className="muted mono selectable" style={{ marginTop: 3, overflowWrap: 'anywhere' }}>
                  {project.rootPath}
                </div>
              </div>
              <div className="row-flex" style={{ flexShrink: 0 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  title="打开项目文档与错题本目录"
                  onClick={() => onOpenDocs(project.rootPath)}
                >
                  📂 打开文档目录
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => onCopyResume(project)}
                >
                  复制接续口令
                </button>
              </div>
            </div>

            <div className="focus-card">
              <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <span className="eyebrow" style={{ margin: 0 }}>当前交接状态</span>
                <div className="row-flex" style={{ gap: 8, minWidth: 0, maxWidth: '100%' }}>
                  {project.handoffs.length > 0 && (
                    <select
                      className="select"
                      style={{ width: 'auto', maxWidth: '100%', padding: '3px 8px', fontSize: 12 }}
                      value={Math.min(handoffIndex, project.handoffs.length - 1)}
                      onChange={(e) => setHandoffIndex(Number(e.target.value))}
                    >
                      {project.handoffs.map((item, idx) => (
                        <option key={item.id} value={idx}>
                          版本 v{item.version} · {item.fromHost || 'Studio'} · {item.createdAt.slice(0, 16).replace('T', ' ')}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    onClick={() => {
                      setHGoal(handoff?.goal ?? '');
                      setHDone('');
                      setHOpen(handoff?.openItems ?? '');
                      setHNext('');
                      setHandoffOpen(true);
                    }}
                  >
                    + 记录交接
                  </button>
                </div>
              </div>
              {handoff ? (
                <>
                  <div style={{ fontSize: 14.5, fontWeight: 600, marginTop: 8 }}>
                    {handoff.goal}
                  </div>
                  <div className="focus-grid">
                    <div>
                      <div className="muted" style={{ marginBottom: 3 }}>待决事项</div>
                      <div style={{ fontSize: 12.5 }}>{handoff.openItems || '无'}</div>
                    </div>
                    <div>
                      <div className="muted" style={{ marginBottom: 3 }}>建议下一步</div>
                      <div style={{ fontSize: 12.5, color: 'var(--accent)', fontWeight: 550 }}>
                        {handoff.nextStep || '无'}
                      </div>
                    </div>
                    <div>
                      <div className="muted" style={{ marginBottom: 3 }}>当前风控通道</div>
                      <div style={{ fontSize: 12.5 }}>{project.lane || '绿道（就绪）'}</div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="muted" style={{ marginTop: 10 }}>
                  尚无交接记录。在对话中显式输入 <span className="mono">/noematic-studio</span> 即可接续或保存进度。
                </div>
              )}
            </div>
          </div>

          <div>
            <div className="between" style={{ marginBottom: 8, flexWrap: 'wrap' }}>
              <div className="row-flex" style={{ gap: 8 }}>
                <span className="eyebrow" style={{ margin: 0 }}>
                  Manager 协作分工（显式 /noematic-studio 唤起）
                </span>
                <span className="muted">
                  已记录 {recordedRoles.length} · 契约配置 {contractOnlyRoles.length} / 6 角色
                </span>
              </div>
              <div className="row-flex">
                {unrecordedRoles.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    onClick={() => setShowUnrecorded((v) => !v)}
                  >
                    {showUnrecorded ? '收起未记录角色' : `展开未记录角色 (${unrecordedRoles.length})`}
                  </button>
                )}
                <div className="seg">
                  <button
                    type="button"
                    className={`seg-btn ${project.teamMode === 'auto' ? 'active' : ''}`}
                    onClick={() => onSetTeam(project, { teamMode: 'auto' })}
                  >
                    智能推荐
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${project.teamMode === 'locked' ? 'active' : ''}`}
                    onClick={() => onSetTeam(project, { teamMode: 'locked' })}
                  >
                    人工锁定
                  </button>
                </div>
              </div>
            </div>

            <div className="group-box">
              {recordedRoles.map((r) => {
                const subText = r.heterogeneous
                  ? r.breakdown.map((b) => (b.count > 1 ? `${b.model} × ${b.count}` : b.model)).join(' + ')
                  : r.multi
                  ? `${r.breakdown[0]?.host || '已记录'} · ${r.count} 个并行子Agent`
                  : r.breakdown[0]?.host || '已记录';
                const detailTitle = r.breakdown
                  .map((b) => `${b.model}${b.labels.length ? `（${b.labels.join(' / ')}）` : ''}`)
                  .join(' / ');
                const rawLock = project.lockedRoles[r.role];
                const lockedId = typeof rawLock === 'string' ? rawLock : '';

                return (
                  <div className="group-row" key={r.role}>
                    <div style={{ minWidth: 96, flexShrink: 0 }} className="row-flex">
                      <strong style={{ fontSize: 13 }}>{ROLE_TITLES[r.role] ?? r.role}</strong>
                    </div>
                    <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }} title={detailTitle}>
                      {project.teamMode === 'locked' && snapshot.models.length > 0 ? (
                        <select
                          className="select"
                          style={{ maxWidth: 240, padding: '4px 8px', fontSize: 12.5 }}
                          value={lockedId}
                          onChange={(e) => {
                            const next = { ...project.lockedRoles };
                            if (e.target.value) next[r.role] = e.target.value;
                            else delete next[r.role];
                            void onSetTeam(project, { lockedRoles: next });
                          }}
                        >
                          <option value="">未锁定（按推荐）</option>
                          {lockedId && !snapshot.models.some((m) => m.id === lockedId) && (
                            <option value={lockedId}>{lockedId}</option>
                          )}
                          {snapshot.models.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name} · {m.host}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <>
                          <span style={{ fontWeight: 600 }}>{r.displayName}</span>{' '}
                          <span className="muted">· {subText}</span>
                        </>
                      )}
                    </div>
                    <span className="muted num" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
                      {r.multi ? `已记录 ${r.count} 个子Agent` : '已记录'}
                    </span>
                  </div>
                );
              })}

              {contractOnlyRoles.map((roleKey) => {
                const c = contractRolesMap[roleKey];
                const label = c.model
                  ? `${c.model}${c.effort ? ` (${c.effort})` : ''}`
                  : c.mode === 'host'
                  ? '主控会话模型'
                  : c.mode === 'subagent'
                  ? '独立子 Agent'
                  : c.mode || '契约已配置';
                const sub = c.cli ? `外部 CLI · ${c.cli}` : c.note ? c.note.slice(0, 36) : '来自 contract.json';
                return (
                  <div className="group-row" key={`contract-${roleKey}`}>
                    <div style={{ minWidth: 96, flexShrink: 0 }} className="row-flex">
                      <strong style={{ fontSize: 13 }}>{ROLE_TITLES[roleKey] ?? roleKey}</strong>
                    </div>
                    <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                      <span style={{ fontWeight: 600 }}>{label}</span>{' '}
                      <span className="muted">· {sub}</span>
                    </div>
                    <span className="tag ok">契约已锁定</span>
                  </div>
                );
              })}

              {showUnrecorded &&
                unrecordedRoles.map((roleKey) => {
                  const rawLock = project.lockedRoles[roleKey];
                  const lockedId = typeof rawLock === 'string' ? rawLock : '';
                  return (
                    <div className="group-row" key={roleKey} style={{ opacity: 0.68 }}>
                      <div style={{ minWidth: 96, flexShrink: 0 }} className="row-flex">
                        <strong style={{ fontSize: 13 }}>{ROLE_TITLES[roleKey] ?? roleKey}</strong>
                        <span className="tag">未记录</span>
                      </div>
                      <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                        {project.teamMode === 'locked' && snapshot.models.length > 0 ? (
                          <select
                            className="select"
                            style={{ maxWidth: 240, padding: '4px 8px', fontSize: 12.5 }}
                            value={lockedId}
                            onChange={(e) => {
                              const next = { ...project.lockedRoles };
                              if (e.target.value) next[roleKey] = e.target.value;
                              else delete next[roleKey];
                              void onSetTeam(project, { lockedRoles: next });
                            }}
                          >
                            <option value="">未锁定（按推荐）</option>
                            {lockedId && !snapshot.models.some((m) => m.id === lockedId) && (
                              <option value={lockedId}>{lockedId}</option>
                            )}
                            {snapshot.models.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name} · {m.host}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="muted">暂无执行记录</span>
                        )}
                      </div>
                      <span className="muted" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>按需分配</span>
                    </div>
                  );
                })}

              {recordedRoles.length === 0 && contractOnlyRoles.length === 0 && !showUnrecorded && (
                <div className="group-row">
                  <span className="muted">
                    当前项目尚无角色执行记录，点击右上角「展开未记录角色」可查看或预设角色锁定。
                  </span>
                </div>
              )}
            </div>
          </div>

          <div>
            <div className="eyebrow">采集隐私控制</div>
            <div className="group-box">
              <div className="group-row" style={{ flexWrap: 'wrap' }}>
                <div className="row-flex" style={{ gap: 12 }}>
                  <div className="seg">
                    {(['standard', 'private', 'silent'] as PrivacyMode[]).map((tier) => (
                      <button
                        type="button"
                        key={tier}
                        className={`seg-btn ${project.privacyMode === tier ? 'active' : ''}`}
                        onClick={() => onSetPrivacy(project, { privacyMode: tier })}
                      >
                        {tier === 'standard' ? '标准' : tier === 'private' ? '私密' : '静默'}
                      </button>
                    ))}
                  </div>
                  <span className="muted">
                    {project.privacyMode === 'standard'
                      ? '默认走常规通道，失效自动切私密备用'
                      : project.privacyMode === 'private'
                      ? '仅走私密专用通道，偏好隔离为仅限本项目，绝不回退'
                      : '已完全禁采，仅本地交接（切回后自动恢复原开关）'}
                  </span>
                </div>
                <div className="row-flex" style={{ gap: 16, opacity: silent ? 0.45 : 1 }}>
                  <div className="row-flex" style={{ gap: 7 }}>
                    <span className="sub">记录模型表现</span>
                    <button
                      type="button"
                      className={`switch ${!silent && project.collectPerf ? 'on' : ''} ${silent ? 'disabled' : ''}`}
                      onClick={() => {
                        if (!silent) onSetPrivacy(project, { collectPerf: !project.collectPerf });
                      }}
                      aria-label="切换记录模型表现"
                    />
                  </div>
                  <div className="row-flex" style={{ gap: 7 }}>
                    <span className="sub">沉淀个人偏好</span>
                    <button
                      type="button"
                      className={`switch ${!silent && project.collectPref ? 'on' : ''} ${silent ? 'disabled' : ''}`}
                      onClick={() => {
                        if (!silent) onSetPrivacy(project, { collectPref: !project.collectPref });
                      }}
                      aria-label="切换沉淀个人偏好"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="focus-card">
          <strong style={{ fontSize: 15 }}>尚未绑定任何项目</strong>
          <p className="sub" style={{ marginTop: 6 }}>
            为了保护工作区边界，Studio 绝不静默绑定未知目录。请点击左侧「+ 添加」显式确认项目路径，默认采用标准模式（模型表现记录与偏好沉淀均开启）。
          </p>
        </div>
      )}

      {handoffOpen && project && (
        <Modal
          title={`记录项目交接 · ${project.name}`}
          confirmLabel="保存交接"
          onClose={() => setHandoffOpen(false)}
          onConfirm={async () => {
            if (!hGoal.trim()) return;
            const ok = await onSaveHandoff(project, {
              goal: hGoal.trim(),
              done: hDone.trim(),
              openItems: hOpen.trim(),
              nextStep: hNext.trim(),
            });
            if (ok) setHandoffOpen(false);
          }}
        >
          <div className="field">
            <label>当前阶段目标（必填）</label>
            <input
              className="input"
              placeholder="例如：完成 v4.8 真机联调与最终收尾"
              value={hGoal}
              onChange={(e) => setHGoal(e.target.value)}
            />
          </div>
          <div className="field">
            <label>已完成进展</label>
            <input
              className="input"
              placeholder="简要记录刚完成的里程碑"
              value={hDone}
              onChange={(e) => setHDone(e.target.value)}
            />
          </div>
          <div className="field">
            <label>待决事项</label>
            <input
              className="input"
              placeholder="还有哪些待拍板或待验项"
              value={hOpen}
              onChange={(e) => setHOpen(e.target.value)}
            />
          </div>
          <div className="field">
            <label>建议下一步</label>
            <input
              className="input"
              placeholder="下次会话接续后第一步做什么"
              value={hNext}
              onChange={(e) => setHNext(e.target.value)}
            />
          </div>
        </Modal>
      )}

      {addOpen && (
        <Modal
          title="添加并绑定项目（默认标准模式，全部采集开启）"
          onClose={() => setAddOpen(false)}
          confirmLabel="确认绑定"
          onConfirm={async () => {
            const trimmed = newPath.trim();
            if (!trimmed) return;
            if (await onBindProject(trimmed, newName.trim() || undefined)) {
              setAddOpen(false);
              setNewPath('');
              setNewName('');
            }
          }}
        >
          <div className="field">
            <label htmlFor="np-path">项目本地目录路径（需已存在）</label>
            <input
              id="np-path"
              className="input mono"
              value={newPath}
              onChange={(e) => setNewPath(e.target.value)}
              placeholder="D:\GameDevelop\Project\MyProject"
            />
          </div>
          <div className="field">
            <label htmlFor="np-name">显示名称（可选，默认取目录名）</label>
            <input
              id="np-name"
              className="input"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="留空自动使用目录名"
            />
          </div>
        </Modal>
      )}
    </div>
  );
}
