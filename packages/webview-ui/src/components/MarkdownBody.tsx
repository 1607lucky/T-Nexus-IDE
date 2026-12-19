import React, { useState } from 'react';
import { postToExtension } from '../services/vscode';

interface MarkdownBodyProps {
  content: string;
}

type Segment = { kind: 'text'; value: string } | { kind: 'code'; language: string; code: string };

export const MarkdownBody: React.FC<MarkdownBodyProps> = ({ content }) => {
  const segments = parseFencedBlocks(content);
  return (
    <div className="tnexus-markdown">
      {segments.map((seg, idx) =>
        seg.kind === 'code' ? (
          <CodeBlock key={idx} language={seg.language} code={seg.code} />
        ) : (
          <TextBlock key={idx} text={seg.value} />
        )
      )}
    </div>
  );
};

const CodeBlock: React.FC<{ language: string; code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const handleApply = () => {
    postToExtension('editor/applyCode', { code, language });
  };

  return (
    <div className="tnexus-code-card">
      <div className="tnexus-code-header">
        <span className="tnexus-code-lang">{language || 'text'}</span>
        <div className="tnexus-code-actions">
          <button type="button" className="tnexus-code-btn" onClick={handleCopy}>
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button type="button" className="tnexus-code-btn tnexus-code-apply" onClick={handleApply}>
            Apply
          </button>
        </div>
      </div>
      <pre className="tnexus-code-pre">
        <code>{code}</code>
      </pre>
    </div>
  );
};

const TextBlock: React.FC<{ text: string }> = ({ text }) => {
  const lines = text.split('\n');
  return (
    <div className="tnexus-md-text">
      {lines.map((line, idx) => {
        if (line.startsWith('### ')) {
          return (
            <h4 key={idx} className="tnexus-md-h">
              {renderInline(line.slice(4))}
            </h4>
          );
        }
        if (line.startsWith('## ')) {
          return (
            <h3 key={idx} className="tnexus-md-h">
              {renderInline(line.slice(3))}
            </h3>
          );
        }
        if (line.startsWith('# ')) {
          return (
            <h2 key={idx} className="tnexus-md-h">
              {renderInline(line.slice(2))}
            </h2>
          );
        }
        if (/^[-*]\s+/.test(line)) {
          return (
            <div key={idx} className="tnexus-md-li">
              • {renderInline(line.replace(/^[-*]\s+/, ''))}
            </div>
          );
        }
        if (!line.trim()) {
          return <div key={idx} className="tnexus-md-gap" />;
        }
        return (
          <p key={idx} className="tnexus-md-p">
            {renderInline(line)}
          </p>
        );
      })}
    </div>
  );
};

function renderInline(line: string): React.ReactNode[] {
  const tokens = line.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length >= 2) {
      return (
        <code key={i} className="tnexus-inline-code">
          {tok.slice(1, -1)}
        </code>
      );
    }
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length >= 4) {
      return <strong key={i}>{tok.slice(2, -2)}</strong>;
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

function parseFencedBlocks(raw: string): Segment[] {
  const segments: Segment[] = [];
  const regex = /```([^\n`]*)\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', value: raw.slice(lastIndex, match.index) });
    }
    segments.push({
      kind: 'code',
      language: match[1].trim(),
      code: match[2].replace(/\n$/, ''),
    });
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < raw.length) {
    segments.push({ kind: 'text', value: raw.slice(lastIndex) });
  }
  return segments;
}
