import { ChatMessage } from './types';

export function messageFindText(message: ChatMessage): string {
  const tools = (message.tools || []).flatMap((tool) => [
    tool.toolName,
    tool.arguments,
    tool.output,
  ]);
  const approvals = (message.approvals || []).map((item) => item.command);
  const blocks = (message.blocks || []).map((block) =>
    block.kind === 'thinking' || block.kind === 'text' ? block.text : ''
  );
  return [message.content, message.reasoning, message.error, ...tools, ...approvals, ...blocks]
    .filter((part): part is string => Boolean(part))
    .join('\n');
}

export function messageMatchesFind(message: ChatMessage, query: string): boolean {
  return messageFindText(message).toLowerCase().includes(query.toLowerCase());
}
