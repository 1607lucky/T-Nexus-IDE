import React from 'react';
import type { SkillItem } from './api';
import { ToggleSwitch } from './ToggleSwitch';

interface SkillsSectionProps {
  skills: SkillItem[];
  onToggle: (name: string, enabled: boolean) => void;
}

export const SkillsSection: React.FC<SkillsSectionProps> = ({ skills, onToggle }) => (
  <section className="tn-ext-section">
    <header className="tn-ext-section-head">
      <div className="tn-ext-section-title">
        <h3>全局技能（Skills）</h3>
        <p>按需加载的技能目录，绑定项目后仅在匹配意图时读取；停用后不会向 Agent 暴露。</p>
      </div>
    </header>

    {skills.length === 0 ? (
      <div className="tn-ext-empty">
        未发现全局技能（支持 ~/.t-nexus/skills、~/.cursor/skills、~/.claude/skills 等目录）。
      </div>
    ) : (
      <div className="tn-ext-cards">
        {skills.map((skill) => (
          <div key={skill.name} className={`tn-ext-card${skill.enabled ? '' : ' disabled'}`}>
            <span className="tn-ext-card-mark">SK</span>
            <div className="tn-ext-card-body">
              <span className="tn-ext-card-name">{skill.name}</span>
              <span className="tn-ext-card-meta">
                {skill.source}
                {skill.description ? ` · ${skill.description}` : ''}
              </span>
            </div>
            <div className="tn-ext-card-actions">
              <ToggleSwitch
                checked={skill.enabled}
                label={`${skill.enabled ? '停用' : '启用'}技能 ${skill.name}`}
                onChange={(enabled) => onToggle(skill.name, enabled)}
              />
            </div>
          </div>
        ))}
      </div>
    )}
  </section>
);
