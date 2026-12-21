import React, { useState } from 'react';
import { ContextReportPopover } from './ContextReportPopover';

export const useContextPopover = (conversationTokens: number, contextWindow?: number | null) => {
  const [open, setOpen] = useState(false);
  return {
    open,
    toggle: () => setOpen((prev) => !prev),
    close: () => setOpen(false),
    node: (
      <ContextReportPopover
        open={open}
        conversationTokens={conversationTokens}
        contextWindow={contextWindow}
        onClose={() => setOpen(false)}
      />
    ),
  };
};
