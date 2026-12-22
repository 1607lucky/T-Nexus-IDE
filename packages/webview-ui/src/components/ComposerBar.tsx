import React from 'react';
import { isDictationSupported } from '../composerKeys';
import { useT } from '../i18n';
import { SessionMode } from '../types';
import { MoreMenu, PillSelect } from './ComposerPills';
import { AtIcon, AttachIcon, ContextRing, QueueIcon, SendIcon, StopIcon, VoiceIcon } from './Icons';

export const MODES: SessionMode[] = ['agent', 'ask', 'plan', 'debug'];
export const EXTRA_MODES: SessionMode[] = ['manual', 'chat', 'custom'];

const MODE_DESCS: Record<SessionMode, string> = {
  agent: '自主读写文件与执行命令',
  ask: '只读问答与代码分析',
  plan: '先制定计划再逐步执行',
  debug: '定位根因与修复问题',
  manual: '仅按指定文件上下文编辑',
  chat: '纯对话，不自动调用工具',
  custom: '自定义系统提示词与技能',
};

export function cycleMode(mode: SessionMode, dir: number): SessionMode {
  const idx = Math.max(0, MODES.indexOf(mode));
  return MODES[(idx + dir + MODES.length) % MODES.length];
}

export function cycleModel(models: string[], current: string, dir: number): string {
  if (models.length === 0) {
    return current;
  }
  const idx = Math.max(0, models.indexOf(current));
  return models[(idx + dir + models.length) % models.length];
}

export const SendStopButtons: React.FC<{
  busy: boolean;
  canSend: boolean;
  onSubmit: () => void;
  onSteer?: () => void;
  onStop: () => void;
}> = ({ busy, canSend, onSubmit, onSteer, onStop }) => {
  const t = useT();
  return busy ? (
    <>
      {canSend && onSteer && (
        <button
          type="button"
          className="tnexus-steer-btn"
          onClick={onSteer}
          title="立即插队纠偏（⌘Enter）"
        >
          插队
        </button>
      )}
      {canSend && (
        <button
          type="button"
          className="tnexus-circle-btn"
          onClick={onSubmit}
          title={t('queueTitle')}
        >
          <QueueIcon size={13} />
        </button>
      )}
      <button
        type="button"
        className="tnexus-circle-btn tnexus-stop-circle"
        onClick={onStop}
        title={t('stopTitle')}
      >
        <StopIcon size={10} />
      </button>
    </>
  ) : (
    <button
      type="button"
      className="tnexus-circle-btn tnexus-send-circle"
      disabled={!canSend}
      onClick={onSubmit}
      title={t('sendTitle')}
    >
      <SendIcon size={14} />
    </button>
  );
};

export interface ComposerBarProps {
  busy: boolean;
  mode: SessionMode;
  activeModel: string;
  models: string[];
  useCodebase: boolean;
  autoRun: boolean;
  permissionMode?: 'ask' | 'auto' | 'always';
  maxMode: boolean;
  reasoning: string;
  estimatedTokens: number;
  contextWindow?: number | null;
  usageLabel?: string;
  canSend: boolean;
  recording?: boolean;
  modeMenuOpen?: boolean;
  onModeMenuOpenChange?: (open: boolean) => void;
  onModeChange: (mode: SessionMode) => void;
  onModelChange: (model: string) => void;
  onUseCodebaseChange: (val: boolean) => void;
  onAutoRunChange: (val: boolean) => void;
  onPermissionModeChange?: (mode: 'ask' | 'auto' | 'always') => void;
  onMaxModeChange: (val: boolean) => void;
  onReasoningChange: (val: string) => void;
  onSubmit: () => void;
  onSteer?: () => void;
  onStop: () => void;
  onMention: () => void;
  onAttach: () => void;
  onVoice: () => void;
  onToggleContext?: () => void;
  onAutoCompact?: () => void;
  contextOpen?: boolean;
}

function modeLabels(
  t: (key: Parameters<ReturnType<typeof useT>>[0]) => string
): Record<SessionMode, string> {
  return {
    agent: t('modeAgent'),
    ask: t('modeAsk'),
    plan: t('modePlan'),
    debug: t('modeDebug'),
    manual: t('modeManual'),
    chat: t('modeChat'),
    custom: t('modeCustom'),
  };
}

