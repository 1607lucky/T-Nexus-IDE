import React from 'react';

interface IconProps {
  size?: number;
}

const Svg: React.FC<{ size?: number; children: React.ReactNode }> = ({ size = 14, children }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);

export const PlusIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <path d="M8 3v10M3 8h10" />
  </Svg>
);

export const HistoryIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <circle cx="8" cy="8" r="5.5" />
    <path d="M8 5v3.2l2.2 1.3" />
  </Svg>
);

export const CompactIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <path d="M4 3h8M4 13h8M8 5.5v5M6 7.5L8 5.5l2 2M6 8.5L8 10.5l2-2" />
  </Svg>
);

export const ExportIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <path d="M8 2.5v7M5.5 5L8 2.5 10.5 5M3 10.5v2a1 1 0 001 1h8a1 1 0 001-1v-2" />
  </Svg>
);

export const CheckIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <path d="M3.5 8.5l3 3 6-6.5" />
  </Svg>
);

export const SendIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <path d="M8 12.5v-9M4.5 7L8 3.5 11.5 7" />
  </Svg>
);

export const StopIcon: React.FC<IconProps> = ({ size = 12 }) => (
  <svg width={size} height={size} viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
    <rect x="2" y="2" width="8" height="8" rx="1.5" />
  </svg>
);

export const QueueIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <path d="M2.5 4.5h7M2.5 8h5M2.5 11.5h5M11.5 7.5v5M9 10h5" />
  </Svg>
);

export const EditIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <path d="M10.8 2.7l2.5 2.5-7.6 7.6H3.2v-2.5l7.6-7.6z" />
  </Svg>
);

export const RetryIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <path d="M12.5 8a4.5 4.5 0 11-1.3-3.2M12.5 3v2.5H10" />
  </Svg>
);

export const ForkIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <circle cx="5" cy="3.5" r="1.5" />
    <circle cx="11" cy="3.5" r="1.5" />
    <circle cx="8" cy="12.5" r="1.5" />
    <path d="M5 5v2c0 1.5 3 1.5 3 4M11 5v2c0 1.5-3 1.5-3 4" />
  </Svg>
);

export const TrashIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <path d="M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />
  </Svg>
);

export const AtIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <circle cx="8" cy="8" r="2.2" />
    <path d="M10.2 8v.6A2.4 2.4 0 108 10.4" />
    <path d="M12.4 8a4.4 4.4 0 11-1.2-3" />
  </Svg>
);

export const AttachIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <path d="M6.2 8.8l3.8-3.8a2.1 2.1 0 113 3L7.4 13.6a3.2 3.2 0 11-4.5-4.5l5.2-5.2" />
  </Svg>
);

export const VoiceIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <rect x="6" y="2.5" width="4" height="7" rx="2" />
    <path d="M4 8.2a4 4 0 008 0M8 12.2v1.8" />
  </Svg>
);

export const ThinkIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <path d="M5.8 10.2c-.4-.7-1.6-1.5-1.6-3.5a3.8 3.8 0 117.6 0c0 2-1.2 2.8-1.6 3.5" />
    <path d="M6.2 12.1h3.6M6.8 13.8h2.4" />
  </Svg>
);

export const LockIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <rect x="3.5" y="7" width="9" height="6.6" rx="1.5" />
    <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
  </Svg>
);

export const CopyIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <rect x="5.5" y="5.5" width="7" height="7" rx="1.2" />
    <path d="M3.5 10.2V4.5A1 1 0 014.5 3.5h5.7" />
  </Svg>
);

export const UndoIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <path d="M3 6.5h6.5a3.5 3.5 0 010 7H6" />
    <path d="M5.5 3.5L2.5 6.5l3 3" />
  </Svg>
);

export const FileIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <path d="M4 2.5h4.5L12 6v7.5a1 1 0 01-1 1H4a1 1 0 01-1-1v-10a1 1 0 011-1z" />
    <path d="M8.5 2.5V6H12" />
  </Svg>
);

export const ChevronRightIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <path d="M6 3.5L10.5 8 6 12.5" />
  </Svg>
);

export const ChevronDownIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <path d="M3.5 6L8 10.5 12.5 6" />
  </Svg>
);

export const ContextRing: React.FC<{ pct: number; title: string }> = ({ pct, title }) => {
  const clamped = Math.max(0, Math.min(100, pct));
  const radius = 5.5;
  const circ = 2 * Math.PI * radius;
  const dash = (clamped / 100) * circ;
  return (
    <span className="tnexus-context-ring" title={title} aria-label={title}>
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r={radius} fill="none" stroke="currentColor" strokeOpacity="0.22" />
        <circle
          cx="8"
          cy="8"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeDasharray={`${dash} ${circ - dash}`}
          strokeLinecap="round"
          transform="rotate(-90 8 8)"
        />
      </svg>
    </span>
  );
};

export const SettingsIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <circle cx="8" cy="8" r="2" />
    <path d="M8 2.4v1.6M8 12v1.6M2.4 8h1.6M12 8h1.6M4.1 4.1l1.1 1.1M10.8 10.8l1.1 1.1M11.9 4.1l-1.1 1.1M5.2 10.8l-1.1 1.1" />
  </Svg>
);

export const BugIcon: React.FC<IconProps> = ({ size }) => (
  <Svg size={size}>
    <rect x="5" y="5.5" width="6" height="7" rx="3" />
    <path d="M6.2 5.5V4.8a1.8 1.8 0 013.6 0v.7M8 8v4.5M3 7.5h2M11 7.5h2M2.8 10.5H5M11 10.5h2.2M5.5 3.5L6.5 4.6M10.5 3.5L9.5 4.6" />
  </Svg>
);
