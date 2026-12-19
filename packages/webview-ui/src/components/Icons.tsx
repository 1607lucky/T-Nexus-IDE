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
