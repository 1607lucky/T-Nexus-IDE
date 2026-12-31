import type { IndexStats } from '@t-nexus/shared-protocol';
import { createMessageId } from '../ids';
import type { ChatMessage } from '../types';

export type IndexStatusPayload = Partial<IndexStats> & { error?: string; indexed?: boolean };

export function formatIndexStatus(payload: IndexStatusPayload): string {
  if (payload?.error) {
    return `Index error: ${payload.error}`;
  }
  if (payload?.indexed === false) {
    return '';
  }
  if (payload.total_files === undefined) {
    return '';
  }
  const elapsed = payload.elapsed_ms && payload.elapsed_ms > 0 ? ` · ${payload.elapsed_ms}ms` : '';
  return `${payload.total_files} files · ${payload.total_chunks ?? 0} chunks${elapsed}`;
}

export function formatSessionMarkdown(messages: ChatMessage[]): string {
  return messages
    .map((m) => {
      const heading = m.role === 'user' ? '## User' : '## T-Nexus IDE';
      const body = m.content.trim() || (m.error ? `Error: ${m.error}` : '');
      return `${heading}\n\n${body}`;
    })
    .join('\n\n---\n\n');
}

export function buildCompactedMessages(
  messages: ChatMessage[],
  modelSummary?: string
): ChatMessage[] {
  if (messages.length < 2) {
    return messages;
  }
  const firstUser = messages.find((m) => m.role === 'user');
  const older = messages.length >= 4 ? messages.slice(0, -2) : messages;
  const recent =
    messages.length >= 4
      ? messages.slice(-2).map((m) =>
          m.role === 'assistant'
            ? {
                ...m,
                tools: undefined,
                reasoning: undefined,
                blocks: m.blocks?.filter((b) => b.kind === 'text'),
              }
            : m
        )
      : [];
  const summary: ChatMessage = {
    id: createMessageId(),
    role: 'assistant',
    content:
      modelSummary ||
      `**Compacted earlier context (${older.length} messages):**\n${older
        .filter((m) => m.content.trim().length > 0)
        .map((m) => `- **${m.role}**: ${m.content.replace(/\s+/g, ' ').trim().slice(0, 180)}`)
        .join('\n')}`,
  };
  const leadUser: ChatMessage = firstUser
    ? {
        id: firstUser.id,
        role: 'user',
        content: firstUser.content.slice(0, 2_000),
      }
    : {
        id: createMessageId(),
        role: 'user',
        content: 'Continue from the compacted conversation summary below.',
      };
  return [leadUser, summary, ...recent];
}

export function markApprovalDecision(
  messages: ChatMessage[],
  approvalId: string,
  approved: boolean
): ChatMessage[] {
  const decision = approved ? 'approved' : 'rejected';
  return messages.map((m) => ({
    ...m,
    approvals: m.approvals?.map((a) => (a.approvalId === approvalId ? { ...a, decision } : a)),
  }));
}

export function markCheckpointRestored(messages: ChatMessage[], restoredId: string): ChatMessage[] {
  return messages.map((m) => {
    if (!m.checkpoints) {
      return m;
    }
    const idx = m.checkpoints.findIndex((cp) => cp.checkpointId === restoredId);
    if (idx < 0) {
      return m;
    }
    const targetPath = m.checkpoints[idx].filePath;
    return {
      ...m,
      checkpoints: m.checkpoints.map((cp, i) =>
        cp.checkpointId === restoredId || (targetPath && i >= idx && cp.filePath === targetPath)
          ? { ...cp, restored: true }
          : cp
      ),
    };
  });
}
