import React, { useEffect, useState } from 'react';
import { formatDuration } from '../formatDuration';
import { useT } from '../i18n';
import { postToHost } from '../services/host';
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
  const isCommand = tool.toolName === 'run_command' || tool.toolName === 'run_background';
  const filePath = toolFilePath(tool.arguments);
  const phase = toolPhase(tool);
  const [open, setOpen] = useState(phase === 'failed');
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [copiedOut, setCopiedOut] = useState(false);
  const imagePath = imagePathOf(tool);
  const title = summarizeTool(tool.toolName, tool.arguments, phase);
  const target = toolTarget(tool.arguments);
  const toolMs =
    tool.startedAt && tool.endedAt ? Math.max(0, tool.endedAt - tool.startedAt) : undefined;
  const duration = toolMs !== undefined && toolMs >= 500 ? formatDuration(toolMs) : undefined;
  const parsedCmd = isCommand ? parseCommandOutput(tool.output) : null;
  const displayOutput = isCommand ? (parsedCmd?.body ?? '') : (tool.output ?? '');
  const lineCount = displayOutput ? displayOutput.split('\n').length : 0;

  const copyText = (text: string, setFlag: (v: boolean) => void) => {
    void navigator.clipboard.writeText(text);
    setFlag(true);
    window.setTimeout(() => setFlag(false), 1400);
  };

  return (
    <div
      className={`tnexus-tool-card${isCommand ? ' command' : ''}${open ? ' open' : ''}${
        phase === 'failed' ? ' failed' : ''
      }${phase === 'running' ? ' running' : ''}`}
    >
      <button
        type="button"
        className="tnexus-tool-title"
        aria-expanded={open}
        onClick={() => {
          if (!isCommand && filePath && tool.toolName !== 'generate_image' && !tool.output) {
            postToHost('editor/openFile', { filePath });
            return;
          }
          setOpen((v) => !v);
        }}
      >
        <span className={`tnexus-tool-status status-${phase}`} aria-hidden="true">
          {phase === 'running' ? '●' : phase === 'failed' ? '✕' : '✓'}
        </span>
        {isCommand ? (
          <>
            <span className="tnexus-cmd-badge" aria-hidden="true">
              $
            </span>
            <span
              className={`tnexus-tool-cmd-line${phase === 'running' ? ' tnexus-thinking-shimmer' : ''}`}
            >
              {target || title}
            </span>
          </>
        ) : (
          <>
            <span className={phase === 'running' ? 'tnexus-thinking-shimmer' : undefined}>
              {target ? title.replace(` ${target}`, '') : title}
            </span>
            {target ? <span className="tnexus-tool-path">{target}</span> : null}
          </>
        )}
        {parsedCmd?.exitCode !== null &&
          parsedCmd?.exitCode !== undefined &&
          parsedCmd.exitCode !== 0 && (
            <span className="tnexus-exit-badge failed">exit {parsedCmd.exitCode}</span>
          )}
        {parsedCmd?.timedOut && <span className="tnexus-exit-badge failed">timeout</span>}
        {duration ? <span className="tnexus-tool-duration">{duration}</span> : null}
        {(isCommand || tool.output) && (
          <span className="tnexus-tool-chevron" aria-hidden="true">
            {open ? '▾' : '▸'}
          </span>
        )}
      </button>
      {imagePath && <GeneratedImage filePath={imagePath} />}
      {open && isCommand && (
        <div className="tnexus-cmd-panel">
          {target && (
            <div className="tnexus-cmd-panel-row">
              <pre className="tnexus-cmd-full">
                <span className="tnexus-cmd-prompt">$</span> {target}
              </pre>
              <button
                type="button"
                className="tnexus-code-btn"
                onClick={() => copyText(target, setCopiedCmd)}
              >
                {copiedCmd ? '✓' : copyLabel}
              </button>
            </div>
          )}
          {displayOutput ? (
            <div className="tnexus-cmd-panel-out">
              <div className="tnexus-cmd-out-bar">
                <span>
                  {parsedCmd?.exitCode !== null && parsedCmd?.exitCode !== undefined
                    ? `exit ${parsedCmd.exitCode} · `
                    : ''}
                  {lineCount} lines
                </span>
                <button
                  type="button"
                  className="tnexus-code-btn"
                  onClick={() => copyText(displayOutput, setCopiedOut)}
                >
                  {copiedOut ? '✓' : copyLabel}
                </button>
              </div>
              <pre className="tnexus-tool-pre">{displayOutput}</pre>
            </div>
          ) : (
            phase !== 'running' && <div className="tnexus-cmd-empty">(no output)</div>
          )}
        </div>
      )}
      {open && !isCommand && tool.output && <pre className="tnexus-tool-pre">{tool.output}</pre>}
      {open && !isCommand && tool.output && (
        <button
          type="button"
          className="tnexus-code-btn"
          onClick={() => copyText(tool.output || '', setCopiedOut)}
        >
          {copiedOut ? '✓' : copyLabel}
        </button>
      )}
    </div>
  );
};

export function parseCommandOutput(raw?: string): {
  exitCode: number | null;
  timedOut: boolean;
  body: string;
} {
  if (!raw) {
    return { exitCode: null, timedOut: false, body: '' };
  }
  let text = raw.replace(/\n*\[Hint\] Prefer dedicated read_file[^\n]*/g, '').trimEnd();
  let exitCode: number | null = null;
  let timedOut = false;
  const header = /^Exit code:\s*(-?\d+)(?:\s*\(([^)]*)\))?\n?/.exec(text);
  if (header) {
    exitCode = Number(header[1]);
    timedOut = /timed_out:\s*true/i.test(header[2] || '');
    text = text.slice(header[0].length);
  }
  return { exitCode, timedOut, body: text.trimEnd() };
}

function toolPhase(tool: ToolTrace): ToolPhase {
  if (tool.output === undefined) {
    return 'running';
  }
  return tool.success === false ? 'failed' : 'done';
}

const GeneratedImage: React.FC<{ filePath: string }> = ({ filePath }) => {
  const [src, setSrc] = useState('');
  useEffect(() => {
    postToHost('editor/readImage', { filePath });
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
