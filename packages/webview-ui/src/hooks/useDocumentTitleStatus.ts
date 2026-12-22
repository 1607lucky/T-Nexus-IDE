import { useEffect, useRef } from 'react';
import { UiLanguage } from '../i18n';

const BASE_TITLE = 'T-Nexus IDE';

/**
 * Reflects live agent status (pending approval, running, completed while in
 * background) in `document.title` so users working in other browser tabs or
 * apps immediately notice when input is needed or a long run finishes.
 */
export function useDocumentTitleStatus(opts: {
  busy: boolean;
  pendingApprovals: number;
  pendingQuestions?: number;
  language: UiLanguage;
}): void {
  const prevBusyRef = useRef(opts.busy);
  const doneFlashRef = useRef(false);

  useEffect(() => {
    const wasBusy = prevBusyRef.current;
    prevBusyRef.current = opts.busy;
    if (wasBusy && !opts.busy && document.hidden) {
      doneFlashRef.current = true;
    } else if (opts.busy) {
      doneFlashRef.current = false;
    }

    const applyTitle = () => {
      const en = opts.language === 'en';
      if (opts.pendingApprovals > 0) {
        document.title = `${en ? '[Approval]' : '[待审批]'} ${BASE_TITLE}`;
      } else if ((opts.pendingQuestions ?? 0) > 0) {
        document.title = `${en ? '[Question]' : '[待选择]'} ${BASE_TITLE}`;
      } else if (opts.busy) {
        document.title = `● ${en ? 'Running' : '运行中'} · ${BASE_TITLE}`;
      } else if (doneFlashRef.current) {
        document.title = `✓ ${en ? 'Done' : '已完成'} · ${BASE_TITLE}`;
      } else {
        document.title = BASE_TITLE;
      }
    };

    applyTitle();
    const onVisible = () => {
      if (!document.hidden && doneFlashRef.current) {
        doneFlashRef.current = false;
        applyTitle();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [opts.busy, opts.pendingApprovals, opts.pendingQuestions, opts.language]);
}
