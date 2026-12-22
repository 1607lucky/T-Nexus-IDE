import React, { useEffect, useState } from 'react';
import { createFeedbackId } from '@chat/ids';
import type { ChatStateSnapshot, OpenChatTab } from '@chat/types';
import { exportDiagnostics, ExportDiagnosticsResult } from './apiExtra';
import { getFrontendErrors } from './frontendErrors';
import { CloseIcon, DownloadIcon, ExternalIcon } from './Icons';

export interface FeedbackContext {
  messageId?: string;
  error?: string;
}

interface FeedbackModalProps {
  open: boolean;
  context: FeedbackContext | null;
  snapshot: ChatStateSnapshot | null;
  onClose: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const CATEGORIES = [
  ['tool_error', '工具 / 命令报错'],
  ['stream_stall', '回复卡住 / 中断'],
  ['wrong_edit', '改错代码 / 偏离预期'],
  ['ui_bug', '界面 / 交互问题'],
  ['other', '其他'],
] as const;

export const FeedbackModal: React.FC<FeedbackModalProps> = ({
  open,
  context,
  snapshot,
  onClose,
  onNotify,
}) => {
  const [category, setCategory] = useState<string>('tool_error');
  const [note, setNote] = useState('');
  const [includeTimeline, setIncludeTimeline] = useState(true);
  const [includeLogs, setIncludeLogs] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [preview, setPreview] = useState<ExportDiagnosticsResult | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setCategory(context?.error ? 'tool_error' : 'ui_bug');
    setNote(context?.error ? `遇到报错：${context.error.slice(0, 140)}` : '');
    setPreview(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, context, onClose]);

  if (!open) {
    return null;
  }

  const activeTab: OpenChatTab | undefined = snapshot?.tabs.find(
    (t) => t.id === snapshot.sessionId
  );

  const buildBundle = async (): Promise<ExportDiagnosticsResult> => {
    const timeline = includeTimeline ? serializeTimeline(activeTab) : undefined;
    return exportDiagnostics({
      reportId: createFeedbackId(),
      category,
      userNote: note.trim(),
      anchorSessionId: snapshot?.sessionId,
      anchorMessageId: context?.messageId,
      errorSummary: context?.error,
      includeTimeline,
      includeLogs,
      browser: navigator.userAgent,
      indexStatus: snapshot?.indexLabel,
      mode: snapshot?.mode,
      timeline,
      frontendErrors: getFrontendErrors(),
    });
  };

