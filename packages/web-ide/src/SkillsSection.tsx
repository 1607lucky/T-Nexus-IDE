import React, { useMemo, useState } from 'react';
import type { SkillItem } from './api';
import { CheckIcon, ChevronDownIcon, CloseIcon, SearchIcon } from './Icons';
import { ToggleSwitch } from './ToggleSwitch';

type SkillFilter = 'all' | 'enabled' | 'disabled';

interface SkillsSectionProps {
  skills: SkillItem[];
  onToggle: (name: string, enabled: boolean) => void;
  onToggleBatch: (names: string[], enabled: boolean) => void;
}

const FILTER_OPTIONS: { id: SkillFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'enabled', label: '已启用' },
  { id: 'disabled', label: '已停用' },
];

function compactSource(source: string): string {
  return source.replace(/^~\/\.?/, '').replace(/\/skills$/, '');
}

const SkillCheckbox: React.FC<{
  checked: boolean;
  indeterminate?: boolean;
  label: string;
  onChange: () => void;
}> = ({ checked, indeterminate, label, onChange }) => (
  <button
    type="button"
    role="checkbox"
    aria-checked={indeterminate ? 'mixed' : checked}
    aria-label={label}
    className={`tn-skill-check${checked ? ' checked' : indeterminate ? ' mixed' : ''}`}
    onClick={(e) => {
      e.stopPropagation();
      onChange();
    }}
  >
    {checked ? <CheckIcon size={11} /> : indeterminate ? <span className="tn-skill-dash" /> : null}
  </button>
);

const SkillRow: React.FC<{
  skill: SkillItem;
  selected: boolean;
  onSelect: () => void;
  onToggle: (enabled: boolean) => void;
}> = ({ skill, selected, onSelect, onToggle }) => (
  <div
    className={`tn-skill-row${skill.enabled ? '' : ' disabled'}${selected ? ' selected' : ''}`}
    onClick={onSelect}
  >
    <SkillCheckbox
      checked={selected}
      label={`${selected ? '取消选择' : '选择'}技能 ${skill.name}`}
      onChange={onSelect}
    />
    <div className="tn-skill-row-body">
      <div className="tn-skill-row-head">
        <span className="tn-skill-row-name" title={skill.name}>
          {skill.name}
        </span>
        <span className="tn-skill-row-source" title={skill.source}>
          {compactSource(skill.source)}
        </span>
      </div>
      {skill.description && (
        <span className="tn-skill-row-desc" title={skill.description}>
          {skill.description}
        </span>
      )}
    </div>
    <div onClick={(e) => e.stopPropagation()}>
      <ToggleSwitch
        checked={skill.enabled}
        label={`${skill.enabled ? '停用' : '启用'}技能 ${skill.name}`}
        onChange={onToggle}
      />
    </div>
  </div>
);

interface SkillsDrawerProps {
  filtered: SkillItem[];
  selected: Set<string>;
  selectedItems: SkillItem[];
  query: string;
  filter: SkillFilter;
  onQuery: (v: string) => void;
  onFilter: (v: SkillFilter) => void;
  onSelectOne: (name: string) => void;
  onSelectAllFiltered: () => void;
  onClearSelection: () => void;
  onToggle: (name: string, enabled: boolean) => void;
  onBatch: (enabled: boolean) => void;
}

