const MENTION_RE = /(?:^|\s)@([^\s@]+)/g;

export function extractTypedMentions(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(MENTION_RE)) {
    const token = match[1]?.replace(/[.,;:]+$/, '');
    if (token && !found.includes(token)) {
      found.push(token);
    }
  }
  return found;
}

export function mentionKind(token: string): string {
  const map: Record<string, string> = {
    diagnostics: 'diagnostics',
    errors: 'diagnostics',
    git: 'git',
    symbols: 'symbols',
    code: 'symbols',
    rules: 'rules',
    terminal: 'terminal',
    terminals: 'terminal',
    web: 'web',
    browser: 'browser',
    codebase: 'codebase',
    past: 'past:recent',
    chats: 'past:recent',
    blame: 'blame',
    commit: 'git:commit',
    branch: 'git:branch',
  };
  return map[token.toLowerCase()] ?? token;
}
