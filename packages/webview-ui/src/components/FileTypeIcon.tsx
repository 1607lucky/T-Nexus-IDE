import React from 'react';

const TYPE_STYLES: Record<string, { label: string; color: string }> = {
  ts: { label: 'TS', color: '#3b82f6' },
  tsx: { label: 'TX', color: '#3b82f6' },
  js: { label: 'JS', color: '#eab308' },
  jsx: { label: 'JX', color: '#eab308' },
  mjs: { label: 'JS', color: '#eab308' },
  cjs: { label: 'JS', color: '#eab308' },
  rs: { label: 'Rs', color: '#f97316' },
  py: { label: 'Py', color: '#38bdf8' },
  go: { label: 'Go', color: '#22d3ee' },
  java: { label: 'Ja', color: '#ef4444' },
  kt: { label: 'Kt', color: '#a855f7' },
  c: { label: 'C', color: '#60a5fa' },
  h: { label: 'H', color: '#60a5fa' },
  cpp: { label: 'C+', color: '#60a5fa' },
  hpp: { label: 'H+', color: '#60a5fa' },
  cs: { label: 'C#', color: '#a855f7' },
  swift: { label: 'Sw', color: '#f97316' },
  rb: { label: 'Rb', color: '#ef4444' },
  php: { label: 'Ph', color: '#a78bfa' },
  css: { label: 'CS', color: '#ec4899' },
  scss: { label: 'SC', color: '#ec4899' },
  less: { label: 'LE', color: '#ec4899' },
  html: { label: '<>', color: '#f97316' },
  vue: { label: 'Vu', color: '#34d399' },
  svelte: { label: 'Sv', color: '#f97316' },
  json: { label: '{}', color: '#eab308' },
  jsonc: { label: '{}', color: '#eab308' },
  yml: { label: 'Y', color: '#a855f7' },
  yaml: { label: 'Y', color: '#a855f7' },
  toml: { label: 'T', color: '#a855f7' },
  xml: { label: 'X', color: '#f59e0b' },
  md: { label: 'M', color: '#94a3b8' },
  mdx: { label: 'M', color: '#94a3b8' },
  txt: { label: 'T', color: '#94a3b8' },
  sh: { label: '$_', color: '#34d399' },
  bash: { label: '$_', color: '#34d399' },
  zsh: { label: '$_', color: '#34d399' },
  sql: { label: 'DB', color: '#22d3ee' },
  lock: { label: 'L', color: '#94a3b8' },
  svg: { label: 'SV', color: '#f59e0b' },
  png: { label: 'Im', color: '#34d399' },
  jpg: { label: 'Im', color: '#34d399' },
  jpeg: { label: 'Im', color: '#34d399' },
  gif: { label: 'Im', color: '#34d399' },
  webp: { label: 'Im', color: '#34d399' },
  ico: { label: 'Im', color: '#34d399' },
};

const DEFAULT_STYLE = { label: '', color: '#94a3b8' };

export function fileTypeStyle(filePath?: string): { label: string; color: string } {
  if (!filePath) {
    return DEFAULT_STYLE;
  }
  const name = filePath.split(/[\\/]/).pop() ?? '';
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) {
    return DEFAULT_STYLE;
  }
  const ext = name.slice(dot + 1).toLowerCase();
  return TYPE_STYLES[ext] ?? DEFAULT_STYLE;
}

export const FileTypeIcon: React.FC<{ filePath?: string; size?: number }> = ({
  filePath,
  size = 14,
}) => {
  const { label, color } = fileTypeStyle(filePath);
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke={color}
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 2.5h4.5L12 6v7.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1z" />
      <path d="M8.5 2.5V6H12" />
      {label && (
        <text
          x="7.4"
          y="11.8"
          fontSize="5.2"
          fontWeight="700"
          textAnchor="middle"
          fill={color}
          stroke="none"
        >
          {label}
        </text>
      )}
    </svg>
  );
};
