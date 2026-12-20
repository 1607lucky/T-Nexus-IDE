import * as vscode from 'vscode';

const STORAGE_KEY = 'tnexus.savedSessions.v1';
const TABS_KEY = 'tnexus.openTabs.v1';
const MAX_SESSIONS = 200;
const KEEP_KEY = 'tnexus.keptCheckpoints.v1';

export type SessionModeName = 'agent' | 'ask' | 'plan' | 'debug' | 'manual' | 'chat' | 'custom';

export interface SavedSession {
  id: string;
  title: string;
  mode: SessionModeName;
  updatedAt: number;
  messages: unknown[];
  pinned?: boolean;
}

export interface SavedSessionSummary {
  id: string;
  title: string;
  mode: SessionModeName;
  updatedAt: number;
  messageCount: number;
  pinned?: boolean;
  preview?: string;
}

export class SessionStore {
  constructor(private readonly state: vscode.Memento) {}

  public async keepCheckpoint(checkpointId: string): Promise<void> {
    const kept = this.state.get<string[]>(KEEP_KEY, []);
    if (!kept.includes(checkpointId)) {
      await this.state.update(KEEP_KEY, [...kept, checkpointId]);
    }
  }

  public keptCheckpoints(): string[] {
    return this.state.get<string[]>(KEEP_KEY, []);
  }

  public listSummaries(): SavedSessionSummary[] {
    return this.readAll()
      .sort(
        (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt - a.updatedAt
      )
      .map((s) => ({
        id: s.id,
        title: s.title,
        mode: s.mode,
        updatedAt: s.updatedAt,
        messageCount: s.messages.length,
        pinned: s.pinned,
        preview: previewOf(s.messages),
      }));
  }

  public get(sessionId: string): SavedSession | undefined {
    return this.readAll().find((s) => s.id === sessionId);
  }

  public recentPreview(): string {
    const latest = this.readAll().sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (!latest) {
      return 'No past chats.';
    }
    return `${latest.title}\n${previewOf(latest.messages)}`;
  }

  public mentionIds(): string[] {
    return this.listSummaries()
      .slice(0, 20)
      .map((s) => `past:${s.id}`);
  }

  public previewById(sessionId: string): string {
    const session = this.get(sessionId);
    if (!session) {
      return 'Past chat not found.';
    }
    return `${session.title}\n${previewOf(session.messages)}`;
  }

  public async save(session: SavedSession): Promise<SavedSessionSummary[]> {
    const all = this.readAll().filter((s) => s.id !== session.id);
    const previous = this.get(session.id);
    all.unshift({ ...session, pinned: session.pinned ?? previous?.pinned });
    await this.state.update(STORAGE_KEY, all.slice(0, MAX_SESSIONS));
    return this.listSummaries();
  }

  public async delete(sessionId: string): Promise<SavedSessionSummary[]> {
    await this.state.update(
      STORAGE_KEY,
      this.readAll().filter((s) => s.id !== sessionId)
    );
    return this.listSummaries();
  }

  public saveTabs(tabs: unknown, activeId?: string): Thenable<void> {
    return this.state.update(TABS_KEY, { tabs, activeId });
  }

  public loadTabs(): { tabs: unknown; activeId?: string } {
    return this.state.get(TABS_KEY, { tabs: [] });
  }

  private readAll(): SavedSession[] {
    return this.state.get<SavedSession[]>(STORAGE_KEY, []);
  }

  public async handleWebviewMessage(
    webview: vscode.Webview,
    type: string,
    payload?: {
      sessionId?: string;
      session?: SavedSession;
      title?: string;
      tabs?: unknown;
      activeId?: string;
    }
  ): Promise<boolean> {
    if (type === 'sessions/list') {
      webview.postMessage({
        type: 'sessions/listResult',
        payload: { sessions: this.listSummaries() },
      });
      return true;
    }
    if (type === 'sessions/save' && payload?.session) {
      const sessions = await this.save(payload.session);
      webview.postMessage({ type: 'sessions/listResult', payload: { sessions } });
      return true;
    }
    if (type === 'sessions/load' && payload?.sessionId) {
      const session = this.get(payload.sessionId);
      if (session) {
        webview.postMessage({ type: 'sessions/loaded', payload: { session } });
      }
      return true;
    }
    if (type === 'sessions/rename' && payload?.sessionId && payload.title) {
      const current = this.get(payload.sessionId);
      if (current) {
        const sessions = await this.save({
          ...current,
          title: payload.title,
          updatedAt: Date.now(),
        });
        webview.postMessage({ type: 'sessions/listResult', payload: { sessions } });
      }
      return true;
    }
    if (type === 'sessions/pin' && payload?.sessionId) {
      const current = this.get(payload.sessionId);
      if (current) {
        const sessions = await this.save({ ...current, pinned: !current.pinned });
        webview.postMessage({ type: 'sessions/listResult', payload: { sessions } });
      }
      return true;
    }
    if (type === 'sessions/delete' && payload?.sessionId) {
      const sessions = await this.delete(payload.sessionId);
      webview.postMessage({ type: 'sessions/listResult', payload: { sessions } });
      return true;
    }
    if (type === 'tabs/save') {
      await this.saveTabs(payload?.tabs ?? [], payload?.activeId);
      return true;
    }
    if (type === 'tabs/load') {
      webview.postMessage({ type: 'tabs/restored', payload: this.loadTabs() });
      return true;
    }
    return false;
  }
}

function previewOf(messages: unknown[]): string {
  return messages
    .map((m) =>
      typeof m === 'object' && m && 'content' in m
        ? String((m as { content?: string }).content ?? '')
        : ''
    )
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}
