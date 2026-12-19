export interface ToolTrace {
  toolName: string;
  arguments?: string;
  output?: string;
  success?: boolean;
}

export interface CheckpointBadge {
  checkpointId: string;
  summary: string;
  restored?: boolean;
}

export interface ContextAttachment {
  id: string;
  kind: 'snippet' | 'file';
  filePath: string;
  languageId?: string;
  startLine?: number;
  endLine?: number;
  content?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  streaming?: boolean;
  error?: string;
  tools?: ToolTrace[];
  checkpoints?: CheckpointBadge[];
  attachments?: ContextAttachment[];
}

export type SessionMode = 'agent' | 'chat';

export interface SavedSessionSummary {
  id: string;
  title: string;
  mode: SessionMode;
  updatedAt: number;
  messageCount: number;
}

export interface SavedSession {
  id: string;
  title: string;
  mode: SessionMode;
  updatedAt: number;
  messages: ChatMessage[];
}
