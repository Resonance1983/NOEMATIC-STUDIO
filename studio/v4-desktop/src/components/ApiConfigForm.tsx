import { useEffect, useRef, useState } from 'react';
import { studioRpc } from '../lib/rpc';
import type { ApiEndpointMeta, ApiTestResult } from '../lib/types';

export interface ProviderPreset {
  id: string;
  label: string;
  endpoint: string;
  models: string[];
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    endpoint: 'https://api.deepseek.com',
    models: ['deepseek-flash', 'deepseek-v4-pro'],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    endpoint: 'https://api.openai.com/v1',
    models: ['gpt-4.1-mini', 'gpt-4o-mini', 'gpt-5-mini'],
  },
  {
    id: 'gemini',
    label: 'Gemini',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro'],
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    endpoint: 'https://api.anthropic.com/v1',
    models: ['claude-3-5-haiku-latest', 'claude-sonnet-4-0'],
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    endpoint: 'https://openrouter.ai/api/v1',
    models: ['openai/gpt-4o-mini', 'deepseek/deepseek-chat-v3-0324', 'google/gemini-2.5-flash'],
  },
  {
    id: 'custom',
    label: '自定义模型',
    endpoint: '',
    models: [],
  },
];

function detectPresetId(meta: ApiEndpointMeta): string {
  const matched = PROVIDER_PRESETS.find(
    (p) =>
      p.id !== 'custom' &&
      (meta.provider === p.label ||
        (p.endpoint && meta.endpoint.toLowerCase().startsWith(p.endpoint.toLowerCase()))),
  );
  return matched ? matched.id : meta.endpoint ? 'custom' : 'deepseek';
}

interface ApiConfigFormProps {
  channel: 'primary' | 'privateBackup';
  initial: ApiEndpointMeta;
  compact?: boolean;
  onSaved: () => Promise<void>;
  onDone?: () => void;
  onToast: (msg: string) => void;
}

