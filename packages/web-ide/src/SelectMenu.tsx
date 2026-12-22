import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDownIcon } from './Icons';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
}

interface MenuPos {
  left: number;
  top?: number;
  bottom?: number;
  width: number;
  flip: boolean;
}

export function SelectMenu<T extends string = string>(props: {
  id?: string;
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  className?: string;
  ariaLabel?: string;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [pos, setPos] = useState<MenuPos | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const showSearch = props.options.length > 10;

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) {
      setPos(null);
      return;
    }
    const updatePos = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) {
        return;
      }
      const spaceBelow = window.innerHeight - rect.bottom;
      const estimatedHeight = Math.min(280, props.options.length * 32 + (showSearch ? 48 : 12));
      const flip = spaceBelow < estimatedHeight && rect.top > spaceBelow;
      const width = Math.max(rect.width, 160);
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      setPos(
        flip
          ? { left, bottom: window.innerHeight - rect.top + 4, width, flip: true }
          : { left, top: rect.bottom + 4, width, flip: false }
      );
    };
    updatePos();
    window.addEventListener('resize', updatePos);
    window.addEventListener('scroll', updatePos, true);
    return () => {
      window.removeEventListener('resize', updatePos);
      window.removeEventListener('scroll', updatePos, true);
    };
  }, [open, props.options.length, showSearch]);

  useEffect(() => {
    if (!open) {
      if (query) {
        setQuery('');
      }
      return;
    }
    if (showSearch) {
      searchRef.current?.focus();
    }
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        wrapRef.current &&
        !wrapRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, showSearch, query]);

  const current = props.options.find((o) => o.value === props.value);
  const needle = query.trim().toLowerCase();
  const filtered = needle
    ? props.options.filter(
        (o) => o.label.toLowerCase().includes(needle) || o.value.toLowerCase().includes(needle)
      )
    : props.options;

  const menu =
    open && pos
      ? createPortal(
          <div
            ref={menuRef}
            className={`tn-select-menu${pos.flip ? ' flip' : ''}`}
            role="listbox"
            style={{
              left: pos.left,
              top: pos.top,
              bottom: pos.bottom,
              width: pos.width,
            }}
          >
            {showSearch && (
              <div className="tn-select-search-wrap">
                <input
                  ref={searchRef}
                  type="text"
                  className="tn-select-search"
                  value={query}
                  placeholder="搜索…"
                  aria-label="搜索选项"
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) {
                      return;
                    }
                    if (e.key === 'Enter' && filtered.length > 0) {
                      e.preventDefault();
                      props.onChange(filtered[0].value);
                      setOpen(false);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setOpen(false);
                    }
                  }}
                />
              </div>
            )}
            <div className="tn-select-list">
              {filtered.length === 0 ? (
                <div className="tn-select-empty">无匹配项</div>
              ) : (
                filtered.map((opt) => {
                  const active = opt.value === props.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`tn-select-option${active ? ' active' : ''}`}
                      onClick={() => {
                        props.onChange(opt.value);
                        setOpen(false);
                      }}
                    >
                      <span className="tn-select-option-label">
                        {opt.icon && <span className="tn-select-icon">{opt.icon}</span>}
                        <span>{opt.label}</span>
                      </span>
                      {active && <span className="tn-select-check">✓</span>}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div className={`tn-select-wrap${props.className ? ` ${props.className}` : ''}`} ref={wrapRef}>
      <button
        ref={triggerRef}
        id={props.id}
        type="button"
        className={`tn-select-trigger${open ? ' open' : ''}`}
        aria-label={props.ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="tn-select-value">
          {current?.icon && <span className="tn-select-icon">{current.icon}</span>}
          <span>{current?.label ?? props.value}</span>
        </span>
        <span className="tn-select-caret" aria-hidden="true">
          <ChevronDownIcon size={12} />
        </span>
      </button>
      {menu}
    </div>
  );
}
