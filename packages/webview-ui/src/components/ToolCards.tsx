import React, { useEffect, useState } from 'react';
import { formatDuration } from '../formatDuration';
import { useT } from '../i18n';
import { postToExtension } from '../services/vscode';
import { summarizeTool, toolFilePath, toolTarget, ToolPhase } from '../toolSummary';
import { ToolTrace } from '../types';

export const ToolCards: React.FC<{ tools: ToolTrace[] }> = ({ tools }) => {
  const t = useT();
  return (
    <div className="tnexus-tools">
      {tools.map((tool, idx) => (
        <ToolCard key={tool.toolCallId || idx} tool={tool} copyLabel={t('copy')} />
      ))}
    </div>
  );
};

const ToolCard: React.FC<{ tool: ToolTrace; copyLabel: string }> = ({ tool, copyLabel }) => {
  const filePath = toolFilePath(tool.arguments);
  const phase = toolPhase(tool);
  const [open, setOpen] = useState(false);
  const imagePath = imagePathOf(tool);
  const title = summarizeTool(tool.toolName, tool.arguments, phase);
  const target = toolTarget(tool.arguments);
  const toolMs =
    tool.startedAt && tool.endedAt ? Math.max(0, tool.endedAt - tool.startedAt) : undefined;
  const duration = toolMs !== undefined && toolMs >= 500 ? formatDuration(toolMs) : undefined;
  return (
    <div
      className={`tnexus-tool-card${open ? ' open' : ''}${phase === 'failed' ? ' failed' : ''}${
        phase === 'running' ? ' running' : ''
      }`}
    >
      <button
        type="button"
        className="tnexus-tool-title"
        onClick={() => {
          if (filePath && tool.toolName !== 'generate_image' && !tool.output) {
            postToExtension('editor/openFile', { filePath });
            return;
          }
          setOpen((v) => !v);
        }}
      >
        <span className={`tnexus-tool-status status-${phase}`} aria-hidden="true">
          {phase === 'running' ? '●' : phase === 'failed' ? '✕' : '✓'}
        </span>
        <span className={phase === 'running' ? 'tnexus-thinking-shimmer' : undefined}>
          {target ? title.replace(` ${target}`, '') : title}
        </span>
        {target ? <span className="tnexus-tool-path">{target}</span> : null}
        {duration ? <span className="tnexus-tool-duration">{duration}</span> : null}
      </button>
      {imagePath && <GeneratedImage filePath={imagePath} />}
      {open && tool.output && <pre className="tnexus-tool-pre">{tool.output}</pre>}
      {open && tool.output && (
        <button
          type="button"
          className="tnexus-code-btn"
          onClick={() => void navigator.clipboard.writeText(tool.output || '')}
        >
          {copyLabel}
        </button>
      )}
    </div>
  );
};

function toolPhase(tool: ToolTrace): ToolPhase {
  if (tool.output === undefined) {
    return 'running';
  }
  return tool.success === false ? 'failed' : 'done';
}

const GeneratedImage: React.FC<{ filePath: string }> = ({ filePath }) => {
  const [src, setSrc] = useState('');
  useEffect(() => {
    postToExtension('editor/readImage', { filePath });
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'ui/generatedImage' && event.data.payload?.filePath === filePath) {
        setSrc(String(event.data.payload.dataUrl || ''));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [filePath]);
  if (!src) {
    return null;
  }
  return <img className="tnexus-msg-img" src={src} alt={filePath} />;
};

function imagePathOf(tool: ToolTrace): string | undefined {
  if (tool.toolName !== 'generate_image') {
    return undefined;
  }
  const fromArgs = toolFilePath(tool.arguments);
  if (fromArgs) {
    return fromArgs;
  }
  const match = /(?:Wrote image |Wrote file )([^\s(]+)/.exec(tool.output || '');
  return match?.[1];
}
