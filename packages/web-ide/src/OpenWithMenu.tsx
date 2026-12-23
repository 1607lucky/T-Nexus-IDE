import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CustomEditor, pickNativeDialog } from './api';
import { EditorAppIcon, EXTERNAL_EDITOR_OPTIONS } from './EditorIcons';
import { CheckIcon, ChevronDownIcon, CloseIcon, ExternalIcon, PlusIcon } from './Icons';

interface OpenWithMenuProps {
  preferredEditor?: string;
  customEditors: CustomEditor[];
  variant?: 'header' | 'split-mini';
  onQuickOpen?: () => void;
  onOpen: (editor: string, label: string) => void;
  onSaveCustomEditors: (next: CustomEditor[]) => void;
}

function appNameFromPath(raw: string): string {
  const clean = raw.replace(/[\\/]+$/, '');
  const base = clean.split(/[\\/]/).pop() || clean;
  return base.replace(/\.(app|exe|cmd|bat)$/i, '') || base;
}

export function resolveEditorLabel(
  editor: string | undefined,
  customEditors: CustomEditor[]
): string {
  const key = (editor || '').trim();
  if (!key) {
    return '本地';
  }
  const builtIn = EXTERNAL_EDITOR_OPTIONS.find((item) => item.value === key);
  if (builtIn) {
    return builtIn.label;
  }
  const custom = customEditors.find((item) => item.command === key);
  if (custom) {
    return custom.name;
  }
  return appNameFromPath(key);
}

interface MenuPos {
  top?: number;
  bottom?: number;
  right: number;
}

export const OpenWithMenu: React.FC<OpenWithMenuProps> = ({
  preferredEditor,
  customEditors,
  variant = 'header',
  onQuickOpen,
  onOpen,
  onSaveCustomEditors,
}) => {
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [pos, setPos] = useState<MenuPos | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) {
      setPos(null);
      return;
    }
    const update = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) {
        return;
      }
      const right = Math.max(8, window.innerWidth - rect.right);
      const flipUp = rect.bottom + 240 > window.innerHeight && rect.top > 200;
      setPos(
        flipUp
          ? { bottom: window.innerHeight - rect.top + 5, right }
          : { top: rect.bottom + 5, right }
      );
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !triggerRef.current?.contains(target) &&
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
  }, [open]);

  const handlePickApp = async () => {
    if (picking) {
      return;
    }
    setPicking(true);
    setOpen(false);
    try {
      const res = await pickNativeDialog('app', '选择用于打开的应用');
      if (res.cancelled || !res.path) {
        return;
      }
      const command = res.path.trim();
      const name = appNameFromPath(command);
      const filtered = customEditors.filter((item) => item.command !== command);
      onSaveCustomEditors([...filtered, { name, command }]);
      onOpen(command, name);
    } finally {
      setPicking(false);
    }
  };

  const removeCustom = (cmd: string) => {
    onSaveCustomEditors(customEditors.filter((item) => item.command !== cmd));
  };

  const preferredLabel = resolveEditorLabel(preferredEditor, customEditors);

  const menu =
    open && pos
      ? createPortal(
          <div
            ref={menuRef}
            className="tn-select-menu tn-open-with-menu"
            role="menu"
            style={{
              top: pos.top,
              bottom: pos.bottom,
              right: pos.right,
              left: 'auto',
              width: 204,
            }}
          >
            <div className="tn-select-list">
              {EXTERNAL_EDITOR_OPTIONS.map((item) => {
                const active = preferredEditor === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    role="menuitem"
                    className={`tn-select-option${active ? ' selected' : ''}`}
                    onClick={() => {
                      setOpen(false);
                      onOpen(item.value, item.label);
                    }}
                  >
                    <span className="tn-select-option-label">
                      <span className="tn-select-icon">
                        <EditorAppIcon editor={item.value} size={14} />
                      </span>
                      <span>{item.label}</span>
                    </span>
                    {active && <CheckIcon size={12} className="tn-open-with-check" />}
                  </button>
                );
              })}

              {customEditors.length > 0 && <div className="tn-open-with-sep" />}

              {customEditors.map((item) => {
                const active = preferredEditor === item.command;
                return (
                  <div key={item.command} className="tn-open-with-custom-row">
                    <button
                      type="button"
                      role="menuitem"
                      className={`tn-select-option${active ? ' selected' : ''}`}
                      title={item.command}
                      onClick={() => {
                        setOpen(false);
                        onOpen(item.command, item.name);
                      }}
                    >
                      <span className="tn-select-option-label">
                        <span className="tn-select-icon">
                          <EditorAppIcon editor={item.command} size={14} />
                        </span>
                        <span>{item.name}</span>
                      </span>
                      {active && <CheckIcon size={12} className="tn-open-with-check" />}
                    </button>
                    <button
                      type="button"
                      className="tn-open-with-del"
                      aria-label={`移除 ${item.name}`}
                      title={`移除 ${item.name}`}
                      onClick={() => removeCustom(item.command)}
                    >
                      <CloseIcon size={11} />
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="tn-open-with-foot">
              <button
                type="button"
                className="tn-select-option tn-open-with-add"
                disabled={picking}
                onClick={() => void handlePickApp()}
              >
                <span className="tn-select-option-label">
                  <PlusIcon size={12} />
                  <span>{picking ? '选择中…' : '添加其他应用…'}</span>
                </span>
              </button>
            </div>
          </div>,
          document.body
        )
      : null;

  if (variant === 'split-mini') {
    return (
      <>
        <div className={`tn-open-split${open ? ' open' : ''}`}>
          <button
            type="button"
            className="tn-mini-btn tn-open-split-main"
            title={`使用 ${preferredLabel} 打开`}
            onClick={() =>
              onQuickOpen ? onQuickOpen() : onOpen(preferredEditor || 'open', preferredLabel)
            }
          >
            {preferredEditor ? (
              <EditorAppIcon editor={preferredEditor} size={11} />
            ) : (
              <ExternalIcon size={11} />
            )}
            <span>打开</span>
          </button>
          <button
            ref={triggerRef}
            type="button"
            className="tn-mini-btn tn-open-split-caret"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label="选择打开客户端"
            title={`切换打开客户端（当前：${preferredLabel}）`}
            onClick={() => setOpen((prev) => !prev)}
          >
            <ChevronDownIcon size={10} />
          </button>
        </div>
        {menu}
      </>
    );
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`tn-btn-subtle tn-open-with-btn${open ? ' open' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`选择打开方式（当前默认：${preferredLabel}）`}
        onClick={() => setOpen((prev) => !prev)}
      >
        <ExternalIcon size={13} />
        <span>打开</span>
        <ChevronDownIcon size={11} />
      </button>
      {menu}
    </>
  );
};
