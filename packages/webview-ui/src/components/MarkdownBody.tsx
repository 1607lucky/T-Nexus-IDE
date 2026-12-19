import React, { useState } from 'react';
import { postToExtension } from '../services/vscode';
import { HighlightedCode } from './codeHighlight';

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

const SHELL_LANGS = new Set(['bash', 'sh', 'zsh', 'shell', 'fish', 'powershell', 'cmd', 'console']);

const CodeBlock: React.FC<{ language: string; code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);
  const isShell = SHELL_LANGS.has(language.trim().toLowerCase());

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div className="tnexus-code-card">
      <div className="tnexus-code-header">
        <span className="tnexus-code-lang">{language || 'text'}</span>
        <div className="tnexus-code-actions">
          <button type="button" className="tnexus-code-btn" onClick={handleCopy}>
            {copied ? 'Copied' : 'Copy'}
          </button>
          {isShell && (
            <button
              type="button"
              className="tnexus-code-btn"
              onClick={() => postToExtension('terminal/runCode', { code })}
            >
              Run
            </button>
          )}
          <button
            type="button"
            className="tnexus-code-btn tnexus-code-apply"
            onClick={() => postToExtension('editor/applyCode', { code, language })}
          >
            Apply
          </button>
        </div>
      </div>
      <pre className="tnexus-code-pre">
        <HighlightedCode language={language} code={code} />
      </pre>
    </div>
  );
};

const TableBlock: React.FC<{ headers: string[]; rows: string[][] }> = ({ headers, rows }) => (
  <div className="tnexus-table-wrap">
    <table className="tnexus-md-table">
      <thead>
        <tr>
          {headers.map((cell, i) => (
            <th key={i}>{renderInline(cell)}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, r) => (
          <tr key={r}>
            {row.map((cell, c) => (
              <td key={c}>{renderInline(cell)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

function parseTableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function isTableSeparator(line: string): boolean {
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(line.trim());
}

function renderLineNode(line: string, key: number): React.ReactNode {
  if (line.startsWith('### ')) {
    return (
      <h4 key={key} className="tnexus-md-h">
        {renderInline(line.slice(4))}
      </h4>
    );
  }
  if (line.startsWith('## ')) {
    return (
      <h3 key={key} className="tnexus-md-h">
        {renderInline(line.slice(3))}
      </h3>
    );
  }
  if (line.startsWith('# ')) {
    return (
      <h2 key={key} className="tnexus-md-h">
        {renderInline(line.slice(2))}
      </h2>
    );
  }
  if (/^[-*]\s+/.test(line)) {
    return (
      <div key={key} className="tnexus-md-li">
        • {renderInline(line.replace(/^[-*]\s+/, ''))}
      </div>
    );
  }
  if (!line.trim()) {
    return <div key={key} className="tnexus-md-gap" />;
  }
  return (
    <p key={key} className="tnexus-md-p">
      {renderInline(line)}
    </p>
  );
}

const TextBlock: React.FC<{ text: string }> = ({ text }) => {
  const lines = text.split('\n');
  const nodes: React.ReactNode[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = parseTableCells(lines[i]);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(parseTableCells(lines[i]));
        i++;
      }
      i--;
      nodes.push(<TableBlock key={`tbl-${i}`} headers={headers} rows={rows} />);
      continue;
    }
    nodes.push(renderLineNode(lines[i], i));
  }
  return <div className="tnexus-md-text">{nodes}</div>;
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
