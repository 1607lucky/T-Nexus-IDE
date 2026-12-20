import React, { useCallback, useState } from 'react';
import { CheckIcon, CloseIcon } from './Icons';

export interface ToastItem {
  id: number;
  kind: 'info' | 'success' | 'error';
  message: string;
}

export function useToasts() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (message: string, kind: ToastItem['kind'] = 'info') => {
      const id = Date.now() + Math.floor(Math.random() * 1000);
      setToasts((prev) => [...prev.slice(-3), { id, kind, message }]);
      window.setTimeout(() => dismiss(id), 3200);
    },
    [dismiss]
  );

  return { toasts, push, dismiss };
}

export const ToastStack: React.FC<{
  items: ToastItem[];
  onDismiss: (id: number) => void;
}> = ({ items, onDismiss }) => {
  if (items.length === 0) {
    return null;
  }
  return (
    <div className="tn-toast-stack" role="status" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className={`tn-toast tn-toast-${item.kind}`}>
          <span className="tn-toast-icon">
            {item.kind === 'error' ? <CloseIcon size={13} /> : <CheckIcon size={13} />}
          </span>
          <span className="tn-toast-msg">{item.message}</span>
          <button
            type="button"
            className="tn-icon-ghost"
            aria-label="关闭提示"
            onClick={() => onDismiss(item.id)}
          >
            <CloseIcon size={12} />
          </button>
        </div>
      ))}
    </div>
  );
};
