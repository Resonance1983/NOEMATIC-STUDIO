import { useEffect, useRef, useState } from 'react';
import { studioRpc } from '../lib/rpc';
import type {
  HostDetection,
  LocalSnippetsPreviewResult,
  UsagePreviewResult,
  WorkspaceSnapshot,
} from '../lib/types';
import { Modal } from './Modal';

interface HistoryImportModalProps {
  snapshot: WorkspaceSnapshot;
  hostDetections: HostDetection[];
  activeProjectId: string;
  onClose: () => void;
  onReload: () => Promise<void>;
  onToast: (msg: string) => void;
}

const HOST_LABELS: Record<string, string> = {
  antigravity: 'Antigravity',
  codex: 'Codex',
  claude: 'Claude Code',
};

const LAYER_LABELS: Record<number, string> = {
  1: '历史对话与任务用量',
  2: '偏好与历史评分提炼',
  3: '快速基准导入',
};

interface CombinedPreview {
  usageByHost: Array<{ host: 'antigravity' | 'codex' | 'claude'; dir: string; preview: UsagePreviewResult }>;
  totalUsageItems: number;
  totalHistoryCount: number;
  totalTaskCount: number;
  totalTokens: number;
  snippetsByHost: Array<{ host: 'antigravity' | 'codex' | 'claude'; dir: string; preview: LocalSnippetsPreviewResult }>;
  totalSnippets: number;
  totalConversationsSampled: number;
  totalRedacted: number;
  errors: string[];
}

interface ProgressState {
  pct: number;
  stage: string;
  detail: string;
  active: boolean;
}

