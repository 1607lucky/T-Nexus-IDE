import { useEffect, useRef } from 'react';
import type { OpenChatTab } from '@chat/types';

export function useWorkbenchNotifications(tabs: OpenChatTab[]): void {
  const prevPendingRef = useRef(0);
  const prevBusyRef = useRef(false);

  useEffect(() => {
    const pendingApprovals = tabs.reduce(
      (sum, t) =>
        sum +
        t.messages.reduce(
          (acc, m) => acc + (m.approvals?.filter((a) => !a.decision).length ?? 0),
          0
        ),
      0
    );
    const pendingQuestions = tabs.reduce(
      (sum, t) =>
        sum +
        t.messages.reduce((acc, m) => acc + (m.questions?.filter((q) => !q.answer).length ?? 0), 0),
      0
    );
    const pendingCount = pendingApprovals + pendingQuestions;
    const anyBusy = tabs.some((t) => t.busy);
    if (pendingApprovals > 0) {
      document.title = `(${pendingApprovals} 待审批) T-Nexus AI`;
    } else if (pendingQuestions > 0) {
      document.title = `(${pendingQuestions} 待选择) T-Nexus AI`;
    } else if (anyBusy) {
      document.title = '● 运行中 · T-Nexus AI';
    } else {
      document.title = 'T-Nexus AI';
    }
    if (
      document.hidden &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      if (pendingCount > prevPendingRef.current) {
        const n = new Notification('T-Nexus AI · 需要确认', {
          body: `有 ${pendingCount} 项操作或选择等待你的确认`,
        });
        n.onclick = () => window.focus();
      } else if (prevBusyRef.current && !anyBusy) {
        const n = new Notification('T-Nexus AI · 任务已完成', {
          body: '后台会话已回复完毕，点击查看结果',
        });
        n.onclick = () => window.focus();
      }
    }
    prevPendingRef.current = pendingCount;
    prevBusyRef.current = anyBusy;
  }, [tabs]);
}
