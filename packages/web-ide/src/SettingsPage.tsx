import React, { useEffect, useRef, useState } from 'react';
import type { WebSettings } from './api';
import { ArrowLeftIcon } from './Icons';
import { SettingsPane, SettingsTabId } from './SettingsPane';
import { useSettingsData } from './useSettingsData';

interface SettingsPageProps {
  onClose: () => void;
  onSaved?: (settings: WebSettings) => void;
  onNotify?: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

const SECTIONS: { id: SettingsTabId; label: string }[] = [
  { id: 'general', label: '通用与外观' },
  { id: 'models', label: '模型与接口' },
  { id: 'permissions', label: '权限与安全' },
  { id: 'extensions', label: '技能、规则与 MCP' },
  { id: 'about', label: '关于与更新' },
];

const SettingsBar: React.FC<{
  saveState: 'idle' | 'saving' | 'saved';
  onClose: () => void;
}> = ({ saveState, onClose }) => (
  <header className="tn-settings-bar">
    <button type="button" className="tn-settings-back" onClick={onClose}>
      <ArrowLeftIcon size={15} />
      <span>返回</span>
    </button>
    <span className="tn-settings-bar-title">设置</span>
    <span className={`tn-settings-status ${saveState}`} aria-live="polite">
      {saveState === 'saving'
        ? '正在保存…'
        : saveState === 'saved'
          ? '已自动保存'
          : '所有更改自动保存'}
    </span>
  </header>
);

export const SettingsPage: React.FC<SettingsPageProps> = ({ onClose, onSaved, onNotify }) => {
  const data = useSettingsData(onSaved);
  const [active, setActive] = useState<SettingsTabId>('general');
  const scrollRef = useRef<HTMLElement>(null);
  const sectionRefs = useRef<Partial<Record<SettingsTabId, HTMLElement | null>>>({});

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const root = scrollRef.current;
    if (!root) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        const first = visible[0]?.target as HTMLElement | undefined;
        const id = first?.dataset.section as SettingsTabId | undefined;
        if (id) {
          setActive(id);
        }
      },
      { root, rootMargin: '-12% 0px -70% 0px', threshold: 0 }
    );
    for (const el of Object.values(sectionRefs.current)) {
      if (el) {
        observer.observe(el);
      }
    }
    return () => observer.disconnect();
  }, []);

  const scrollTo = (id: SettingsTabId) => {
    const el = sectionRefs.current[id];
    if (el && scrollRef.current) {
      scrollRef.current.scrollTo({ top: el.offsetTop - 12, behavior: 'smooth' });
      setActive(id);
    }
  };

  return (
    <div className="tn-settings-page" role="region" aria-label="设置中心">
      <SettingsBar saveState={data.saveState} onClose={onClose} />

      <nav className="tn-tabs" aria-label="设置目录">
        {SECTIONS.map((section) => (
          <button
            key={section.id}
            type="button"
            className={`tn-tab${active === section.id ? ' active' : ''}`}
            onClick={() => scrollTo(section.id)}
          >
            {section.label}
          </button>
        ))}
      </nav>

      <main className="tn-settings-main" ref={scrollRef}>
        {data.error && <div className="tn-alert-error">{data.error}</div>}
        {SECTIONS.map((section) => (
          <section
            key={section.id}
            data-section={section.id}
            className="tn-settings-section"
            ref={(el) => {
              sectionRefs.current[section.id] = el;
            }}
          >
            <h2 className="tn-settings-section-title">{section.label}</h2>
            <SettingsPane tab={section.id} data={{ ...data, onNotify }} />
          </section>
        ))}
      </main>
    </div>
  );
};
