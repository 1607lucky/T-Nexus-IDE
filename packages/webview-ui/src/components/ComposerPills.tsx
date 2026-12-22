import React, { useEffect, useRef, useState } from 'react';
import { fuzzyScore } from '../fuzzyMatch';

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
  icon?: React.ReactNode;
  hideCaret?: boolean;
  title?: string;
  forceOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  disabled?: boolean;
  disabledTitle?: string;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const showSearch = props.options.length > 10;

  useEffect(() => {
    if (props.disabled) {
      setOpen(false);
      setQuery('');
    } else if (props.forceOpen) {
      setOpen(true);
    }
  }, [props.disabled, props.forceOpen]);

  useEffect(() => {
    if (open && showSearch) {
      searchRef.current?.focus();
    }
    if (!open && query) {
      setQuery('');
    }
  }, [open, showSearch, query]);

  const close = () => {
    setOpen(false);
    setQuery('');
    props.onOpenChange?.(false);
  };
  useDismiss(open, wrapRef, close);

  const needle = query.trim();
  const filtered = needle
    ? props.options
        .map((opt, idx) => {
          const score = Math.max(
            fuzzyScore(opt.label, needle),
            fuzzyScore(opt.value, needle),
            opt.desc ? fuzzyScore(opt.desc, needle) : -1
          );
          return { opt, score, idx };
        })
        .filter((item) => item.score >= 0)
        .sort((a, b) => b.score - a.score || a.idx - b.idx)
        .map((item) => item.opt)
    : props.options;

  const iconOnly = Boolean(props.icon && !props.label);
  const wrapTitle = props.disabled ? props.disabledTitle : props.title;

  return (
    <div
      className={`tnexus-pill-wrap${props.disabled && props.disabledTitle ? ' has-disabled-tip' : ''}`}
      ref={wrapRef}
      data-tooltip={props.disabled ? props.disabledTitle : undefined}
      title={wrapTitle}
    >
      <button
        type="button"
        disabled={props.disabled}
        className={`tnexus-pill${open ? ' open' : ''}${iconOnly ? ' icon-only' : ''}${props.className ? ` ${props.className}` : ''}`}
        onClick={() => {
          if (props.disabled) {
            return;
          }
          setOpen((prev) => {
            const next = !prev;
            props.onOpenChange?.(next);
            return next;
          });
        }}
        aria-label={!props.label ? wrapTitle : undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        {props.icon && <span className="tnexus-pill-icon">{props.icon}</span>}
        {props.label && <span className="tnexus-pill-label">{props.label}</span>}
        {!props.hideCaret && <span className="tnexus-pill-caret">▾</span>}
      </button>
      {open && !props.disabled && (
        <div className={`tnexus-pill-menu${showSearch ? ' searchable' : ''}`} role="listbox">
          {showSearch && (
            <div className="tnexus-pill-search-wrap">
              <input
                ref={searchRef}
                type="text"
                className="tnexus-pill-search"
                value={query}
                placeholder="搜索模型…"
                aria-label="搜索选项"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) {
                    return;
                  }
                  if (e.key === 'Enter' && filtered.length > 0) {
                    e.preventDefault();
                    props.onChange(filtered[0].value);
                    close();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    close();
                  }
                }}
              />
            </div>
          )}
          <div className="tnexus-pill-list">
            {filtered.length === 0 ? (
              <div className="tnexus-pill-empty">无匹配项</div>
            ) : (
              filtered.map((opt) => (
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
              ))
            )}
          </div>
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
