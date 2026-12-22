import React from 'react';

export const ConnectionBanner: React.FC<{
  status: 'connected' | 'reconnecting';
  attempt: number;
  frontendOutdated: boolean;
  onRetry: () => void;
}> = ({ status, attempt, frontendOutdated, onRetry }) => {
  if (status === 'reconnecting') {
    return (
      <div className="tn-conn-banner reconnecting" role="status" aria-live="polite">
        <span className="tn-conn-dot" aria-hidden="true" />
        <span>与本地服务断开，正在重连{attempt > 1 ? `（第 ${attempt} 次）` : '…'}</span>
        <button type="button" className="tn-conn-action" onClick={onRetry}>
          立即重试
        </button>
      </div>
    );
  }
  if (frontendOutdated) {
    return (
      <div className="tn-conn-banner updated" role="status" aria-live="polite">
        <span className="tn-conn-dot" aria-hidden="true" />
        <span>本地服务已更新至新版本，刷新页面以加载最新界面</span>
        <button
          type="button"
          className="tn-conn-action primary"
          onClick={() => window.location.reload()}
        >
          立即刷新
        </button>
      </div>
    );
  }
  return null;
};
