import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ModelsView } from './components/ModelsView';
import { OnboardingView } from './components/OnboardingView';
import { PreferencesView } from './components/PreferencesView';
import { ProjectsView } from './components/ProjectsView';
import { SettingsView } from './components/SettingsView';
import { TrayPopover } from './components/TrayPopover';
import { UsageView } from './components/UsageView';
import {
  copyToClipboard,
  createEmptySnapshot,
  getAppEnv,
  isTauriRuntime,
  listenWindowEvent,
  openProjectDocs,
  reportCheck,
  setWindowTheme,
  studioRpc,
  windowAction,
} from './lib/rpc';
import type {
  AppearanceMode,
  GuardConfig,
  HistoryPreference,
  HostDetection,
  NavKey,
  PrivacyMode,
  ProjectView,
  QuotaView,
  WorkspaceSettings,
  WorkspaceSnapshot,
} from './lib/types';

function resolveTheme(mode: AppearanceMode): 'frost' | 'obsidian' {
  if (mode === 'system') {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'obsidian'
      : 'frost';
  }
  return mode;
}

export function App() {
  const viewMode = useMemo<'tray' | 'main'>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('view') === 'tray' ? 'tray' : 'main';
  }, []);

  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot>(() => createEmptySnapshot());
  const [hostDetections, setHostDetections] = useState<HostDetection[]>([]);
  const [hostDetectLoading, setHostDetectLoading] = useState(false);
  const [hostDetectError, setHostDetectError] = useState('');
  const [nav, setNav] = useState<NavKey>('projects');
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [refreshing, setRefreshing] = useState(false);
  const [lastRefresh, setLastRefresh] = useState(() => new Date().toTimeString().slice(0, 5));
  const [toastMsg, setToastMsg] = useState<string>('');
  const [errorBanner, setErrorBanner] = useState<string>('');
  const autoRoutedRef = useRef(false);
  const appearanceRef = useRef<AppearanceMode>(snapshot.settings.appearance);
  const hasConnectedQuotaRef = useRef(false);
  const quotaRefreshInFlightRef = useRef(false);
  const snapshotSeqRef = useRef(0);
  const appearanceSeqRef = useRef(0);

  appearanceRef.current = snapshot.settings.appearance;
  hasConnectedQuotaRef.current = snapshot.quotas.some((q) => q.connected);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = window.setTimeout(() => setToastMsg(''), 2800);
    return () => window.clearTimeout(t);
  }, [toastMsg]);

  const applyTheme = useCallback((appearance: AppearanceMode) => {
    if (appearance !== 'system') {
      document.documentElement.dataset.resolvedTheme = appearance;
      void setWindowTheme(appearance);
      return;
    }
    if (isTauriRuntime()) {
      void setWindowTheme('system').then((resolved) => {
        if (resolved && appearanceRef.current === 'system') {
          document.documentElement.dataset.resolvedTheme = resolved;
        }
      });
      return;
    }
    document.documentElement.dataset.resolvedTheme = resolveTheme('system');
  }, []);

  useEffect(() => {
    applyTheme(snapshot.settings.appearance);
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (appearanceRef.current === 'system') applyTheme('system');
    };
    mq?.addEventListener('change', onChange);
    let unlistenSysTheme: (() => void) | null = null;
    let unlistenThemeSync: (() => void) | null = null;
    let disposed = false;
    if (isTauriRuntime()) {
      void listenWindowEvent<string>('studio:system-theme-changed', (resolved) => {
        if (appearanceRef.current === 'system' && (resolved === 'obsidian' || resolved === 'frost')) {
          document.documentElement.dataset.resolvedTheme = resolved;
          void setWindowTheme('system');
        }
      })
        .then((fn) => {
          if (disposed) fn();
          else unlistenSysTheme = fn;
        })
        .catch(() => {});
      void listenWindowEvent<{ appearance?: AppearanceMode; resolved?: 'obsidian' | 'frost' }>(
        'studio:theme-changed',
        (payload) => {
          if (payload?.resolved === 'obsidian' || payload?.resolved === 'frost') {
            document.documentElement.dataset.resolvedTheme = payload.resolved;
          }
          if (
            payload?.appearance === 'frost' ||
            payload?.appearance === 'obsidian' ||
            payload?.appearance === 'system'
          ) {
            appearanceRef.current = payload.appearance;
            setSnapshot((prev) =>
              prev.settings.appearance === payload.appearance
                ? prev
                : { ...prev, settings: { ...prev.settings, appearance: payload.appearance! } },
            );
          }
        },
      )
        .then((fn) => {
          if (disposed) fn();
          else unlistenThemeSync = fn;
        })
        .catch(() => {});
    }
    return () => {
      disposed = true;
      mq?.removeEventListener('change', onChange);
      unlistenSysTheme?.();
      unlistenThemeSync?.();
    };
  }, [snapshot.settings.appearance, applyTheme]);

  const refreshHosts = useCallback(async () => {
    if (!isTauriRuntime()) return [];
    setHostDetectLoading(true);
    setHostDetectError('');
    try {
      const res = await studioRpc<{ hosts: HostDetection[] }>('connect.detect', {});
      const list = Array.isArray(res?.hosts) ? res.hosts : [];
      setHostDetections(list);
      return list;
    } catch (err) {
      const code = err instanceof Error ? err.message : String(err);
      setHostDetectError(code);
      return [];
    } finally {
      setHostDetectLoading(false);
    }
  }, []);

  const loadSnapshot = useCallback(
    async (isInitial = false) => {
      if (!isTauriRuntime()) {
        setLastRefresh(new Date().toTimeString().slice(0, 5));
        return;
      }
      const seq = ++snapshotSeqRef.current;
      setRefreshing(true);
      try {
        const env = await getAppEnv();
        const data = await studioRpc<WorkspaceSnapshot>('workspace.snapshot', {});
        if (seq !== snapshotSeqRef.current) return;
        setSnapshot(data);
        setErrorBanner('');
        setActiveProjectId((prev) =>
          data.projects.some((p) => p.id === prev) ? prev : data.projects[0]?.id ?? '',
        );
        setLastRefresh(new Date().toTimeString().slice(0, 5));
        if (isInitial && env.check) {
          await reportCheck(
            true,
            `view=${viewMode} projects=${data.projects.length} dims=${data.dimensions.length} protocol=${data.diagnostics.protocolVersion}`,
          );
          return;
        }
        if (isInitial && !env.check) {
          const detected = await refreshHosts();
          if (viewMode === 'main' && !autoRoutedRef.current) {
            autoRoutedRef.current = true;
            const hasHost =
              detected.some((h) => h.connected) || data.quotas.some((q) => q.connected);
            const hasApi =
              (data.settings.apis.primary.enabled && !!data.settings.apis.primary.endpoint.trim()) ||
              (data.settings.apis.privateBackup.enabled &&
                !!data.settings.apis.privateBackup.endpoint.trim());
            const hasAnyConfig =
              hasHost ||
              hasApi ||
              data.projects.length > 0 ||
              (data.importBatches ?? []).length > 0;
            if (!data.settings.onboardingDismissed && !hasAnyConfig) {
              setNav('onboarding');
            }
          }
          if (data.quotas.some((q) => q.connected)) {
            void studioRpc<QuotaView[]>('quotas.refresh', {})
              .then((freshQuotas) => {
                if (Array.isArray(freshQuotas)) {
                  setSnapshot((prev) => ({ ...prev, quotas: freshQuotas }));
                  setLastRefresh(new Date().toTimeString().slice(0, 5));
                }
              })
              .catch(() => {});
          }
        }
      } catch (err) {
        const code = err instanceof Error ? err.message : String(err);
        setErrorBanner(`本机服务暂不可用（${code}）`);
        setHostDetectError(code);
        if (isInitial && isTauriRuntime()) {
          const env = await getAppEnv().catch(() => ({ check: false }));
          if (env.check) {
            await reportCheck(false, `load_failed:${code}`);
          }
        }
      } finally {
        setRefreshing(false);
      }
    },
    [refreshHosts, viewMode],
  );

  useEffect(() => {
    void loadSnapshot(true);
    const onFocus = () => void loadSnapshot(false);
    window.addEventListener('focus', onFocus);
    let unlistenNav: (() => void) | null = null;
    let unlistenWake: (() => void) | null = null;
    let disposed = false;
    if (viewMode === 'main' && isTauriRuntime()) {
      void listenWindowEvent<string>('studio:navigate', (target) => {
        if (
          target === 'projects' ||
          target === 'models' ||
          target === 'preferences' ||
          target === 'usage' ||
          target === 'settings' ||
          target === 'onboarding'
        ) {
          setNav(target);
          void loadSnapshot(false);
        }
      })
        .then((fn) => {
          if (disposed) fn();
          else unlistenNav = fn;
        })
        .catch(() => {});
      void listenWindowEvent<string>('studio:wakeup', () => {
        void loadSnapshot(false);
      })
        .then((fn) => {
          if (disposed) fn();
          else unlistenWake = fn;
        })
        .catch(() => {});
    }
    const quotaTimer =
      viewMode === 'main' && isTauriRuntime()
        ? window.setInterval(() => {
            if (document.hidden || !hasConnectedQuotaRef.current || quotaRefreshInFlightRef.current) {
              return;
            }
            quotaRefreshInFlightRef.current = true;
            void studioRpc<QuotaView[]>('quotas.refresh', {})
              .then((freshQuotas) => {
                if (Array.isArray(freshQuotas)) {
                  setSnapshot((prev) => ({ ...prev, quotas: freshQuotas }));
                  setLastRefresh(new Date().toTimeString().slice(0, 5));
                }
              })
              .catch(() => {})
              .finally(() => {
                quotaRefreshInFlightRef.current = false;
              });
          }, 60_000)
        : null;
    return () => {
      disposed = true;
      if (quotaTimer !== null) window.clearInterval(quotaTimer);
      window.removeEventListener('focus', onFocus);
      unlistenNav?.();
      unlistenWake?.();
    };
  }, [loadSnapshot, viewMode]);

  const runMutation = useCallback(
    async (fn: () => Promise<void>, okMessage: string): Promise<boolean> => {
      try {
        await fn();
        await loadSnapshot(false);
        if (okMessage) showToast(okMessage);
        return true;
      } catch (err) {
        const code = err instanceof Error ? err.message : String(err);
        showToast(`操作未完成：${code}`);
        return false;
      }
    },
    [loadSnapshot, showToast],
  );

  const handleTogglePause = useCallback(async () => {
    const nextPaused = !snapshot.settings.paused;
    await runMutation(
      async () => {
        if (isTauriRuntime()) {
          await studioRpc('settings.set', { paused: nextPaused });
        } else {
          setSnapshot((s) => ({ ...s, settings: { ...s.settings, paused: nextPaused } }));
        }
      },
      nextPaused ? '已暂停全局采集' : '已恢复全局采集',
    );
  }, [runMutation, snapshot.settings.paused]);

  const handleCopyResume = useCallback(
    async (project?: ProjectView | null) => {
      const p = project ?? snapshot.projects.find((x) => x.id === activeProjectId) ?? snapshot.projects[0];
      if (!p) return;
      const cmd = `/noematic-studio 接续 ${p.name}`;
      await copyToClipboard(cmd);
      showToast(`已复制：${cmd}`);
    },
    [activeProjectId, showToast, snapshot.projects],
  );

  const handleToggleApi = useCallback(
    async (channel: 'primary' | 'privateBackup', enabled: boolean) => {
      return runMutation(async () => {
        await studioRpc('apis.toggle', { channel, enabled });
      }, enabled ? '已启用该采集通道' : '已暂停该采集通道');
    },
    [runMutation],
  );

  const hasAnyConfig = useMemo(() => {
    const hasHost =
      hostDetections.some((h) => h.connected) || snapshot.quotas.some((q) => q.connected);
    const hasApi =
      (snapshot.settings.apis.primary.enabled && !!snapshot.settings.apis.primary.endpoint.trim()) ||
      (snapshot.settings.apis.privateBackup.enabled &&
        !!snapshot.settings.apis.privateBackup.endpoint.trim());
    return (
      hasHost ||
      hasApi ||
      snapshot.projects.length > 0 ||
      (snapshot.importBatches ?? []).length > 0
    );
  }, [hostDetections, snapshot]);

  const openOnboarding = useCallback(() => {
    setNav('onboarding');
    void refreshHosts();
  }, [refreshHosts]);

  if (viewMode === 'tray') {
    return (
      <>
        <TrayPopover
          snapshot={snapshot}
          activeProjectId={activeProjectId}
          refreshing={refreshing}
          lastRefresh={lastRefresh}
          onSelectProject={(id) => setActiveProjectId(id)}
          onRefresh={() => {
            if (quotaRefreshInFlightRef.current) return;
            quotaRefreshInFlightRef.current = true;
            setRefreshing(true);
            void studioRpc('quotas.refresh', {})
              .catch(() => {})
              .finally(() => {
                quotaRefreshInFlightRef.current = false;
                void loadSnapshot(false);
              });
          }}
          onOpenMain={(targetNav) => {
            if (targetNav) setNav(targetNav);
            void windowAction(targetNav ? `open_main:${targetNav}` : 'open_main');
          }}
          onCopyResume={() => void handleCopyResume()}
          onTogglePause={() => void handleTogglePause()}
        />
        {toastMsg && <div className="toast tray-toast">{toastMsg}</div>}
      </>
    );
  }

  const navItems: Array<{ id: Exclude<NavKey, 'onboarding'>; label: string; badge?: number; icon: string }> = [
    {
      id: 'projects',
      label: '项目与工作流',
      icon: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    },
    {
      id: 'models',
      label: '模型经验',
      icon: 'M12 2l3 6.5 7 .8-5 4.7 1.2 7L12 17.8 5.8 21 7 14 2 9.3l7-.8L12 2z',
    },
    {
      id: 'preferences',
      label: '个人偏好',
      badge: snapshot.preferences.pending.length || undefined,
      icon: 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21.3l7.8-7.8 1-1.1a5.5 5.5 0 0 0 0-7.8z',
    },
    {
      id: 'usage',
      label: '额度与用量',
      icon: 'M3 3v18h18M7 14l4-4 4 3 5-7',
    },
    {
      id: 'settings',
      label: '连接与设置',
      icon: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
    },
  ];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="row-flex" style={{ padding: '4px 10px 10px' }}>
          <div className="mark">N</div>
          <strong style={{ fontSize: 13 }}>NOEMATIC</strong>
        </div>

        <div style={{ padding: '0 8px 14px' }}>
          <span className={`health-pill ${errorBanner ? 'bad' : ''}`}>
            <span className={`dot ${errorBanner ? 'bad' : ''}`} />
            {errorBanner ? '本地服务异常' : '本地服务正常'}
          </span>
        </div>

        <nav>
          {navItems.map((n) => (
            <button
              type="button"
              key={n.id}
              className={`nav-item ${nav === n.id ? 'active' : ''}`}
              onClick={() => {
                setNav(n.id);
                if (n.id === 'settings') void refreshHosts();
              }}
            >
              <svg viewBox="0 0 24 24">
                <path d={n.icon} />
              </svg>
              <span>{n.label}</span>
              {n.badge ? <span className="nav-dot">{n.badge}</span> : null}
            </button>
          ))}
        </nav>

        <div style={{ marginTop: 'auto', paddingTop: 12, borderTop: '1px solid var(--line)' }}>
          {!hasAnyConfig && (
            <button type="button" className="progress-pill" onClick={openOnboarding}>
              <span>✦ 快速开始</span>
              <span className="num" style={{ color: 'var(--accent)' }}>
                未配置
              </span>
            </button>
          )}
          <button
            type="button"
            className="nav-item"
            onClick={() => void windowAction('hide_main_show_tray')}
          >
            <span className="muted">← 收回托盘</span>
          </button>
        </div>
      </aside>

      <div className="main-col">
        <div className="main-body">
          {errorBanner && (
            <div className="test-feedback bad" style={{ marginBottom: 16 }}>
              <strong>✕</strong>
              <span>{errorBanner}</span>
              <button
                type="button"
                className="btn btn-sm btn-quiet"
                style={{ marginLeft: 'auto' }}
                onClick={() => void loadSnapshot(false)}
              >
                重试连接
              </button>
            </div>
          )}

          {nav === 'onboarding' && (
            <OnboardingView
              snapshot={snapshot}
              hostDetections={hostDetections}
              hostDetectLoading={hostDetectLoading}
              hostDetectError={hostDetectError}
              onRefreshHosts={async () => {
                await refreshHosts();
              }}
              onToggleApi={handleToggleApi}
              onReload={() => loadSnapshot(false)}
              onExit={async (dismissAutoOpen) => {
                if (dismissAutoOpen && isTauriRuntime()) {
                  await studioRpc('settings.set', { onboardingDismissed: true }).catch(() => {});
                  await loadSnapshot(false);
                }
                setNav('projects');
              }}
              onToast={showToast}
            />
          )}

          {nav === 'projects' && (
            <ProjectsView
              snapshot={snapshot}
              activeProjectId={activeProjectId}
              onSelectProject={setActiveProjectId}
              onBindProject={async (projectRoot, name) =>
                runMutation(async () => {
                  await studioRpc('project.bind', { projectRoot, name, confirm: true });
                }, '已绑定项目（默认标准模式）')
              }
              onOpenDocs={async (projectRoot) => {
                try {
                  const opened = await openProjectDocs(projectRoot);
                  showToast(`已打开目录：${opened}`);
                } catch (err) {
                  showToast(`打开目录失败：${err instanceof Error ? err.message : String(err)}`);
                }
              }}
              onCopyResume={(p) => handleCopyResume(p)}
              onSetPrivacy={async (project, patch: { privacyMode?: PrivacyMode; collectPerf?: boolean; collectPref?: boolean }) =>
                runMutation(async () => {
                  await studioRpc('project.privacy.set', {
                    projectId: project.id,
                    ...patch,
                  });
                }, '已更新项目采集隐私策略')
              }
              onSetTeam={async (project, patch) =>
                runMutation(async () => {
                  await studioRpc('project.team.set', {
                    projectId: project.id,
                    ...patch,
                  });
                }, '已更新协作分工策略')
              }
              onSaveHandoff={async (project, payload) =>
                runMutation(async () => {
                  await studioRpc('handoff.save', {
                    projectRoot: project.rootPath,
                    parentVersion: project.handoffs[0]?.version ?? 0,
                    fromHost: 'desktop',
                    ...payload,
                  });
                }, '已保存新版本项目交接')
              }
            />
          )}

          {nav === 'models' && (
            <ModelsView
              snapshot={snapshot}
              onSaveRules={async (weights, effortWeights) =>
                runMutation(async () => {
                  await studioRpc('settings.set', { weights, effortWeights });
                }, '已更新评分与思考档位规则')
              }
              onAddDimension={async (name) =>
                runMutation(async () => {
                  await studioRpc('dimensions.add', { name });
                }, '已新增能力维度')
              }
              onAddRating={async ({ modelId, host, dimId, effort, score, reason }) =>
                runMutation(async () => {
                  await studioRpc('ratings.record', {
                    eventId: `manual-${Date.now()}`,
                    modelId,
                    host,
                    projectId: null,
                    origin: 'manual',
                    effort,
                    items: [{ dimId, score, splitWeight: 1, confidence: 1, reason }],
                  });
                }, '已录入评价并重算综合分')
              }
              onRevokeRating={async (eventId) =>
                runMutation(async () => {
                  await studioRpc('ratings.revoke', { eventId });
                }, '已撤销该评价事件并重算')
              }
              onToggleAuthSource={async (id, status) =>
                runMutation(async () => {
                  await studioRpc('auth_sources.toggle', { id, status });
                }, status === 'online' ? '权威源已标为生效' : '已模拟权威源失效（自动容错重算）')
              }
              onSyncAuthSources={async () =>
                runMutation(async () => {
                  await studioRpc('auth_sources.sync', {});
                }, '已同步 8 个权威基准源并重算模型分')
              }
            />
          )}

          {nav === 'preferences' && (
            <PreferencesView
              snapshot={snapshot}
              onDecidePending={async (id, status, text) =>
                runMutation(async () => {
                  await studioRpc('preferences.decide', { id, status, text });
                }, status === 'active' ? '已收录个人偏好' : '已忽略该候选偏好')
              }
              onVerify={async (id) =>
                runMutation(async () => {
                  await studioRpc('preferences.verify', { id });
                }, '已核验依然符合')
              }
              onRevise={async (id, text, reason) =>
                runMutation(async () => {
                  await studioRpc('preferences.revise', { id, text, reason });
                }, '已改写并记录修订历史')
              }
              onToggleStatus={async (pref: HistoryPreference) =>
                runMutation(async () => {
                  await studioRpc('preferences.decide', {
                    id: pref.id,
                    status: pref.status === 'active' ? 'paused' : 'active',
                  });
                }, pref.status === 'active' ? '已暂停该偏好' : '已重新启用该偏好')
              }
              onRemove={async (id) =>
                runMutation(async () => {
                  await studioRpc('preferences.remove', { id });
                }, '已移出偏好库')
              }
            />
          )}

          {nav === 'usage' && (
            <UsageView
              snapshot={snapshot}
              onSaveBudget={async (limit) =>
                runMutation(async () => {
                  await studioRpc('settings.set', {
                    apiBudget: { ...snapshot.settings.apiBudget, limit },
                  });
                }, '已更新月度参考预算')
              }
              onReload={() => loadSnapshot(false)}
              onToast={showToast}
            />
          )}

          {nav === 'settings' && (
            <SettingsView
              snapshot={snapshot}
              hostDetections={hostDetections}
              activeProjectId={activeProjectId}
              onRefreshHosts={async () => {
                await refreshHosts();
              }}
              onOpenOnboarding={openOnboarding}
              onSetAppearance={async (appearance) => {
                const reqSeq = ++appearanceSeqRef.current;
                const prevAppearance = appearanceRef.current;
                appearanceRef.current = appearance;
                setSnapshot((s) => ({ ...s, settings: { ...s.settings, appearance } }));
                applyTheme(appearance);
                const label =
                  appearance === 'frost'
                    ? '已切至白天 Frost'
                    : appearance === 'obsidian'
                    ? '已切至黑夜 Obsidian'
                    : '已切至跟随系统';
                if (!isTauriRuntime()) {
                  showToast(label);
                  return;
                }
                try {
                  const updated = await studioRpc<WorkspaceSettings>('settings.set', { appearance });
                  if (reqSeq !== appearanceSeqRef.current) return;
                  if (updated && updated.appearance) {
                    setSnapshot((s) => ({ ...s, settings: updated }));
                  }
                  showToast(label);
                } catch (err) {
                  if (reqSeq !== appearanceSeqRef.current) return;
                  appearanceRef.current = prevAppearance;
                  setSnapshot((s) => ({ ...s, settings: { ...s.settings, appearance: prevAppearance } }));
                  applyTheme(prevAppearance);
                  showToast(`切换主题失败：${err instanceof Error ? err.message : String(err)}`);
                }
              }}
              onTogglePause={handleTogglePause}
              onSaveGuards={async (guards: GuardConfig) =>
                runMutation(async () => {
                  await studioRpc('guards.set', { guards });
                }, '已保存工程守卫设置')
              }
              onToggleApi={handleToggleApi}
              onResetStudioData={async () =>
                runMutation(async () => {
                  await studioRpc('studio.reset_data', { confirm: true });
                }, '已清空所有 Studio 采集数据（已保留工具连接与密钥）')
              }
              onReload={() => loadSnapshot(false)}
              onToast={showToast}
            />
          )}
        </div>
      </div>

      {toastMsg && <div className="toast">{toastMsg}</div>}
    </div>
  );
}