export const ComposerBar: React.FC<ComposerBarProps> = (p) => {
  const t = useT();
  const modeLabel = modeLabels(t);
  const windowTokens = p.contextWindow ?? 128000;
  const pct = Math.min(100, Math.round((p.estimatedTokens / windowTokens) * 100));
  const rawModels = p.models.filter((m) => m && m !== 'auto');
  const uniqueModels =
    rawModels.length > 0
      ? rawModels.includes(p.activeModel)
        ? rawModels
        : [p.activeModel, ...rawModels]
      : [p.activeModel || 'mock'];
  const modelOptions = uniqueModels.map((m) => ({ value: m, label: m }));
  const modelValue = p.activeModel || uniqueModels[0];
  const agentLike =
    p.mode === 'agent' || p.mode === 'debug' || p.mode === 'manual' || p.mode === 'custom';
  const askLike = p.mode === 'chat' || p.mode === 'ask';
  const canDictate = isDictationSupported();

  return (
    <div className="tnexus-composer-bar">
      <ComposerLeft
        p={p}
        t={t}
        modeLabel={modeLabel}
        modelOptions={modelOptions}
        modelValue={modelValue}
        modelLabel={modelValue}
        agentLike={agentLike}
        askLike={askLike}
      />
      <div className="tnexus-composer-right">
        <button
          type="button"
          className="tnexus-icon-btn"
          title="引用文件或上下文 (@)"
          onClick={p.onMention}
        >
          <AtIcon size={14} />
        </button>
        <button type="button" className="tnexus-icon-btn" title={t('attach')} onClick={p.onAttach}>
          <AttachIcon size={14} />
        </button>
        {canDictate && (
          <button
            type="button"
            className={`tnexus-icon-btn${p.recording ? ' recording' : ''}`}
            title={p.recording ? '点击停止语音输入' : t('voice')}
            onClick={p.onVoice}
          >
            <VoiceIcon size={14} />
          </button>
        )}
        {pct >= 75 && p.onAutoCompact && !p.busy && (
          <button
            type="button"
            className="tnexus-compact-btn"
            title="上下文用量较高，点击压缩历史消息"
            onClick={p.onAutoCompact}
          >
            压缩
          </button>
        )}
        <button
          type="button"
          className={`tnexus-context-btn${pct >= 65 ? ' warn' : ''}${p.contextOpen ? ' active' : ''}`}
          onClick={p.onToggleContext}
          title={`上下文用量 ${pct}%（约 ${Math.max(1, Math.round(p.estimatedTokens / 1000))}k / ${Math.round(windowTokens / 1000)}k），点击查看报表`}
        >
          <ContextRing pct={pct} title="" />
          <span className="tnexus-token-pct">{pct}%</span>
        </button>
        <SendStopButtons
          busy={p.busy}
          canSend={p.canSend}
          onSubmit={p.onSubmit}
          onSteer={p.onSteer}
          onStop={p.onStop}
        />
      </div>
    </div>
  );
};

const PERMISSION_OPTIONS: Array<{ value: 'ask' | 'auto' | 'always'; label: string }> = [
  { value: 'ask', label: '权限: 询问' },
  { value: 'auto', label: '权限: 自动' },
  { value: 'always', label: '权限: 全放行' },
];

const ComposerLeft: React.FC<{
  p: ComposerBarProps;
  t: ReturnType<typeof useT>;
  modeLabel: Record<SessionMode, string>;
  modelOptions: { value: string; label: string }[];
  modelValue: string;
  modelLabel: string;
  agentLike: boolean;
  askLike: boolean;
}> = ({ p, t, modeLabel, modelOptions, modelValue, modelLabel, agentLike, askLike }) => {
  const perm = p.permissionMode ?? (p.autoRun ? 'auto' : 'ask');
  const permLabel = PERMISSION_OPTIONS.find((o) => o.value === perm)?.label ?? '权限: 询问';
  const hasExtrasActive = p.maxMode || Boolean(p.reasoning);
  return (
    <div className="tnexus-mode-group">
      <PillSelect
        value={p.mode}
        label={modeLabel[p.mode] ?? p.mode}
        options={[...MODES, ...EXTRA_MODES].map((m) => ({
          value: m,
          label: modeLabel[m],
          desc: MODE_DESCS[m],
        }))}
        className={`tnexus-mode-pill mode-${p.mode}`}
        onChange={p.onModeChange}
        forceOpen={p.modeMenuOpen}
        onOpenChange={p.onModeMenuOpenChange}
      />
      <PillSelect
        value={modelValue}
        label={modelLabel}
        options={modelOptions}
        onChange={p.onModelChange}
      />
      {agentLike && (
        <PillSelect
          value={perm}
          label={permLabel}
          options={PERMISSION_OPTIONS}
          onChange={(next) => {
            p.onPermissionModeChange?.(next);
            if (!p.onPermissionModeChange) {
              p.onAutoRunChange(next !== 'ask');
            }
          }}
        />
      )}
      {p.maxMode && <span className="tnexus-active-flag">Max</span>}
      {p.reasoning && <span className="tnexus-active-flag">思考:{p.reasoning}</span>}
      <MoreMenu title={t('moreOptions')} activeDot={hasExtrasActive}>
        <ComposerExtras
          maxMode={p.maxMode}
          reasoning={p.reasoning}
          useCodebase={p.useCodebase}
          askLike={askLike}
          onMaxModeChange={p.onMaxModeChange}
          onReasoningChange={p.onReasoningChange}
          onUseCodebaseChange={p.onUseCodebaseChange}
        />
      </MoreMenu>
    </div>
  );
};

const ComposerExtras: React.FC<{
  maxMode: boolean;
  reasoning: string;
  useCodebase: boolean;
  askLike: boolean;
  onMaxModeChange: (val: boolean) => void;
  onReasoningChange: (val: string) => void;
  onUseCodebaseChange: (val: boolean) => void;
}> = (p) => {
  const t = useT();
  return (
    <>
      <label className="tnexus-toggle">
        <input
          type="checkbox"
          checked={p.maxMode}
          onChange={(e) => p.onMaxModeChange(e.target.checked)}
        />
        <span>Max</span>
      </label>
      <label className="tnexus-more-field">
        <span>思考深度</span>
        <select
          className="tnexus-select"
          value={p.reasoning}
          onChange={(e) => p.onReasoningChange(e.target.value)}
        >
          <option value="">{t('thinkOff')}</option>
          <option value="low">low</option>
          <option value="medium">medium</option>
          <option value="high">high</option>
        </select>
      </label>
      {p.askLike && (
        <label className="tnexus-toggle">
          <input
            type="checkbox"
            checked={p.useCodebase}
            onChange={(e) => p.onUseCodebaseChange(e.target.checked)}
          />
          <span>{t('codebase')}</span>
        </label>
      )}
    </>
  );
};