const SkillsDrawer: React.FC<SkillsDrawerProps> = (p) => {
  const filteredSelected = p.filtered.filter((s) => p.selected.has(s.name)).length;
  const allChecked = p.filtered.length > 0 && filteredSelected === p.filtered.length;
  const mixed = filteredSelected > 0 && !allChecked;
  const canEnable = p.selectedItems.some((s) => !s.enabled);
  const canDisable = p.selectedItems.some((s) => s.enabled);

  return (
    <div className="tn-skills-drawer">
      <div className="tn-skills-toolbar">
        <div className="tn-search-box tn-skills-search">
          <SearchIcon size={13} className="tn-search-icon" />
          <input
            type="text"
            value={p.query}
            placeholder="搜索技能名称或描述…"
            aria-label="搜索全局技能"
            onChange={(e) => p.onQuery(e.target.value)}
          />
          {p.query && (
            <button
              type="button"
              className="tn-search-clear"
              aria-label="清空搜索"
              onClick={() => p.onQuery('')}
            >
              <CloseIcon size={12} />
            </button>
          )}
        </div>
        <div className="tn-segment-bar" role="radiogroup" aria-label="技能状态筛选">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={p.filter === opt.id}
              className={`tn-segment-item${p.filter === opt.id ? ' active' : ''}`}
              onClick={() => p.onFilter(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {p.filtered.length > 0 && (
        <div className="tn-skills-batch">
          <div className="tn-skills-batch-left" onClick={p.onSelectAllFiltered}>
            <SkillCheckbox
              checked={allChecked}
              indeterminate={mixed}
              label={allChecked ? '取消全选当前列表' : '全选当前列表'}
              onChange={p.onSelectAllFiltered}
            />
            <span className="tn-skills-batch-label">
              {p.selectedItems.length > 0
                ? `已选 ${p.selectedItems.length} 项`
                : `全选当前（${p.filtered.length}）`}
            </span>
          </div>
          {p.selectedItems.length > 0 && (
            <div className="tn-skills-batch-actions">
              <button
                type="button"
                className="tn-btn-subtle tn-skills-batch-btn"
                disabled={!canEnable}
                onClick={() => p.onBatch(true)}
              >
                启用所选
              </button>
              <button
                type="button"
                className="tn-btn-subtle tn-skills-batch-btn"
                disabled={!canDisable}
                onClick={() => p.onBatch(false)}
              >
                停用所选
              </button>
              <button type="button" className="tn-skills-batch-clear" onClick={p.onClearSelection}>
                取消
              </button>
            </div>
          )}
        </div>
      )}

      {p.filtered.length === 0 ? (
        <div className="tn-skills-empty">没有匹配的技能</div>
      ) : (
        <div className="tn-skills-list">
          {p.filtered.map((skill) => (
            <SkillRow
              key={skill.name}
              skill={skill}
              selected={p.selected.has(skill.name)}
              onSelect={() => p.onSelectOne(skill.name)}
              onToggle={(enabled) => p.onToggle(skill.name, enabled)}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export const SkillsSection: React.FC<SkillsSectionProps> = ({
  skills,
  onToggle,
  onToggleBatch,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SkillFilter>('all');
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  const enabledCount = useMemo(() => skills.filter((s) => s.enabled).length, [skills]);
  const disabledCount = skills.length - enabledCount;
  const selectedItems = useMemo(
    () => skills.filter((s) => selected.has(s.name)),
    [skills, selected]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return skills.filter((skill) => {
      if (filter === 'enabled' && !skill.enabled) {
        return false;
      }
      if (filter === 'disabled' && skill.enabled) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        skill.name.toLowerCase().includes(q) ||
        skill.description.toLowerCase().includes(q) ||
        skill.source.toLowerCase().includes(q)
      );
    });
  }, [skills, query, filter]);

  const toggleSelectOne = (name: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) {
        next.delete(name);
      } else {
        next.add(name);
      }
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    setSelected((prev) => {
      const allSelected = filtered.length > 0 && filtered.every((s) => prev.has(s.name));
      const next = new Set(prev);
      for (const s of filtered) {
        if (allSelected) {
          next.delete(s.name);
        } else {
          next.add(s.name);
        }
      }
      return next;
    });
  };

  const applyBatch = (enabled: boolean) => {
    const names = selectedItems.filter((s) => s.enabled !== enabled).map((s) => s.name);
    if (names.length > 0) {
      onToggleBatch(names, enabled);
    }
    setSelected(new Set());
  };

  return (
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
        <div className="tn-ext-cards tn-skills-panel">
          <button
            type="button"
            className="tn-skills-summary"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
          >
            <span className="tn-ext-card-mark">SK</span>
            <span className="tn-skills-summary-body">
              <span className="tn-ext-card-name">
                已启用 {enabledCount} / {skills.length} 个技能
              </span>
              <span className="tn-ext-card-meta">
                {disabledCount > 0 ? `已停用 ${disabledCount} 个` : '全部已启用'}
                {' · 点击展开管理开关'}
              </span>
            </span>
            <span className="tn-skills-summary-toggle">
              <span>{expanded ? '收起' : '管理'}</span>
              <ChevronDownIcon
                size={14}
                className={`tn-skills-chevron${expanded ? ' open' : ''}`}
              />
            </span>
          </button>

          {expanded && (
            <SkillsDrawer
              filtered={filtered}
              selected={selected}
              selectedItems={selectedItems}
              query={query}
              filter={filter}
              onQuery={setQuery}
              onFilter={setFilter}
              onSelectOne={toggleSelectOne}
              onSelectAllFiltered={toggleSelectAllFiltered}
              onClearSelection={() => setSelected(new Set())}
              onToggle={onToggle}
              onBatch={applyBatch}
            />
          )}
        </div>
      )}
    </section>
  );
};
