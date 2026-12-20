import React from 'react';
import { WorkspaceTarget } from './api';
import { CheckIcon, FolderIcon, PlusIcon, WorkspaceIcon } from './Icons';

export const TargetList: React.FC<{
  label: string;
  items: WorkspaceTarget[];
  selectedPath: string;
  showCreate: boolean;
  onSelect: (path: string) => void;
  onBrowse: () => void;
  onToggleCreate: () => void;
}> = ({ label, items, selectedPath, showCreate, onSelect, onBrowse, onToggleCreate }) => (
  <div className="tn-target-section">
    <div className="tn-target-header">
      <span className="tn-field-label">已有{label}</span>
      <div className="tn-target-tools">
        <button type="button" className="tn-btn-subtle" onClick={onBrowse}>
          从系统窗口选择
        </button>
        <button type="button" className="tn-btn-subtle" onClick={onToggleCreate}>
          <PlusIcon size={13} />
          <span>{showCreate ? '收起创建' : `新建${label}`}</span>
        </button>
      </div>
    </div>
    {items.length === 0 ? (
      <div className="tn-target-empty">暂无已有{label}，可在下方直接创建，创建后将自动选中。</div>
    ) : (
      <div className="tn-target-list">
        {items.map((item) => {
          const active = item.path === selectedPath;
          return (
            <button
              key={item.path}
              type="button"
              className={`tn-target-card${active ? ' active' : ''}`}
              onClick={() => onSelect(item.path)}
            >
              <span className="tn-target-card-icon">
                {item.kind === 'workspace' ? <WorkspaceIcon size={15} /> : <FolderIcon size={15} />}
              </span>
              <span className="tn-target-card-body">
                <span className="tn-target-card-name">{item.name}</span>
                <span className="tn-target-card-path">{item.path}</span>
              </span>
              {active && (
                <span className="tn-target-check">
                  <CheckIcon size={14} />
                </span>
              )}
            </button>
          );
        })}
      </div>
    )}
  </div>
);

export const InlineCreateForm: React.FC<{
  label: string;
  name: string;
  parentDir: string;
  busy: boolean;
  onNameChange: (value: string) => void;
  onParentChange: (value: string) => void;
  onBrowseParent: () => void;
  onCreate: () => void;
}> = ({ label, name, parentDir, busy, onNameChange, onParentChange, onBrowseParent, onCreate }) => (
  <div className="tn-inline-create">
    <div className="tn-inline-title">创建新{label}</div>
    <label className="tn-field">
      <span className="tn-field-label">{label}名称</span>
      <input
        value={name}
        placeholder={label === '项目' ? '例如：my-project' : '例如：my-workspace'}
        onChange={(e) => onNameChange(e.target.value)}
      />
    </label>
    <label className="tn-field">
      <span className="tn-field-label">创建位置</span>
      <div className="tn-input-row">
        <input value={parentDir} onChange={(e) => onParentChange(e.target.value)} />
        <button type="button" className="tn-btn-subtle" onClick={onBrowseParent} disabled={busy}>
          选择目录
        </button>
      </div>
    </label>
    <div className="tn-modal-actions">
      <button type="button" className="tn-btn-primary" onClick={onCreate} disabled={busy}>
        创建{label}并自动选中
      </button>
    </div>
  </div>
);
