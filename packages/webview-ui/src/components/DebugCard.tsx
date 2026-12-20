import React from 'react';
import { MarkdownBody } from './MarkdownBody';

const SECTIONS = [
  { key: 'hypotheses', re: /hypothes/i, title: 'Hypotheses' },
  { key: 'reproduce', re: /reproduc/i, title: 'Reproduce' },
  { key: 'logs', re: /log|instrument/i, title: 'Logs' },
  { key: 'fix', re: /root cause|fix|verif/i, title: 'Fix' },
] as const;

export function looksLikeDebugReport(content: string): boolean {
  return SECTIONS.some((s) => s.re.test(content)) && /^#{1,3}\s/m.test(content);
}

export const DebugCard: React.FC<{ content: string }> = ({ content }) => {
  const parts = splitDebugSections(content);
  return (
    <div className="tnexus-debug-card">
      {parts.map((part) => (
        <details key={part.title} className="tnexus-debug-section" open>
          <summary>{part.title}</summary>
          <MarkdownBody content={part.body} />
        </details>
      ))}
    </div>
  );
};

function splitDebugSections(content: string): Array<{ title: string; body: string }> {
  const lines = content.split('\n');
  const parts: Array<{ title: string; body: string }> = [];
  let title = 'Debug';
  let body: string[] = [];
  for (const line of lines) {
    const heading = /^#{1,3}\s+(.+)$/.exec(line);
    if (heading) {
      if (body.join('\n').trim()) {
        parts.push({ title, body: body.join('\n').trim() });
      }
      title = heading[1].trim();
      body = [];
      continue;
    }
    body.push(line);
  }
  if (body.join('\n').trim() || parts.length === 0) {
    parts.push({ title, body: body.join('\n').trim() || content });
  }
  return parts.slice(0, 8);
}
