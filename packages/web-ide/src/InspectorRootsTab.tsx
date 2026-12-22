import React from 'react';
import { ExternalIcon, FolderIcon, PlusIcon } from './Icons';

interface InspectorRootsTabProps {
  roots: string[];
  primary: string | null;
  selectedRoot: string;
  onSelectRoot: (root: string) => void;
  onOpenRootGit: (root: string) => void;
  onOpenPath: (path?: string) => void;
  onAddFolder: () => void;
}

export const InspectorRootsTab: React.FC<InspectorRootsTabProps> = ({
  roots,
  primary,
  selectedRoot,
  onSelectRoot,
  onOpenRootGit,
  onOpenPath,
  onAddFolder,
}) => {
  return (
    <div className="tn-insp-tab-body">
      <section className="tn-insp-section">
        <div className="tn-insp-title">
          <span>成员项目 ({roots.length})</span>
          <button type="button" className="tn-link-btn" onClick={onAddFolder}>
            <PlusIcon size={11} />
            <span>添加目录</span>
          </button>
        </div>

        {roots.length === 0 ? (
          <div className="tn-insp-empty">当前工作空间还没有挂载项目目录。</div>
        ) : (
          <div className="tn-root-list">
            {roots.map((root) => {
              const name = root.split('/').filter(Boolean).pop() ?? root;
              const isPrimary = root === primary;
              const isSelected = root === selectedRoot;
              return (
                <div
                  key={root}
                  className={`tn-root-card${isSelected ? ' active' : ''}`}
                  onClick={() => onSelectRoot(root)}
                >
                  <div className="tn-root-card-top">
                    <FolderIcon size={13} className="tn-kind-icon kind-project" />
                    <span className="tn-root-name tn-truncate" title={name}>
                      {name}
                    </span>
                    {isPrimary && <span className="tn-root-badge">主目录</span>}
                  </div>
                  <div className="tn-root-path tn-truncate" title={root}>
                    {compactPath(root)}
                  </div>
                  <div className="tn-root-actions">
                    <button
                      type="button"
                      className="tn-mini-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenRootGit(root);
                      }}
                    >
                      Git 与终端
                    </button>
                    <button
                      type="button"
                      className="tn-mini-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenPath(root);
                      }}
                    >
                      <ExternalIcon size={11} />
                      <span>打开</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};

function compactPath(fullPath: string): string {
  const parts = fullPath.split('/').filter(Boolean);
  if (parts.length <= 3) {
    return fullPath;
  }
  return `…/${parts.slice(-3).join('/')}`;
}
