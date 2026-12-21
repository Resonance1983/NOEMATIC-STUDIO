import type { AppEnv, AppearanceMode, NavKey, WorkspaceSnapshot } from './types';

interface TauriCore {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

interface TauriEventApi {
  listen: <T = unknown>(
    event: string,
    handler: (event: { payload: T }) => void,
  ) => Promise<() => void>;
}

declare global {
  interface Window {
    __TAURI__?: {
      core?: TauriCore;
      event?: TauriEventApi;
    };
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && typeof window.__TAURI__?.core?.invoke === 'function';
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const invoker = window.__TAURI__?.core?.invoke;
  if (!invoker) {
    throw new Error('TAURI_UNAVAILABLE');
  }
  return invoker<T>(cmd, args);
}

export async function getAppEnv(): Promise<AppEnv> {
  if (!isTauriRuntime()) {
    return { check: false, platform: 'browser', version: '0.4.6', homeDir: '离线预览模式' };
  }
  return tauriInvoke<AppEnv>('app_env');
}

export async function studioRpc<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  if (!isTauriRuntime()) {
    throw new Error('TAURI_UNAVAILABLE');
  }
  return tauriInvoke<T>('studio_rpc', { method, params });
}

export type WindowActionName =
  | 'open_main'
  | `open_main:${NavKey}`
  | 'hide_main_show_tray'
  | 'toggle_tray'
  | 'hide_tray'
  | 'quit';

export async function windowAction(action: WindowActionName): Promise<void> {
  if (!isTauriRuntime()) return;
  await tauriInvoke<void>('window_action', { action });
}

export async function listenWindowEvent<T>(
  event: string,
  handler: (payload: T) => void,
): Promise<() => void> {
  const listen = window.__TAURI__?.event?.listen;
  if (!listen) return () => {};
  return listen<T>(event, (ev) => handler(ev.payload));
}

export async function openProjectDocs(projectRoot: string): Promise<string> {
  if (!isTauriRuntime()) return projectRoot;
  return tauriInvoke<string>('open_project_docs', { projectRoot });
}

export async function copyToClipboard(text: string): Promise<void> {
  if (isTauriRuntime()) {
    await tauriInvoke<void>('copy_to_clipboard', { text });
    return;
  }
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
  }
}

export async function setWindowTheme(theme: AppearanceMode): Promise<'obsidian' | 'frost' | null> {
  if (!isTauriRuntime()) return null;
  try {
    const resolved = await tauriInvoke<string>('set_window_theme', { theme });
    return resolved === 'frost' || resolved === 'obsidian' ? resolved : null;
  } catch {
    return null;
  }
}

export async function reportCheck(ok: boolean, note: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await tauriInvoke<void>('report_check', { ok, note });
}

export function createEmptySnapshot(): WorkspaceSnapshot {
  return {
    projects: [],
    dimensions: [
      { id: 'ui', name: '界面与审美', sources: ['webdev_arena'], builtin: true, archived: false },
      { id: 'code', name: '代码编写', sources: ['swebench', 'livecode', 'aider'], builtin: true, archived: false },
      { id: 'fix', name: '调试排错', sources: ['swebench', 'aider'], builtin: true, archived: false },
      { id: 'arch', name: '方案与推理', sources: ['gpqa', 'arena_overall'], builtin: true, archived: false },
      { id: 'agent', name: '长任务执行', sources: ['termbench', 'aa_index'], builtin: true, archived: false },
      { id: 'cn', name: '理解与沟通', sources: ['arena_overall'], builtin: true, archived: false },
      { id: 'speed', name: '性价比', sources: ['aa_index'], builtin: true, archived: false },
    ],
    authSources: [
      { id: 'webdev_arena', name: 'WebDev Arena', focus: '网页开发与视觉实现', status: 'unknown', updatedAt: '' },
      { id: 'swebench', name: 'SWE-bench Verified', focus: '真实软件缺陷修复', status: 'unknown', updatedAt: '' },
      { id: 'livecode', name: 'LiveCodeBench', focus: '编程解题与代码生成', status: 'unknown', updatedAt: '' },
      { id: 'aider', name: 'Aider Polyglot', focus: '多语言代码编辑', status: 'unknown', updatedAt: '' },
      { id: 'gpqa', name: 'GPQA Diamond', focus: '高难度科学推理', status: 'unknown', updatedAt: '' },
      { id: 'termbench', name: 'Terminal-Bench / τ-bench', focus: '终端操作与代理执行', status: 'unknown', updatedAt: '' },
      { id: 'arena_overall', name: 'Chatbot Arena', focus: '综合对话与人类偏好', status: 'unknown', updatedAt: '' },
      { id: 'aa_index', name: 'Artificial Analysis', focus: '综合智能与成本效率', status: 'unknown', updatedAt: '' },
    ],
    models: [],
    preferences: { pending: [], history: [] },
    quotas: [],
    usage: [],
    importBatches: [],
    arbiter: {
      queued: 0,
      delivering: 0,
      failed: 0,
      revoked: 0,
      expired: 0,
      totalBytes: 0,
      maxItems: 500,
      maxBytes: 4 * 1024 * 1024,
      keyVersion: 1,
      dpapiProtected: true,
      policyRev: 1,
      endpointRev: 1,
    },
    guards: {
      config: {
        safety: {
          enabled: true,
          blockHighRiskGit: true,
          requirePlanOnBigChange: true,
          greenMaxFiles: 3,
          onProtected: 'ask',
          globalReadonly: 'work/s0-baseline',
        },
        efficiency: {
          enabled: true,
          contextPreset: 'B',
          softK: 150,
          hardK: 220,
          imageGuard: true,
          imageThresholdK: 0,
          imageAutoCleanup: true,
        },
        quality: {
          enabled: true,
          noSelfAudit: true,
          requireTestEvidence: true,
        },
      },
      capabilities: [],
    },
    settings: {
      appearance: 'obsidian',
      paused: false,
      onboardingDismissed: false,
      weights: { authority: 40, recent: 20, history: 40 },
      effortWeights: { High: 100, Medium: 70, Low: 45, unknown: 60 },
      apis: {
        primary: {
          name: '常规采集 API',
          provider: '未配置',
          endpoint: '',
          model: '',
          enabled: false,
          status: 'down',
          hasKey: false,
          maskedKey: null,
          lastTestedAt: null,
          lastTestOk: null,
          lastTestMessage: null,
          lastLatencyMs: null,
        },
        privateBackup: {
          name: '私密专用 API（兼备用）',
          provider: '未配置',
          endpoint: '',
          model: '',
          enabled: false,
          status: 'down',
          hasKey: false,
          maskedKey: null,
          lastTestedAt: null,
          lastTestOk: null,
          lastTestMessage: null,
          lastLatencyMs: null,
        },
      },
      apiBudget: { currency: 'USD', limit: 40 },
    },
    diagnostics: {
      protocolVersion: 1,
      schemaVersion: 1,
      dbPath: '等待连接本机服务',
      pid: 0,
      nodeVersion: '',
    },
  };
}
