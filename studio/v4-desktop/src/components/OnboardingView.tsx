import { useState } from 'react';
import { isTauriRuntime, studioRpc } from '../lib/rpc';
import type {
  ConnectPreviewResult,
  HostDetection,
  WorkspaceSnapshot,
} from '../lib/types';
import { ApiConfigForm } from './ApiConfigForm';
import { Modal } from './Modal';

interface OnboardingViewProps {
  snapshot: WorkspaceSnapshot;
  hostDetections: HostDetection[];
  hostDetectLoading: boolean;
  hostDetectError: string;
  onRefreshHosts: () => Promise<void>;
  onToggleApi: (channel: 'primary' | 'privateBackup', enabled: boolean) => Promise<boolean>;
  onReload: () => Promise<void>;
  onExit: (dismissAutoOpen: boolean) => Promise<void>;
  onToast: (msg: string) => void;
}

export function OnboardingView({
  snapshot,
  hostDetections,
  hostDetectLoading,
  hostDetectError,
  onRefreshHosts,
  onToggleApi,
  onReload,
  onExit,
  onToast,
}: OnboardingViewProps) {
  const [busy, setBusy] = useState(false);

  // Card 1: Connect modal state
  const [connectTarget, setConnectTarget] = useState<HostDetection | null>(null);
  const [connectCfg, setConnectCfg] = useState('');
  const [connectSkill, setConnectSkill] = useState('');
  const [connectUninstall, setConnectUninstall] = useState(false);
  const [connectPreview, setConnectPreview] = useState<ConnectPreviewResult | null>(null);

  const { primary, privateBackup } = snapshot.settings.apis;
  const primaryActive = primary.enabled && !!primary.endpoint.trim();
  const backupActive = privateBackup.enabled && !!privateBackup.endpoint.trim();

  const card1Done = hostDetections.some((h) => h.connected) || snapshot.quotas.some((q) => q.connected);
  const card2Done = primaryActive || backupActive;
  const doneCount = [card1Done, card2Done].filter(Boolean).length;

  const runBusy = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      onToast(`操作未完成：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const openHostConnect = async (det: HostDetection, uninstall = false) => {
    setConnectTarget(det);
    setConnectCfg(det.configPath);
    setConnectSkill(det.skillPath);
    setConnectUninstall(uninstall);
    setConnectPreview(null);
    if (!isTauriRuntime() || !det.configPath || !det.skillPath) return;
    await runBusy(async () => {
      const res = await studioRpc<ConnectPreviewResult>('connect.preview', {
        host: det.host,
        uninstall,
        targetPaths: { configPath: det.configPath, skillPath: det.skillPath },
      });
      setConnectPreview(res);
    });
  };

  const handleConnectPreview = () =>
    runBusy(async () => {
      if (!connectTarget || !connectCfg.trim() || !connectSkill.trim()) {
        onToast('请确认配置文件路径与技能文件路径');
        return;
      }
      const res = await studioRpc<ConnectPreviewResult>('connect.preview', {
        host: connectTarget.host,
        uninstall: connectUninstall,
        targetPaths: { configPath: connectCfg.trim(), skillPath: connectSkill.trim() },
      });
      setConnectPreview(res);
    });

  const handleConnectApply = () =>
    runBusy(async () => {
      if (!connectPreview?.previewId) return;
      const res = await studioRpc<{ state: string; code?: string }>('connect.apply', {
        previewId: connectPreview.previewId,
        confirm: true,
      });
      await onRefreshHosts();
      await onReload();
      if (res.state === 'installed' || res.state === 'unlinked') {
        setConnectTarget(null);
        setConnectPreview(null);
        onToast(
          res.state === 'installed'
            ? '已授权写入托管配置，新开宿主会话即可生效'
            : '已安全卸载托管配置',
        );
      } else {
        onToast(`未应用：${res.code ?? res.state}`);
      }
    });

  return (
    <div className="onboard-wrap">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <div className="row-flex" style={{ gap: 10 }}>
            <h2 className="page-title">快速开始</h2>
            <span className={`tag ${doneCount === 2 ? 'ok' : ''}`}>已完成 {doneCount} / 2</span>
          </div>
          <p className="sub" style={{ marginTop: 4 }}>
            接入工具并启用 AI 摘要助手后即可开始使用；历史数据冷启动已收拢在「连接与设置」中随时按需导入。
          </p>
        </div>
        <div className="row-flex" style={{ gap: 8 }}>
          <button type="button" className="btn btn-sm btn-quiet" onClick={() => void onExit(true)}>
            不再自动弹出
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => void onExit(false)}>
            进入工作台 →
          </button>
        </div>
      </div>

      {/* CARD 1: 连接本机 AI 工具 */}
      <div className="qs-card stack-sm">
        <div className="between" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <div className="row-media top" style={{ gap: 11 }}>
            <span className={`qs-num ${card1Done ? 'done' : ''}`}>{card1Done ? '✓' : '1'}</span>
            <div className="row-media-body">
              <strong style={{ fontSize: 15 }}>连接本机 AI 编程工具</strong>
              <div className="muted" style={{ marginTop: 2 }}>
                自动识别本机安装状态与配置路径；只改 Studio 专属段，随时可一键卸载还原
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy || hostDetectLoading}
            onClick={() => void runBusy(onRefreshHosts)}
          >
            {hostDetectLoading ? '扫描中…' : '↻ 重新扫描'}
          </button>
        </div>

        {hostDetectError ? (
          <div className="test-feedback bad">
            <strong>✕</strong>
            <span>扫描失败（{hostDetectError}），请点击右上角「重新扫描」重试</span>
          </div>
        ) : (
          <div className="group-box">
            {hostDetections.length ? (
              hostDetections.map((h) => {
                const badgeText =
                  h.status === 'connected'
                    ? '已连接'
                    : h.status === 'conflict'
                    ? '配置冲突'
                    : h.status === 'detected'
                    ? '已检测到 · 未连接'
                    : '本机未安装';
                const badgeCls =
                  h.status === 'connected'
                    ? 'ok'
                    : h.status === 'conflict'
                    ? 'bad'
                    : h.status === 'detected'
                    ? 'warn'
                    : '';
                return (
                  <div
                    className="group-row"
                    key={h.host}
                    style={{ opacity: h.status === 'not_installed' ? 0.65 : 1 }}
                  >
                    <div className="row-media">
                      <span
                        className={`dot ${
                          h.status === 'connected' ? '' : h.status === 'detected' ? 'warn' : 'muted'
                        }`}
                      />
                      <div className="row-media-body">
                        <div className="row-flex" style={{ gap: 8 }}>
                          <strong style={{ fontSize: 13 }}>{h.label}</strong>
                          <span className={`tag ${badgeCls}`}>{badgeText}</span>
                        </div>
                        <div className="muted mono" style={{ fontSize: 11.5, marginTop: 2, wordBreak: 'break-all' }}>
                          {h.installed ? `${h.configPath} · ${h.entry}` : `未检测到安装目录 · ${h.entry}`}
                        </div>
                      </div>
                    </div>
                    {h.status === 'connected' ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-quiet"
                        onClick={() => void openHostConnect(h, true)}
                      >
                        检查 / 卸载
                      </button>
                    ) : h.installed ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => void openHostConnect(h, false)}
                      >
                        预览并连接
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm btn-quiet"
                        onClick={() => void openHostConnect(h, false)}
                      >
                        手动指定
                      </button>
                    )}
                  </div>
                );
              })
            ) : (
              <div className="group-row">
                <span className="muted">
                  {hostDetectLoading ? '正在扫描本机开发工具…' : '暂无扫描结果，请点击右上角「重新扫描」'}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* CARD 2: 配置 AI 摘要助手 */}
      <div className="qs-card elev stack-sm">
        <div className="between" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <div className="row-media top" style={{ gap: 11 }}>
            <span className={`qs-num ${card2Done ? 'done' : ''}`}>{card2Done ? '✓' : '2'}</span>
            <div className="row-media-body">
              <div className="row-flex" style={{ gap: 8 }}>
                <strong style={{ fontSize: 15 }}>配置 AI 摘要助手（可选）</strong>
                {primaryActive && <span className="tag ok">已启用</span>}
              </div>
              <div className="muted" style={{ marginTop: 2 }}>
                用于提炼个人偏好与模型评价，密钥本地加密保存；填好默认生效，右侧开关可随时暂停
              </div>
            </div>
          </div>
          <div className="row-flex" style={{ gap: 8, flexShrink: 0, flexWrap: 'nowrap' }}>
            <span className="muted">{primaryActive ? '已启用' : '未启用'}</span>
            <button
              type="button"
              className={`switch ${primaryActive ? 'on' : ''}`}
              disabled={!primary.endpoint.trim()}
              onClick={() => void onToggleApi('primary', !primaryActive)}
              aria-label="启停采集通道"
            />
          </div>
        </div>

        <ApiConfigForm
          channel="primary"
          initial={primary}
          compact
          onSaved={onReload}
          onToast={onToast}
        />

        <details className="fold-box" style={{ marginTop: 4 }}>
          <summary>
            <span>私密专用 / 备用通道（敏感项目永不回退常规通道）</span>
            <span className="tag">{backupActive ? '已启用' : '未配置'}</span>
          </summary>
          <div style={{ marginTop: 12 }}>
            <ApiConfigForm
              channel="privateBackup"
              initial={privateBackup}
              compact
              onSaved={onReload}
              onToast={onToast}
            />
          </div>
        </details>
      </div>

      {connectTarget && (
        <Modal
          title={`${connectTarget.label} · 托管配置预览`}
          onClose={() => setConnectTarget(null)}
          footer={
            <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void handleConnectPreview()}>
                重新预览
              </button>
              <div className="row-flex" style={{ gap: 8 }}>
                <button type="button" className="btn btn-sm btn-quiet" onClick={() => setConnectTarget(null)}>
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={busy || connectPreview?.state !== 'previewed' || !connectPreview.previewId}
                  onClick={() => void handleConnectApply()}
                >
                  {connectUninstall ? '确认卸载' : '确认连接'}
                </button>
              </div>
            </div>
          }
        >
          <div className="stack-sm">
            <div className="seg" style={{ width: 'fit-content' }}>
              <button
                type="button"
                className={`seg-btn ${!connectUninstall ? 'active' : ''}`}
                onClick={() => {
                  setConnectUninstall(false);
                  setConnectPreview(null);
                }}
              >
                连接托管段
              </button>
              <button
                type="button"
                className={`seg-btn ${connectUninstall ? 'active' : ''}`}
                onClick={() => {
                  setConnectUninstall(true);
                  setConnectPreview(null);
                }}
              >
                安全卸载
              </button>
            </div>
            <div className="field">
              <label>配置文件路径</label>
              <input
                className="input mono"
                value={connectCfg}
                onChange={(e) => {
                  setConnectCfg(e.target.value);
                  setConnectPreview(null);
                }}
              />
            </div>
            <div className="field">
              <label>技能文件路径</label>
              <input
                className="input mono"
                value={connectSkill}
                onChange={(e) => {
                  setConnectSkill(e.target.value);
                  setConnectPreview(null);
                }}
              />
            </div>
            {connectPreview && (
              <div className="group-box">
                <div className="group-row">
                  <strong style={{ fontSize: 12.5 }}>预览状态</strong>
                  <span className={`tag ${connectPreview.state === 'previewed' ? 'ok' : 'bad'}`}>
                    {connectPreview.state === 'previewed'
                      ? '无冲突，可安全应用'
                      : `存在冲突（${connectPreview.code ?? connectPreview.state}）`}
                  </span>
                </div>
                {(connectPreview.diff ?? []).map((item, idx) => (
                  <div className="group-row" key={idx} style={{ alignItems: 'flex-start' }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="mono" style={{ fontSize: 11.5, overflowWrap: 'anywhere', wordBreak: 'break-all' }}>
                        {item.path}
                      </div>
                      <div className="muted">
                        {item.action}
                        {item.section ? ` · ${item.section}` : ''}
                      </div>
                    </div>
                    <span className="tag">{item.changed === false ? '已一致' : '待变更'}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
