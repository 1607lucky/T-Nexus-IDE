import React from 'react';

export interface ExternalEditorOption {
  value: string;
  label: string;
}

export const EXTERNAL_EDITOR_OPTIONS: ExternalEditorOption[] = [
  { value: 'idea', label: 'IDEA' },
  { value: 'code', label: 'VS Code' },
  { value: 'openidea', label: 'OpenIDEA' },
  { value: 'open', label: '本地' },
];

export const EditorAppIcon: React.FC<{ editor: string; size?: number }> = ({
  editor,
  size = 14,
}) => {
  switch (editor) {
    case 'idea':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <defs>
            <linearGradient
              id="tn-idea-g"
              x1="1"
              y1="1"
              x2="15"
              y2="15"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#fe315d" />
              <stop offset="55%" stopColor="#7b5cf6" />
              <stop offset="100%" stopColor="#087cfa" />
            </linearGradient>
          </defs>
          <rect x="1" y="1" width="14" height="14" rx="3" fill="url(#tn-idea-g)" />
          <rect x="3" y="3" width="10" height="10" rx="1.6" fill="#18181b" />
          <path
            d="M5.2 5.3h1.8M6.1 5.3v3.4M5.2 8.7h1.8"
            stroke="#fff"
            strokeWidth="1"
            strokeLinecap="round"
          />
          <path
            d="M8.7 5.3h1.8v2.2a1.2 1.2 0 01-1.2 1.2h-.6"
            stroke="#fff"
            strokeWidth="1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M5 10.9h3.4" stroke="#fff" strokeWidth="1.1" strokeLinecap="round" />
        </svg>
      );
    case 'code':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M11.6 1.8L14.3 3.1v9.8l-2.7 1.3-6.9-6.2 6.9-6.2z" fill="#007acc" />
          <path d="M11.6 1.8L4.9 8l6.7 6.2V1.8z" fill="#1f9cf0" />
          <path d="M2.2 5.4l1.2-1 8.2 6.4v3.4L2.2 5.4z" fill="#0065a9" />
          <path d="M2.2 10.6l1.2 1 8.2-6.4V1.8L2.2 10.6z" fill="#22a7f2" />
        </svg>
      );
    case 'openidea':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <defs>
            <linearGradient
              id="tn-oidea-g"
              x1="1"
              y1="1"
              x2="15"
              y2="15"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#10b981" />
              <stop offset="100%" stopColor="#3b82f6" />
            </linearGradient>
          </defs>
          <rect x="1" y="1" width="14" height="14" rx="3.2" fill="url(#tn-oidea-g)" />
          <circle cx="6.2" cy="8" r="2.3" stroke="#fff" strokeWidth="1.3" />
          <path d="M10.7 5.6v4.8" stroke="#fff" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case 'open':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M1.8 4.2a1.4 1.4 0 011.4-1.4h3l1.4 1.5h5.2a1.4 1.4 0 011.4 1.4v6.1a1.4 1.4 0 01-1.4 1.4H3.2a1.4 1.4 0 01-1.4-1.4V4.2z"
            fill="#60a5fa"
          />
          <path
            d="M1.8 5.8h12.4v6a1.4 1.4 0 01-1.4 1.4H3.2a1.4 1.4 0 01-1.4-1.4v-6z"
            fill="#3b82f6"
          />
        </svg>
      );
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect
            x="1.5"
            y="2.5"
            width="13"
            height="11"
            rx="2.2"
            stroke="currentColor"
            strokeWidth="1.3"
          />
          <path
            d="M4.5 6.2L6.8 8 4.5 9.8M8 10h3.5"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
};
