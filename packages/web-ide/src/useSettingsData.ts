import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ConnectionTestResult,
  getMcpServers,
  getRules,
  getSettings,
  McpServerItem,
  RuleItem,
  saveSettings,
  testSettingsConnection,
  toggleMcpServer,
  toggleRule,
  WebSettings,
} from './api';

export const EMPTY_SETTINGS: WebSettings = {
  language: 'zh-CN',
  theme: 'dark',
  accent: '#6f8f3f',
  model: 'mock',
  models: ['gpt-4o', 'deepseek-chat', 'deepseek-reasoner', 'mock'],
  base_url: '',
  api_key: '',
  proxy_url: '',
  fallback_model: '',
  external_editor: 'cursor',
  permission_mode: 'ask',
  allow_network: true,
  auto_check_updates: true,
  update_repo: '1607lucky/T-Nexus-IDE',
  allow_commands: [],
  deny_commands: [],
};

type SaveState = 'idle' | 'saving' | 'saved';

function useAutoSave(args: {
  enabled: boolean;
  form: WebSettings;
  modelsText: string;
  onSaved?: (s: WebSettings) => void;
  setSaveState: (s: SaveState) => void;
  setError: (msg: string) => void;
  timerRef: React.MutableRefObject<number | null>;
}): void {
  const { enabled, form, modelsText, onSaved, setSaveState, setError, timerRef } = args;
  const persist = useCallback(async () => {
    setSaveState('saving');
    setError('');
    try {
      const models = modelsText
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const saved = await saveSettings({ ...form, models });
      onSaved?.(saved);
      setSaveState('saved');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
      setSaveState('idle');
    }
  }, [form, modelsText, onSaved, setSaveState, setError]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    setSaveState('saving');
    timerRef.current = window.setTimeout(() => void persist(), 550);
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, [enabled, persist, setSaveState, timerRef]);
}

export function useSettingsData(onSaved?: (s: WebSettings) => void) {
  const [form, setForm] = useState<WebSettings>(EMPTY_SETTINGS);
  const [modelsText, setModelsText] = useState('');
  const [rules, setRules] = useState<RuleItem[]>([]);
  const [servers, setServers] = useState<McpServerItem[]>([]);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [error, setError] = useState('');
  const loadedRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    void Promise.all([getSettings(), getRules(), getMcpServers()])
      .then(([data, ruleRes, mcpRes]) => {
        setForm(data);
        setModelsText(data.models.join(', '));
        setRules(ruleRes.rules);
        setServers(mcpRes.servers);
        loadedRef.current = true;
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  useAutoSave({
    enabled: loadedRef.current,
    form,
    modelsText,
    onSaved,
    setSaveState,
    setError,
    timerRef,
  });

  const patch = useCallback(
    (next: Partial<WebSettings>) => setForm((prev) => ({ ...prev, ...next })),
    []
  );

  const toggleRuleState = (name: string, enabled: boolean) => {
    void toggleRule(name, enabled).then((r) => setRules(r.rules));
  };

  const toggleMcpState = (name: string, enabled: boolean) => {
    void toggleMcpServer(name, enabled).then((r) => setServers(r.servers));
  };

  return {
    form,
    modelsText,
    rules,
    servers,
    saveState,
    error,
    setError,
    setModelsText,
    setRules,
    setServers,
    patch,
    toggleRule: toggleRuleState,
    toggleMcp: toggleMcpState,
  };
}

export function useConnectionTest(form: WebSettings) {
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);

  const test = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testSettingsConnection({
        base_url: form.base_url,
        api_key: form.api_key,
        model: form.model,
        proxy_url: form.proxy_url,
      });
      setTestResult(res);
    } catch (err: unknown) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

  return { testing, testResult, test };
}
