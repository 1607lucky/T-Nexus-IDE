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

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  streaming?: boolean;
  error?: string;
  tools?: ToolTrace[];
  checkpoints?: CheckpointBadge[];
}

export type SessionMode = 'agent' | 'chat';
