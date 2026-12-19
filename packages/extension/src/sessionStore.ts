import * as vscode from 'vscode';

const STORAGE_KEY = 'tnexus.savedSessions.v1';
const MAX_SESSIONS = 30;

export interface SavedSession {
  id: string;
  title: string;
  mode: 'agent' | 'plan' | 'debug' | 'chat';
  updatedAt: number;
  messages: unknown[];
}

export interface SavedSessionSummary {
  id: string;
  title: string;
  mode: 'agent' | 'plan' | 'debug' | 'chat';
  updatedAt: number;
  messageCount: number;
}

export class SessionStore {
  constructor(private readonly state: vscode.Memento) {}

  public listSummaries(): SavedSessionSummary[] {
    return this.readAll()
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((s) => ({
        id: s.id,
        title: s.title,
        mode: s.mode,
        updatedAt: s.updatedAt,
        messageCount: s.messages.length,
      }));
  }

  public get(sessionId: string): SavedSession | undefined {
    return this.readAll().find((s) => s.id === sessionId);
  }

  public async save(session: SavedSession): Promise<SavedSessionSummary[]> {
    const all = this.readAll().filter((s) => s.id !== session.id);
    all.unshift(session);
    const trimmed = all.slice(0, MAX_SESSIONS);
    await this.state.update(STORAGE_KEY, trimmed);
    return this.listSummaries();
  }

  public async delete(sessionId: string): Promise<SavedSessionSummary[]> {
    const next = this.readAll().filter((s) => s.id !== sessionId);
    await this.state.update(STORAGE_KEY, next);
    return this.listSummaries();
  }

  private readAll(): SavedSession[] {
    return this.state.get<SavedSession[]>(STORAGE_KEY, []);
  }

  public async handleWebviewMessage(
    webview: vscode.Webview,
    type: string,
    payload?: { sessionId?: string; session?: SavedSession }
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
    if (type === 'sessions/delete' && payload?.sessionId) {
      const sessions = await this.delete(payload.sessionId);
      webview.postMessage({ type: 'sessions/listResult', payload: { sessions } });
      return true;
    }
    return false;
  }
}