export function ApiConfigForm({
  channel,
  initial,
  compact = false,
  onSaved,
  onDone,
  onToast,
}: ApiConfigFormProps) {
  const initialPresetId = detectPresetId(initial);
  const initialPreset = PROVIDER_PRESETS.find((p) => p.id === initialPresetId) ?? PROVIDER_PRESETS[0];

  const [presetId, setPresetId] = useState(initialPresetId);
  const [provider, setProvider] = useState(
    initial.provider && initial.provider !== '未配置' ? initial.provider : initialPreset.label,
  );
  const [endpoint, setEndpoint] = useState(initial.endpoint || initialPreset.endpoint);
  const [liveModels, setLiveModels] = useState<string[]>([]);
  const [model, setModel] = useState(initial.model || initialPreset.models[0] || '');
  const [customModelMode, setCustomModelMode] = useState(
    initialPresetId === 'custom' ||
      Boolean(initial.model && !initialPreset.models.includes(initial.model)),
  );
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [clearKey, setClearKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testResult, setTestResult] = useState<ApiTestResult | null>(
    initial.lastTestOk !== null && initial.lastTestMessage
      ? {
          ok: initial.lastTestOk,
          statusCode: null,
          latencyMs: initial.lastLatencyMs ?? 0,
          message: initial.lastTestMessage,
          matchedModel: initial.model || null,
        }
      : null,
  );
  const dirtyRef = useRef(false);
  const lastSyncedTestAtRef = useRef<string | null>(initial.lastTestedAt ?? null);

  useEffect(() => {
    if (!dirtyRef.current && initial.endpoint) {
      const nextPresetId = detectPresetId(initial);
      const nextPreset = PROVIDER_PRESETS.find((p) => p.id === nextPresetId) ?? PROVIDER_PRESETS[0];
      setPresetId(nextPresetId);
      setProvider(initial.provider && initial.provider !== '未配置' ? initial.provider : nextPreset.label);
      setEndpoint(initial.endpoint || nextPreset.endpoint);
      setModel(initial.model || nextPreset.models[0] || '');
      setCustomModelMode(
        nextPresetId === 'custom' || Boolean(initial.model && !nextPreset.models.includes(initial.model)),
      );
    }
  }, [initial.endpoint, initial.model, initial.provider]);

  useEffect(() => {
    if (
      initial.lastTestedAt &&
      initial.lastTestedAt !== lastSyncedTestAtRef.current &&
      initial.lastTestOk !== null &&
      initial.lastTestMessage
    ) {
      lastSyncedTestAtRef.current = initial.lastTestedAt;
      setTestResult({
        ok: initial.lastTestOk,
        statusCode: null,
        latencyMs: initial.lastLatencyMs ?? 0,
        message: initial.lastTestMessage,
        matchedModel: initial.model || null,
      });
    }
  }, [initial.lastTestedAt, initial.lastLatencyMs, initial.lastTestMessage, initial.lastTestOk, initial.model]);

  const currentPreset = PROVIDER_PRESETS.find((p) => p.id === presetId) ?? PROVIDER_PRESETS[0];
  const modelOptions = liveModels.length > 0 ? liveModels : currentPreset.models;

  const handlePresetChange = (nextId: string) => {
    dirtyRef.current = true;
    setPresetId(nextId);
    setLiveModels([]);
    const p = PROVIDER_PRESETS.find((x) => x.id === nextId);
    if (!p) return;
    if (p.id !== 'custom') {
      setProvider(p.label);
      setEndpoint(p.endpoint);
      setModel(p.models[0] ?? '');
      setCustomModelMode(false);
    } else {
      setProvider('自定义模型');
      setEndpoint('');
      setModel('');
      setCustomModelMode(true);
    }
    setTestResult(null);
  };

  const applyTestResult = (res: ApiTestResult) => {
    setTestResult(res);
    if (res.ok && Array.isArray(res.availableModels) && res.availableModels.length > 0) {
      setLiveModels(res.availableModels);
      if (!model.trim() || !res.availableModels.includes(model.trim())) {
        setModel(res.matchedModel || res.availableModels[0]);
      }
      if (presetId !== 'custom') setCustomModelMode(false);
    }
  };

  const handleTestOnly = async () => {
    if (!endpoint.trim()) {
      onToast('请先填写接口地址');
      return;
    }
    if (!apiKey.trim() && (!initial.hasKey || clearKey)) {
      onToast('请先填入 API Key');
      return;
    }
    setBusy(true);
    setTestResult(null);
    try {
      const res = await studioRpc<ApiTestResult>('apis.test', {
        channel,
        provider: provider.trim() || currentPreset.label,
        endpoint: endpoint.trim(),
        model: model.trim(),
        apiKey: apiKey.trim() || undefined,
        saveResult: false,
      });
      applyTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        statusCode: null,
        latencyMs: 0,
        message: `测试失败：${err instanceof Error ? err.message : String(err)}`,
        matchedModel: null,
        availableModels: [],
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async (alsoTest: boolean) => {
    if (!endpoint.trim()) {
      onToast('请先填写接口地址');
      return;
    }
    if (!apiKey.trim() && (!initial.hasKey || clearKey)) {
      onToast('请先填入 API Key');
      return;
    }
    let resolvedModel = model.trim();
    if (!resolvedModel && !alsoTest) {
      onToast('请选择或输入模型名称');
      return;
    }
    setBusy(true);
    try {
      let testRes: ApiTestResult | null = null;
      if (alsoTest) {
        testRes = await studioRpc<ApiTestResult>('apis.test', {
          channel,
          provider: provider.trim() || currentPreset.label,
          endpoint: endpoint.trim(),
          model: resolvedModel,
          apiKey: apiKey.trim() || undefined,
          saveResult: false,
        });
        applyTestResult(testRes);
        if (!testRes.ok) {
          onToast(`未通过连接测试：${testRes.message}`);
          return;
        }
        if (!resolvedModel) {
          resolvedModel = testRes.matchedModel || testRes.availableModels?.[0] || '';
        } else if (
          testRes.availableModels &&
          testRes.availableModels.length > 0 &&
          !testRes.availableModels.includes(resolvedModel)
        ) {
          resolvedModel = testRes.matchedModel || testRes.availableModels[0];
        }
      }
      await studioRpc('apis.save', {
        channel,
        provider: provider.trim() || currentPreset.label,
        endpoint: endpoint.trim(),
        model: resolvedModel,
        apiKey: apiKey.trim() || undefined,
        clearKey,
        enabled: true,
      });
      if (alsoTest && testRes?.ok) {
        // Persist latest test metadata against the saved channel
        await studioRpc('apis.test', {
          channel,
          provider: provider.trim() || currentPreset.label,
          endpoint: endpoint.trim(),
          model: resolvedModel,
        }).catch(() => {});
      }
      setApiKey('');
      setClearKey(false);
      await onSaved();
      onToast(
        testRes?.ok
          ? `已连通并启用（${resolvedModel || '默认模型'} · ${testRes.latencyMs}ms）`
          : '已保存并自动启用',
      );
      onDone?.();
    } catch (err) {
      onToast(`保存失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack-sm">
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>服务商</label>
          <select
            className="select"
            value={presetId}
            onChange={(e) => handlePresetChange(e.target.value)}
          >
            {PROVIDER_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>

        <div className="field" style={{ marginBottom: 0 }}>
          <div className="between" style={{ marginBottom: 4 }}>
            <label style={{ margin: 0 }}>模型</label>
            {modelOptions.length > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-quiet"
                style={{ padding: '0 5px', fontSize: 11.5 }}
                onClick={() => setCustomModelMode((v) => !v)}
              >
                {customModelMode ? '选列表' : '手填'}
              </button>
            )}
          </div>
          {!customModelMode && modelOptions.length > 0 ? (
            <select
              className="select mono"
              value={model}
              onChange={(e) => {
                dirtyRef.current = true;
                setModel(e.target.value);
                setTestResult(null);
              }}
            >
              {modelOptions.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          ) : (
            <input
              className="input mono"
              value={model}
              onChange={(e) => {
                dirtyRef.current = true;
                setModel(e.target.value);
                setTestResult(null);
              }}
              placeholder="输入模型 ID"
            />
          )}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: compact ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 1fr)', gap: 10 }}>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>接口地址</label>
          <input
            className="input mono"
            value={endpoint}
            onChange={(e) => {
              dirtyRef.current = true;
              setEndpoint(e.target.value);
              setTestResult(null);
            }}
            placeholder="https://api.deepseek.com"
          />
        </div>

        <div className="field" style={{ marginBottom: 0 }}>
          <div className="between" style={{ marginBottom: 4 }}>
            <label style={{ margin: 0 }}>API Key</label>
            {initial.hasKey && !clearKey && (
              <div className="row-flex" style={{ gap: 6 }}>
                <span className="tag ok mono" style={{ padding: '1px 7px', fontSize: 11 }}>
                  已存 {initial.maskedKey}
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-quiet"
                  style={{ padding: '0 5px', fontSize: 11 }}
                  onClick={() => setClearKey(true)}
                >
                  清除
                </button>
              </div>
            )}
            {clearKey && <span className="tag warn">保存后清除旧密钥</span>}
          </div>
          <div className="input-wrap">
            <input
              className="input mono"
              type={showKey ? 'text' : 'password'}
              value={apiKey}
              onChange={(e) => {
                setApiKey(e.target.value);
                if (e.target.value) setClearKey(false);
                setTestResult(null);
              }}
              placeholder={
                initial.hasKey && !clearKey ? '留空保持原密钥，或粘贴新密钥' : '粘贴你的 API Key'
              }
            />
            <button
              type="button"
              className="eye-btn"
              onClick={() => setShowKey((v) => !v)}
              title={showKey ? '隐藏密钥' : '显示密钥'}
              aria-label={showKey ? '隐藏密钥' : '显示密钥'}
            >
              {showKey ? (
                <svg viewBox="0 0 24 24">
                  <path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-7 0-11-7-11-7a21.77 21.77 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 7 11 7a21.8 21.8 0 0 1-2.16 3.19M1 1l22 22" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24">
                  <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )}
            </button>
          </div>
        </div>
      </div>

      {testResult && (
        <div className={`test-feedback ${testResult.ok ? 'ok' : 'bad'}`}>
          <strong>{testResult.ok ? '✓' : '✕'}</strong>
          <span>
            {testResult.message}
            {testResult.latencyMs > 0 ? ` · ${testResult.latencyMs}ms` : ''}
          </span>
        </div>
      )}

      <div className="between" style={{ marginTop: 4, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() => void handleTestOnly()}
        >
          {busy ? '检测中…' : '测试连接并拉取模型'}
        </button>
        <div className="row-flex" style={{ gap: 8 }}>
          <button
            type="button"
            className="btn btn-sm btn-quiet"
            disabled={busy}
            onClick={() => void handleSave(false)}
          >
            直接保存
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={busy}
            onClick={() => void handleSave(true)}
          >
            {busy ? '验证中…' : '测试并启用'}
          </button>
        </div>
      </div>
    </div>
  );
}