export function HistoryImportModal({
  snapshot,
  hostDetections,
  onClose,
  onReload,
  onToast,
}: HistoryImportModalProps) {
  const [busy, setBusy] = useState(false);
  const [selectedHosts, setSelectedHosts] = useState<Record<string, boolean>>({});
  const [customDir, setCustomDir] = useState('');
  const [wantUsage, setWantUsage] = useState(true);
  const [wantPrefs, setWantPrefs] = useState(true);
  const [wantRatings, setWantRatings] = useState(true);
  const [preview, setPreview] = useState<CombinedPreview | null>(null);
  const [progress, setProgress] = useState<ProgressState | null>(null);
  const [importFeedback, setImportFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const tickerRef = useRef<number | null>(null);

  const sourceHosts = hostDetections.filter((h) => h.usageHintDir);

  useEffect(() => {
    if (sourceHosts.length > 0 && Object.keys(selectedHosts).length === 0) {
      const init: Record<string, boolean> = {};
      sourceHosts.forEach((h) => {
        init[h.host] = true;
      });
      setSelectedHosts(init);
    }
  }, [sourceHosts, selectedHosts]);

  useEffect(() => {
    return () => {
      if (tickerRef.current !== null) {
        window.clearInterval(tickerRef.current);
      }
    };
  }, []);

  const stopTicker = () => {
    if (tickerRef.current !== null) {
      window.clearInterval(tickerRef.current);
      tickerRef.current = null;
    }
  };

  const startSmoothTicker = (capPct: number) => {
    stopTicker();
    tickerRef.current = window.setInterval(() => {
      setProgress((prev) => {
        if (!prev || !prev.active || prev.pct >= capPct) return prev;
        return { ...prev, pct: Math.min(capPct, prev.pct + 2) };
      });
    }, 850);
  };

  const { primary, privateBackup } = snapshot.settings.apis;
  const apiReady =
    (primary.enabled && !!primary.endpoint.trim()) ||
    (privateBackup.enabled && !!privateBackup.endpoint.trim());
  const activeBatches = (snapshot.importBatches ?? []).filter((b) => b.status === 'active');

  const runBusy = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      stopTicker();
      setProgress(null);
      const msg = err instanceof Error ? err.message : String(err);
      setImportFeedback({ ok: false, text: `✕ 操作失败（${msg}）` });
      onToast(`操作未完成：${msg}`);
    } finally {
      stopTicker();
      setBusy(false);
    }
  };

  const resolveImportSources = (): Array<{ host: 'antigravity' | 'codex' | 'claude'; dir: string }> => {
    const list: Array<{ host: 'antigravity' | 'codex' | 'claude'; dir: string }> = [];
    for (const h of sourceHosts) {
      if (selectedHosts[h.host] && h.usageHintDir) {
        list.push({ host: h.host, dir: h.usageHintDir });
      }
    }
    if (customDir.trim()) {
      list.push({ host: 'codex', dir: customDir.trim() });
    }
    return list;
  };

  const handleScanImport = () =>
    runBusy(async () => {
      setImportFeedback(null);
      const targets = resolveImportSources();
      if (!targets.length) {
        setImportFeedback({ ok: false, text: '请至少勾选一个本机历史来源目录' });
        return;
      }
      if (!wantUsage && !wantPrefs && !wantRatings) {
        setImportFeedback({ ok: false, text: '请至少勾选一项要导入的内容' });
        return;
      }

      const stepsPerTarget = (wantUsage ? 1 : 0) + (wantPrefs || wantRatings ? 1 : 0);
      const totalSteps = Math.max(1, targets.length * stepsPerTarget);
      let completedSteps = 0;

      const usageByHost: CombinedPreview['usageByHost'] = [];
      const snippetsByHost: CombinedPreview['snippetsByHost'] = [];
      const errors: string[] = [];
      let totalUsageItems = 0;
      let totalHistoryCount = 0;
      let totalTaskCount = 0;
      let totalTokens = 0;
      let totalSnippets = 0;
      let totalConversationsSampled = 0;
      let totalRedacted = 0;

      for (const t of targets) {
        const label = HOST_LABELS[t.host] ?? t.host;
        if (wantUsage) {
          const pct = Math.max(8, Math.round((completedSteps / totalSteps) * 90));
          setProgress({
            pct,
            stage: `正在扫描 ${label} 历史对话与协作任务…`,
            detail: '按单场对话聚合 Token 用量与脱敏标题摘要',
            active: true,
          });
          try {
            const u = await studioRpc<UsagePreviewResult>('coldstart.preview_usage', {
              host: t.host,
              sourceDir: t.dir,
            });
            usageByHost.push({ host: t.host, dir: t.dir, preview: u });
            totalUsageItems += u.itemCount;
            totalHistoryCount += u.historyCount ?? u.itemCount;
            totalTaskCount += u.taskCount ?? 0;
            totalTokens += u.totalTokens;
          } catch (err) {
            errors.push(`${label} 用量扫描失败：${err instanceof Error ? err.message : String(err)}`);
          }
          completedSteps += 1;
        }
        if (wantPrefs || wantRatings) {
          const pct = Math.max(15, Math.round((completedSteps / totalSteps) * 90));
          setProgress({
            pct,
            stage: `正在跨对话采样 ${label} 真人反馈片段…`,
            detail: '仅提取本人表达并本地自动脱敏（路径/密钥擦除）',
            active: true,
          });
          try {
            const s = await studioRpc<LocalSnippetsPreviewResult>('coldstart.preview_local_snippets', {
              host: t.host,
              sourceDir: t.dir,
              limit: 36,
            });
            snippetsByHost.push({ host: t.host, dir: t.dir, preview: s });
            totalSnippets += s.snippetCount;
            totalConversationsSampled += s.conversationsSampled ?? s.filesScanned;
            totalRedacted += s.redactedCount;
          } catch (err) {
            errors.push(`${label} 片段扫描失败：${err instanceof Error ? err.message : String(err)}`);
          }
          completedSteps += 1;
        }
      }

      setProgress({
        pct: 100,
        stage: '扫描完成，请确认清单后点击导入',
        detail: `${totalUsageItems} 场记录 · ${totalSnippets} 条脱敏反馈片段`,
        active: false,
      });

      const nextPreview: CombinedPreview = {
        usageByHost,
        totalUsageItems,
        totalHistoryCount,
        totalTaskCount,
        totalTokens,
        snippetsByHost,
        totalSnippets,
        totalConversationsSampled,
        totalRedacted,
        errors,
      };
      setPreview(nextPreview);

      const perHostSummary = usageByHost
        .map((e) => {
          const hCount = e.preview.historyCount ?? e.preview.itemCount;
          const tCount = e.preview.taskCount ?? 0;
          const breakdown = tCount > 0 ? `${hCount} 对话 + ${tCount} 协作任务` : `${e.preview.itemCount} 场`;
          return `${HOST_LABELS[e.host] ?? e.host}（${breakdown}）`;
        })
        .join(' + ');

      const okMsg = `扫描完成：${perHostSummary || '0 场记录'}，共 ${(totalTokens / 1_000_000).toFixed(2)}M Token${
        wantPrefs || wantRatings
          ? ` · 跨 ${totalConversationsSampled} 个对话采样 ${totalSnippets} 条反馈片段`
          : ''
      }`;
      setImportFeedback({
        ok: errors.length === 0,
        text: errors.length ? `${okMsg}；注意：${errors.join('；')}` : `✓ ${okMsg}`,
      });
    });

  const handleConfirmImport = () =>
    runBusy(async () => {
      if (!preview) {
        setImportFeedback({ ok: false, text: '请先点击「扫描并预览清单」，确认数量后再导入' });
        return;
      }
      setImportFeedback(null);

      const usageJobs = wantUsage ? preview.usageByHost.filter((e) => e.preview.itemCount > 0) : [];
      const snippetJobs =
        wantPrefs || wantRatings ? preview.snippetsByHost.filter((e) => e.preview.items.length > 0) : [];
      const chunkSize = 18;
      const snippetChunks: Array<{
        host: 'antigravity' | 'codex' | 'claude';
        items: LocalSnippetsPreviewResult['items'];
        chunkIndex: number;
        chunkTotal: number;
      }> = [];
      for (const entry of snippetJobs) {
        const totalChunks = Math.max(1, Math.ceil(entry.preview.items.length / chunkSize));
        for (let c = 0; c < totalChunks; c += 1) {
          snippetChunks.push({
            host: entry.host,
            items: entry.preview.items.slice(c * chunkSize, (c + 1) * chunkSize),
            chunkIndex: c + 1,
            chunkTotal: totalChunks,
          });
        }
      }
      const totalWeight = usageJobs.length * 1 + snippetChunks.length * 3 + 1;
      let doneWeight = 0;

      let importedUsage = 0;
      let skippedUsage = 0;
      let queuedBatches = 0;
      let ratingsImported = 0;
      let preferencesPending = 0;
      const extractErrors: string[] = [];

      for (const entry of usageJobs) {
        const label = HOST_LABELS[entry.host] ?? entry.host;
        const pct = Math.max(10, Math.round((doneWeight / totalWeight) * 92));
        setProgress({
          pct,
          stage: `正在写入 ${label} 历史对话与协作任务用量…`,
          detail: `共 ${entry.preview.itemCount} 场聚合记录`,
          active: true,
        });
        const res = await studioRpc<{ inserted: number; skippedDuplicates: number }>(
          'coldstart.import_usage',
          { host: entry.host, sourceDir: entry.dir, confirm: true },
        );
        importedUsage += res.inserted;
        skippedUsage += res.skippedDuplicates;
        doneWeight += 1;
      }

      if (snippetChunks.length > 0) {
        for (const chunk of snippetChunks) {
          const label = HOST_LABELS[chunk.host] ?? chunk.host;
          const batchSuffix = chunk.chunkTotal > 1 ? `（第 ${chunk.chunkIndex}/${chunk.chunkTotal} 批）` : '';
          const basePct = Math.max(25, Math.round((doneWeight / totalWeight) * 90));
          const capPct = Math.min(94, Math.round(((doneWeight + 2.7) / totalWeight) * 95));
          setProgress({
            pct: basePct,
            stage: apiReady
              ? `正在调用 AI 摘要助手提炼 ${label} 偏好与历史模型评分${batchSuffix}…`
              : `正在将 ${label} 脱敏片段放入本地加密队列${batchSuffix}…`,
            detail: apiReady
              ? `分析 ${chunk.items.length} 条对话与交付脱敏片段（含完整上下文，约 10–20 秒）`
              : '配置 AI 摘要助手后可自动巡检提炼',
            active: true,
          });
          if (apiReady) startSmoothTicker(capPct);
          try {
            const res = await studioRpc<{
              queuedCount: number;
              ratingsImported: number;
              preferencesPending: number;
              lastError?: string | null;
            }>('coldstart.run_extract', {
              host: chunk.host,
              includePrefs: wantPrefs,
              includeRatings: wantRatings,
              snippets: chunk.items.map((i) => ({
                text: i.text,
                turns: i.turns,
                sourceKind: i.sourceKind,
              })),
              confirm: true,
              enqueueOnly: !apiReady,
              liveExtract: apiReady,
            });
            stopTicker();
            queuedBatches += res.queuedCount;
            ratingsImported += res.ratingsImported ?? 0;
            preferencesPending += res.preferencesPending ?? 0;
            if (res.lastError) {
              extractErrors.push(`${label}${batchSuffix}（${res.lastError}）`);
            }
          } catch (err) {
            stopTicker();
            const code = err instanceof Error ? err.message : String(err);
            extractErrors.push(`${label}${batchSuffix}（${code}）`);
          }
          doneWeight += 3;
        }
      }

      setProgress({
        pct: 97,
        stage: '正在刷新工作台数据…',
        detail: '同步更新额度、模型经验与个人偏好视图',
        active: true,
      });
      await onReload();
      setPreview(null);

      const parts: string[] = [];
      if (wantUsage) parts.push(`写入 ${importedUsage} 场用量记录（跳过重复 ${skippedUsage} 场）`);
      if (preferencesPending > 0 || ratingsImported > 0) {
        parts.push(`提炼 ${preferencesPending} 条待确认偏好、${ratingsImported} 条历史模型评分`);
      }
      if (queuedBatches > 0) {
        parts.push(
          extractErrors.length
            ? `部分提炼已入容灾队列（${extractErrors.join('、')}）`
            : `已脱敏入队 ${queuedBatches} 批任务`,
        );
      } else if (extractErrors.length > 0) {
        parts.push(`部分批次未完成（${extractErrors.join('、')}）`);
      }
      const msg = parts.length ? parts.join('；') : '所选数据均已存在，本次无新增';

      setProgress({
        pct: 100,
        stage: extractErrors.length ? '导入完成（部分提炼待重试）' : '导入完成',
        detail: msg,
        active: false,
      });
      setImportFeedback({ ok: extractErrors.length === 0, text: `${extractErrors.length ? '⚠' : '✓'} ${msg}` });
      onToast(msg);
    });

  const handleRevertBatch = (batchId: string) =>
    runBusy(async () => {
      setProgress({
        pct: 45,
        stage: '正在撤回历史导入批次…',
        detail: '原子移除该批次写入的用量、评分与候选偏好',
        active: true,
      });
      const res = await studioRpc<{
        removedUsage: number;
        revokedRatings: number;
        removedPreferences: number;
      }>('coldstart.revert', { batchId, confirm: true });
      await onReload();
      const msg = `已撤回批次：移除 ${res.removedUsage} 条用量、撤销 ${res.revokedRatings} 条评分、移除 ${res.removedPreferences} 条偏好`;
      setProgress({ pct: 100, stage: '已无损撤回', detail: msg, active: false });
      setImportFeedback({ ok: true, text: `✓ ${msg}` });
      onToast(msg);
    });

  return (
    <Modal
      title="历史数据冷启动与导入"
      wide
      closeDisabled={busy}
      onClose={onClose}
      footer={
        <div className="between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <span className="muted">
            {preview ? '清单已就绪，点击右侧按钮开始导入' : '先扫描预览各平台明细，确认后再写入'}
          </span>
          <div className="row-flex" style={{ gap: 8 }}>
            <button
              type="button"
              className={`btn btn-sm ${!preview ? 'btn-primary' : ''}`}
              disabled={busy}
              onClick={() => void handleScanImport()}
            >
              {busy && !preview ? '扫描中…' : '扫描并预览清单'}
            </button>
            <button
              type="button"
              className={`btn btn-sm ${preview ? 'btn-primary' : ''}`}
              disabled={busy || !preview}
              onClick={() => void handleConfirmImport()}
            >
              {busy && preview ? '导入提炼中…' : '确认导入选中项'}
            </button>
          </div>
        </div>
      }
    >
      <div className="stack-sm" style={{ gap: 12 }}>
        <div className="between" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="muted">
            勾选本机平台与要导入的数据类别，先预览清单再写入，全量支持一键无损撤回
          </span>
          <span className="tag">全量可撤回</span>
        </div>

        <div className="row-flex" style={{ flexWrap: 'wrap', gap: 8 }}>
          <span className="muted" style={{ fontWeight: 600, color: 'var(--ink-2)' }}>数据来源：</span>
          {sourceHosts.length > 0 ? (
            sourceHosts.map((h) => {
              const checked = !!selectedHosts[h.host];
              return (
                <label className={`source-chip ${checked ? 'on' : ''}`} key={h.host}>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={checked}
                    onChange={(e) => {
                      setSelectedHosts((prev) => ({ ...prev, [h.host]: e.target.checked }));
                      setPreview(null);
                    }}
                  />
                  <span>{h.label}（已自动识别）</span>
                </label>
              );
            })
          ) : (
            <span className="muted">尚未探测到默认历史目录，可在下方手动指定</span>
          )}
        </div>

        <div className="stack-sm" style={{ gap: 8 }}>
          <label className={`import-item ${wantUsage ? 'checked' : ''}`}>
            <input
              type="checkbox"
              disabled={busy}
              checked={wantUsage}
              onChange={(e) => {
                setWantUsage(e.target.checked);
                setPreview(null);
              }}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="between" style={{ flexWrap: 'wrap', gap: 6 }}>
                <div className="row-flex" style={{ gap: 7 }}>
                  <strong style={{ fontSize: 13 }}>历史对话与协作任务用量</strong>
                  <span className="tag ok">0 费用 · 按对话聚合</span>
                </div>
                <span className={`tag mono ${preview && wantUsage ? 'ok' : ''}`}>
                  {preview && wantUsage
                    ? `${preview.totalHistoryCount} 对话 + ${preview.totalTaskCount} 任务 · ${(preview.totalTokens / 1_000_000).toFixed(2)}M`
                    : '待扫描'}
                </span>
              </div>
              <div className="muted" style={{ marginTop: 3 }}>
                按单场对话聚合 Token 并生成脱敏摘要，自动区分「历史对话」与「协作任务」，同步识别已用模型。
              </div>
            </div>
          </label>

          <label className={`import-item ${wantPrefs ? 'checked' : ''}`}>
            <input
              type="checkbox"
              disabled={busy}
              checked={wantPrefs}
              onChange={(e) => {
                setWantPrefs(e.target.checked);
                setPreview(null);
              }}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="between" style={{ flexWrap: 'wrap', gap: 6 }}>
                <div className="row-flex" style={{ gap: 7 }}>
                  <strong style={{ fontSize: 13 }}>个人偏好提炼（审美、交互与协作习惯）</strong>
                  <span className="tag">跨对话采样</span>
                </div>
                <span className={`tag mono ${preview && wantPrefs ? 'ok' : ''}`}>
                  {preview && wantPrefs
                    ? `跨 ${preview.totalConversationsSampled} 对话 · ${preview.totalSnippets} 片段`
                    : '待扫描'}
                </span>
              </div>
              <div className="muted" style={{ marginTop: 3 }}>
                均匀采样多场对话中的真实表达并本地脱敏，提炼具体可复用的个人习惯，经你在「个人偏好」确认才生效。
              </div>
            </div>
          </label>

          <label className={`import-item ${wantRatings ? 'checked' : ''}`}>
            <input
              type="checkbox"
              disabled={busy}
              checked={wantRatings}
              onChange={(e) => {
                setWantRatings(e.target.checked);
                setPreview(null);
              }}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="between" style={{ flexWrap: 'wrap', gap: 6 }}>
                <div className="row-flex" style={{ gap: 7 }}>
                  <strong style={{ fontSize: 13 }}>历史模型表现评分</strong>
                  <span className="tag">仅入历史桶</span>
                </div>
                <span className={`tag mono ${preview && wantRatings ? 'ok' : ''}`}>
                  {preview && wantRatings ? `${preview.totalSnippets} 条带模型标记片段` : '待扫描'}
                </span>
              </div>
              <div className="muted" style={{ marginTop: 3 }}>
                结合各场对话对应模型与你的纠偏/肯定信号生成历史初评，归入「模型经验」历史桶（不挤占近期 5 条）。
              </div>
            </div>
          </label>
        </div>

        <details className="fold-box">
          <summary>
            <span>自定义补充目录（可选）</span>
            <span className="muted">展开 ▾</span>
          </summary>
          <div className="field" style={{ marginTop: 10, marginBottom: 0 }}>
            <input
              className="input mono"
              disabled={busy}
              placeholder="输入额外的本地历史统计目录绝对路径"
              value={customDir}
              onChange={(e) => {
                setCustomDir(e.target.value);
                setPreview(null);
              }}
            />
          </div>
        </details>

        {progress && (
          <div className="import-progress">
            <div className="between">
              <strong style={{ fontSize: 12.5 }}>{progress.stage}</strong>
              <span className="num muted" style={{ fontWeight: 650, color: 'var(--accent)' }}>
                {progress.pct}%
              </span>
            </div>
            <div className="progress-track">
              <div
                className={`progress-fill ${progress.active ? 'pulse' : ''}`}
                style={{ width: `${Math.max(4, Math.min(100, progress.pct))}%` }}
              />
            </div>
            <div className="muted">{progress.detail}</div>
          </div>
        )}

        {importFeedback && (
          <div className={`test-feedback ${importFeedback.ok ? 'ok' : 'bad'}`}>
            <span>{importFeedback.text}</span>
          </div>
        )}

        {activeBatches.length > 0 && (
          <div style={{ marginTop: 6 }}>
            <div className="eyebrow">当前已导入批次（撤回后自动移除）</div>
            <div className="group-box">
              {activeBatches.slice(0, 10).map((b) => (
                <div className="group-row" key={b.id}>
                  <div>
                    <div className="row-flex" style={{ gap: 8 }}>
                      <strong style={{ fontSize: 12.5 }}>{LAYER_LABELS[b.layer] ?? `导入批次 #${b.layer}`}</strong>
                      {b.host && <span className="tag">{HOST_LABELS[b.host] ?? b.host}</span>}
                      <span className="tag ok">生效中</span>
                    </div>
                    <div className="muted" style={{ marginTop: 2 }}>
                      共 {b.itemCount} 项 · {b.createdAt.slice(0, 16).replace('T', ' ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    disabled={busy}
                    onClick={() => void handleRevertBatch(b.id)}
                  >
                    一键撤回
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