  const handlePreview = async () => {
    setExporting(true);
    try {
      setPreview(await buildBundle());
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleSubmit = async (openGithub: boolean) => {
    setExporting(true);
    try {
      const result = preview ?? (await buildBundle());
      setPreview(result);
      triggerDownload(result.filename, result.content);
      if (openGithub) {
        const url = buildGithubIssueUrl(result, {
          category,
          note: note.trim(),
          sessionId: snapshot?.sessionId,
          messageId: context?.messageId,
          model: snapshot?.activeModel,
          mode: snapshot?.mode,
        });
        window.open(url, '_blank', 'noopener,noreferrer');
        onNotify(`已下载 ${result.filename}，请拖入 GitHub Issue 页面上传`, 'success');
      } else {
        onNotify(`已下载诊断包 ${result.filename}（${formatKb(result.sizeBytes)}）`, 'success');
      }
      onClose();
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="tn-modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="tn-modal tn-feedback-modal" onClick={(e) => e.stopPropagation()}>
        <div className="tn-modal-head">
          <h2>问题反馈与诊断导出</h2>
          <button type="button" className="tn-icon-ghost" aria-label="关闭" onClick={onClose}>
            <CloseIcon size={15} />
          </button>
        </div>

        <div className="tn-feedback-body">
          {(snapshot?.sessionId || context?.messageId) && (
            <div className="tn-feedback-anchor">
              {snapshot?.sessionId && (
                <>
                  当前会话：<code>{snapshot.sessionId}</code>
                </>
              )}
              {context?.messageId && (
                <>
                  {' '}
                  · 锚定消息：<code>{context.messageId}</code>
                </>
              )}
            </div>
          )}

          <div className="tn-feedback-cats">
            {CATEGORIES.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`tn-chip-btn${category === key ? ' active' : ''}`}
                onClick={() => setCategory(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <textarea
            className="tn-feedback-note"
            rows={3}
            placeholder="简单描述你遇到了什么问题、预期行为是什么（选填）..."
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />

          <div className="tn-feedback-checks">
            <label>
              <input
                type="checkbox"
                checked={includeTimeline}
                onChange={(e) => {
                  setIncludeTimeline(e.target.checked);
                  setPreview(null);
                }}
              />
              <span>包含当前会话轨迹与工具调用记录</span>
            </label>
            <label>
              <input
                type="checkbox"
                checked={includeLogs}
                onChange={(e) => {
                  setIncludeLogs(e.target.checked);
                  setPreview(null);
                }}
              />
              <span>包含最近运行日志（自动脱敏 API Key 与本机路径，体积 &lt; 1MB）</span>
            </label>
          </div>

          <div className="tn-feedback-preview-row">
            <button
              type="button"
              className="tn-link-btn"
              disabled={exporting}
              onClick={() => void handlePreview()}
            >
              {preview ? `已生成预览（${formatKb(preview.sizeBytes)}）` : '预览脱敏内容'}
            </button>
          </div>

          {preview && <pre className="tn-feedback-preview">{preview.content.slice(0, 3000)}</pre>}
        </div>

        <div className="tn-modal-actions">
          <button
            type="button"
            className="tn-btn-subtle"
            disabled={exporting}
            onClick={() => void handleSubmit(false)}
          >
            <DownloadIcon size={13} />
            <span>仅下载诊断包</span>
          </button>
          <button
            type="button"
            className="tn-btn-primary"
            disabled={exporting}
            onClick={() => void handleSubmit(true)}
          >
            <ExternalIcon size={13} />
            <span>{exporting ? '生成中…' : '下载并前往 GitHub 提交'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

function serializeTimeline(tab: OpenChatTab | undefined): unknown[] {
  if (!tab) {
    return [];
  }
  return tab.messages.map((m) => ({
    id: m.id,
    role: m.role,
    streaming: m.streaming || undefined,
    phase: m.phase,
    startedAt: m.startedAt,
    lastActivityAt: m.lastActivityAt,
    finishedAt: m.finishedAt,
    error: m.error,
    stepLimit: m.stepLimit,
    usage: m.usage,
    content: m.content.slice(0, 2000),
    reasoningChars: m.reasoning ? m.reasoning.length : undefined,
    reasoningTail: m.reasoning ? m.reasoning.slice(-400) : undefined,
    approvals: m.approvals?.map((a) => ({
      command: a.command.slice(0, 200),
      decision: a.decision,
      dangerous: a.dangerous,
    })),
    tools: (m.tools ?? []).map((t) => ({
      name: t.toolName,
      arguments: t.arguments?.slice(0, 800),
      success: t.success,
      output: t.output?.slice(0, 1200),
      startedAt: t.startedAt,
      endedAt: t.endedAt,
    })),
  }));
}

function triggerDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildGithubIssueUrl(
  result: ExportDiagnosticsResult,
  meta: {
    category: string;
    note: string;
    sessionId?: string;
    messageId?: string;
    model?: string;
    mode?: string;
  }
): string {
  const repo = result.repo?.trim() || '1607lucky/T-Nexus-IDE';
  const summary = meta.note.split('\n')[0]?.slice(0, 60) || meta.category;
  const title = `[Bug][v${result.appVersion}] ${summary}`;
  const body = [
    '### 问题描述',
    meta.note || '（请补充问题现象与复现步骤）',
    '',
    '### 诊断信息',
    `- **诊断包文件**：\`${result.filename}\`（${formatKb(result.sizeBytes)}）`,
    `- **版本**：\`v${result.appVersion}\``,
    `- **模型 / 模式**：\`${meta.model || '-'}\` / \`${meta.mode || '-'}\``,
    `- **Session ID**：\`${meta.sessionId || '-'}\``,
    meta.messageId ? `- **Message ID**：\`${meta.messageId}\`` : '',
    '',
    `> 请将刚才自动下载的 \`${result.filename}\` 直接拖放到此处上传，便于快速定位。`,
  ]
    .filter(Boolean)
    .join('\n');
  const params = new URLSearchParams({ title, body, labels: 'bug' });
  return `https://github.com/${repo}/issues/new?${params.toString()}`;
}

function formatKb(bytes: number): string {
  return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
}
