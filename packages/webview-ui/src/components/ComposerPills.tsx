import React, { useEffect, useRef, useState } from 'react';

export interface PillOption<T extends string> {
  value: T;
  label: string;
  desc?: string;
}

export function PillSelect<T extends string>(props: {
  value: T;
  label: string;
  options: PillOption<T>[];
  onChange: (value: T) => void;
  forceOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (props.forceOpen) {
      setOpen(true);
    }
  }, [props.forceOpen]);
  const close = () => {
    setOpen(false);
    props.onOpenChange?.(false);
  };
  useDismiss(open, wrapRef, close);
  return (
    <div className="tnexus-pill-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`tnexus-pill${open ? ' open' : ''}${props.className ? ` ${props.className}` : ''}`}
        onClick={() =>
          setOpen((prev) => {
            const next = !prev;
            props.onOpenChange?.(next);
            return next;
          })
        }
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="tnexus-pill-label">{props.label}</span>
        <span className="tnexus-pill-caret">▾</span>
      </button>
      {open && (
        <div className="tnexus-pill-menu" role="listbox">
          {props.options.map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="option"
              aria-selected={opt.value === props.value}
              className={`tnexus-pill-item${opt.value === props.value ? ' active' : ''}`}
              onClick={() => {
                props.onChange(opt.value);
                close();
              }}
            >
              <span className="tnexus-pill-item-label">{opt.label}</span>
              {opt.desc && <span className="tnexus-pill-item-desc">{opt.desc}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export const MoreMenu: React.FC<{
  title: string;
  activeDot?: boolean;
  children: React.ReactNode;
}> = ({ title, activeDot = false, children }) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  useDismiss(open, wrapRef, () => setOpen(false));
  return (
    <div className="tnexus-pill-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`tnexus-icon-btn tnexus-more-btn${open ? ' active' : ''}`}
        title={title}
        aria-label={title}
        onClick={() => setOpen((prev) => !prev)}
      >
        ···
        {activeDot && <span className="tnexus-more-dot" aria-hidden="true" />}
      </button>
      {open && <div className="tnexus-more-menu">{children}</div>}
    </div>
  );
};

function useDismiss(open: boolean, ref: React.RefObject<HTMLElement>, onClose: () => void): void {
  useEffect(() => {
    if (!open) {
      return;
    }
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, ref, onClose]);
}
