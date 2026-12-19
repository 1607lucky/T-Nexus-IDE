export interface ToolTrace {
  toolName: string;
  arguments?: string;
  output?: string;
  success?: boolean;
}

export interface CheckpointBadge {
  checkpointId: string;
  summary: string;
  filePath?: string;
  restored?: boolean;
}

export interface ContextAttachment {
  id: string;
  kind:
    | 'snippet'
    | 'file'
    | 'diagnostics'
    | 'git'
    | 'symbols'
    | 'rules'
    | 'notepad'
    | 'doc'
    | 'terminal'
    | 'image';
  filePath: string;
  languageId?: string;
  startLine?: number;
  endLine?: number;
  content?: string;
  dataUrl?: string;
}

export interface PendingApproval {
  approvalId: string;
  command: string;
  dangerous: boolean;
  decision?: 'approved' | 'rejected';
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  streaming?: boolean;
  error?: string;
  tools?: ToolTrace[];
  checkpoints?: CheckpointBadge[];
  approvals?: PendingApproval[];
  attachments?: ContextAttachment[];
  images?: string[];
}

export type SessionMode = 'agent' | 'plan' | 'debug' | 'chat';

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

export interface SlashCommandItem {
  name: string;
  description: string;
  template: string;
}

export interface OpenChatTab {
  id: string;
  title: string;
  mode: SessionMode;
  messages: ChatMessage[];
  attachments: ContextAttachment[];
  busy?: boolean;
  activeRequestId?: string | null;
}
