import React from 'react';

export const SettingsRow: React.FC<{
  title: string;
  description?: string;
  stacked?: boolean;
  children: React.ReactNode;
}> = ({ title, description, stacked, children }) => (
  <div className={`tn-row${stacked ? ' stacked' : ''}`}>
    <div className="tn-row-text">
      <span className="tn-row-title">{title}</span>
      {description && <span className="tn-row-desc">{description}</span>}
    </div>
    <div className="tn-row-control">{children}</div>
  </div>
);

export const SettingsCard: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="tn-card">{children}</div>
);
