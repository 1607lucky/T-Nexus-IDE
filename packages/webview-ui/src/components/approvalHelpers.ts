export const MANAGED_RETRY_REASON =
  '用户要求改用托管方式执行：请调用 run_background（或移除 &、nohup、setsid、disown、subprocess.Popen、start_new_session，改为可托管的前台常驻命令）重新发起，不要重复原脱离命令。';

export type ApprovalKind = 'command' | 'write' | 'mcp';

export function approvalKind(command: string): ApprovalKind {
  if (command.startsWith('write:')) {
    return 'write';
  }
  if (command.startsWith('mcp:')) {
    return 'mcp';
  }
  return 'command';
}

export function kindBadge(kind: ApprovalKind): string {
  if (kind === 'write') {
    return '文件修改';
  }
  if (kind === 'mcp') {
    return 'MCP 工具';
  }
  return '终端命令';
}

export function displayCommand(command: string): string {
  if (command.startsWith('write:')) {
    const parts = command.split(':');
    return `${parts[1] || 'write'} ${parts.slice(2).join(':')}`;
  }
  if (command.startsWith('mcp:')) {
    const raw = command.slice(4);
    const match = /^mcp__([^_]+(?:_[^_]+)*)__(.+)$/.exec(raw);
    return match ? `${match[1]} / ${match[2]}` : raw;
  }
  return command;
}

export function fallbackSummary(kind: ApprovalKind, command: string): string {
  if (kind === 'write') {
    return `修改本地文件：${displayCommand(command)}`;
  }
  if (kind === 'mcp') {
    return `调用外部 MCP 工具：${displayCommand(command)}`;
  }
  return '在终端中执行以下 Shell 命令';
}

export function cardTitle(
  kind: ApprovalKind,
  decided: boolean,
  ran: boolean,
  t: (key: 'cmdReview' | 'cmdRan' | 'cmdSkipped' | 'writeReview' | 'mcpReview') => string
): string {
  if (kind === 'write') {
    return decided ? (ran ? '已允许修改' : '已拒绝修改') : t('writeReview');
  }
  if (kind === 'mcp') {
    return decided ? (ran ? '已运行 MCP' : '已拒绝 MCP') : t('mcpReview');
  }
  return decided ? (ran ? t('cmdRan') : t('cmdSkipped')) : t('cmdReview');
}
