import React from 'react';

export const SettingsSection: React.FC<{
  title: string;
  children: React.ReactNode;
}> = ({ title, children }) => (
  <section className="tn-section">
    <h2 className="tn-section-title">{title}</h2>
    <div className="tn-section-rows">{children}</div>
  </section>
);
