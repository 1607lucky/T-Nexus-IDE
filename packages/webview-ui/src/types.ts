export interface ToolTrace {
  toolName: string;
  toolCallId?: string;
  arguments?: string;
  output?: string;
  success?: boolean;
  startedAt?: number;
  endedAt?: number;
}

export type TimelineBlock =
  | { kind: 'thinking'; text: string; startedAt: number; endedAt?: number }
  | { kind: 'text'; text: string }
  | { kind: 'tool'; toolCallId: string }
  | { kind: 'approval'; approvalId: string }
  | { kind: 'subagent'; name: string; detail: string }
  | { kind: 'question'; questionId: string }
  | { kind: 'todos' }
  | { kind: 'plan' }
  | { kind: 'checkpoint'; checkpointId: string };

export interface CheckpointBadge {
  checkpointId: string;
  summary: string;
  filePath?: string;
  action?: string;
  insertions?: number;
  deletions?: number;
  restored?: boolean;
  kept?: boolean;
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
    | 'image'
    | 'folder'
    | 'web'
    | 'pastChat'
    | 'browser'
    | 'codebase'
    | 'blame';
  filePath: string;
  languageId?: string;
  startLine?: number;
  endLine?: number;
  content?: string;
  dataUrl?: string;
}

export interface PendingApproval {
  approvalId: string;
  toolCallId?: string;
  command: string;
  dangerous: boolean;
  cwd?: string;
  summary?: string;
  preview?: string;
  riskReason?: string;
  suggestManaged?: boolean;
  decision?: 'approved' | 'rejected';
  output?: string;
}

export interface PendingQuestion {
  questionId: string;
  prompt: string;
  options: string[];
  answer?: string;
}

export interface TodoView {
  id: string;
  content: string;
  status: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  reasoningStartedAt?: number;
  reasoningEndedAt?: number;
  startedAt?: number;
  finishedAt?: number;
  durationMs?: number;
  lastActivityAt?: number;
  /** Current non-terminal phase (e.g. "compacting") while streaming. */
  phase?: string;
  streaming?: boolean;
  error?: string;
  tools?: ToolTrace[];
  checkpoints?: CheckpointBadge[];
  approvals?: PendingApproval[];
  questions?: PendingQuestion[];
  todos?: TodoView[];
  attachments?: ContextAttachment[];
  images?: string[];
  planMarkdown?: string;
  usage?: { promptTokens: number; completionTokens: number };
  stepLimit?: number;
  sources?: string[];
  blocks?: TimelineBlock[];
}

export type SessionMode = 'agent' | 'ask' | 'plan' | 'debug' | 'manual' | 'chat' | 'custom';
export type PermissionMode = 'ask' | 'auto' | 'always';

export interface SessionTarget {
  kind: 'project' | 'workspace';
  name: string;
  path: string;
}

export interface SavedSessionSummary {
  id: string;
  title: string;
  mode: SessionMode;
  updatedAt: number;
  messageCount: number;
  pinned?: boolean;
  preview?: string;
  target?: SessionTarget;
}

export interface SavedSession {
  id: string;
  title: string;
  mode: SessionMode;
  updatedAt: number;
  messages: ChatMessage[];
  pinned?: boolean;
  model?: string;
  target?: SessionTarget;
  permissionMode?: PermissionMode;
}

export interface SlashCommandItem {
  name: string;
  description: string;
  template: string;
}

export interface QueuedPrompt {
  text: string;
  attachments: ContextAttachment[];
  mode: SessionMode;
}

export interface OpenChatTab {
  id: string;
  title: string;
  mode: SessionMode;
  messages: ChatMessage[];
  attachments: ContextAttachment[];
  busy?: boolean;
  activeRequestId?: string | null;
  unread?: boolean;
  target?: SessionTarget;
  permissionMode?: PermissionMode;
}

export interface ContextCategory {
  label: string;
  tokens: number;
}

export interface ContextReport {
  max_tokens: number;
  used_tokens: number;
  categories: ContextCategory[];
}

export interface ChatStateSnapshot {
  sessionId: string;
  title: string;
  mode: SessionMode;
  busy: boolean;
  messageCount: number;
  tabs: OpenChatTab[];
  sessions: SavedSessionSummary[];
  target?: SessionTarget;
  checkpoints: CheckpointBadge[];
  todos: TodoView[];
  indexing: boolean;
  indexLabel: string;
  activeModel: string;
  tabsReady?: boolean;
}
