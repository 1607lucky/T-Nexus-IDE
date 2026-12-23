import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ConnectionTestResult,
  getMcpServers,
  getRules,
  getSettings,
  getSkills,
  McpServerItem,
  RuleItem,
  saveSettings,
  SkillItem,
  testSettingsConnection,
  toggleMcpServer,
  toggleRule,
  toggleSkill,
  WebSettings,
} from './api';
import { toggleSkillsBatch } from './apiExtra';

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
  dirtyRef: React.MutableRefObject<boolean>;
  form: WebSettings;
  modelsText: string;
  onSaved?: (s: WebSettings) => void;
  setForm: React.Dispatch<React.SetStateAction<WebSettings>>;
  setSaveState: (s: SaveState) => void;
  setError: (msg: string) => void;
  timerRef: React.MutableRefObject<number | null>;
}): void {
  const { dirtyRef, form, modelsText, onSaved, setForm, setSaveState, setError, timerRef } = args;
  const persist = useCallback(async () => {
    dirtyRef.current = false;
    setSaveState('saving');
    setError('');
    try {
      const models = modelsText
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const saved = await saveSettings({ ...form, models });
      setForm((prev) => ({
        ...prev,
        resolved_context_window: saved.resolved_context_window,
        resolved_context_source: saved.resolved_context_source,
      }));
      onSaved?.(saved);
      setSaveState('saved');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
      setSaveState('idle');
    }
  }, [dirtyRef, form, modelsText, onSaved, setForm, setSaveState, setError]);

  const persistRef = useRef(persist);
  persistRef.current = persist;

  useEffect(() => {
    if (!dirtyRef.current) {
      return;
    }
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    setSaveState('saving');
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void persist();
    }, 550);
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [dirtyRef, persist, setSaveState, timerRef]);

  useEffect(
    () => () => {
      if (dirtyRef.current) {
        void persistRef.current();
      }
    },
    [dirtyRef]
  );
}

export function useSettingsData(onSaved?: (s: WebSettings) => void) {
  const [form, setForm] = useState<WebSettings>(EMPTY_SETTINGS);
  const [modelsText, setModelsTextState] = useState('');
  const [rules, setRules] = useState<RuleItem[]>([]);
  const [servers, setServers] = useState<McpServerItem[]>([]);
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [error, setError] = useState('');
  const dirtyRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    void Promise.all([getSettings(), getRules(), getMcpServers(), getSkills()])
      .then(([data, ruleRes, mcpRes, skillRes]) => {
        dirtyRef.current = false;
        setForm(data);
        setModelsTextState(data.models.join(', '));
        setRules(ruleRes.rules);
        setServers(mcpRes.servers);
        setSkills(skillRes.skills);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  useAutoSave({
    dirtyRef,
    form,
    modelsText,
    onSaved,
    setForm,
    setSaveState,
    setError,
    timerRef,
  });

  const patch = useCallback((next: Partial<WebSettings>) => {
    dirtyRef.current = true;
    setForm((prev) => ({ ...prev, ...next }));
  }, []);

  const setModelsText = useCallback((next: string) => {
    dirtyRef.current = true;
    setModelsTextState(next);
  }, []);

  const toggleRuleState = (name: string, enabled: boolean) => {
    void toggleRule(name, enabled)
      .then((r) => setRules(r.rules))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };

  const toggleMcpState = (name: string, enabled: boolean) => {
    void toggleMcpServer(name, enabled)
      .then((r) => setServers(r.servers))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };

  const toggleSkillState = (name: string, enabled: boolean) => {
    void toggleSkill(name, enabled)
      .then((r) => setSkills(r.skills))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };

  const toggleSkillsBatchState = (names: string[], enabled: boolean) => {
    if (names.length === 0) {
      return;
    }
    void toggleSkillsBatch(names, enabled)
      .then((r) => setSkills(r.skills))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };

  return {
    form,
    modelsText,
    rules,
    servers,
    skills,
    saveState,
    error,
    setError,
    setModelsText,
    setRules,
    setServers,
    patch,
    toggleRule: toggleRuleState,
    toggleMcp: toggleMcpState,
    toggleSkill: toggleSkillState,
    toggleSkillsBatch: toggleSkillsBatchState,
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
