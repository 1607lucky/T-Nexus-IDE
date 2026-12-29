export type ToolPhase = 'running' | 'done' | 'failed';

const VERBS: Record<string, [string, string, string]> = {
  read_file: ['Reading', 'Read', 'Read attempted'],
  edit_file: ['Editing', 'Edited', 'Edit attempted'],
  write_file: ['Writing', 'Wrote', 'Write attempted'],
  delete_file: ['Deleting', 'Deleted', 'Delete attempted'],
  rename_file: ['Renaming', 'Renamed', 'Rename attempted'],
  list_dir: ['Listing', 'Listed', 'List attempted'],
  grep_search: ['Grepping', 'Grepped', 'Grep attempted'],
  glob_file_search: ['Searching files', 'Searched files', 'Search files attempted'],
  search_codebase: ['Searching', 'Searched', 'Search attempted'],
  run_command: ['Running command', 'Ran command', 'Run command attempted'],
  run_background: ['Running command', 'Ran command', 'Run command attempted'],
  await_job: ['Waiting', 'Waited', 'Wait skipped'],
  write_job_stdin: ['Sending input', 'Sent input', 'Send input attempted'],
  stop_job: ['Stopping job', 'Stopped job', 'Stop job attempted'],
  web_search: ['Searching web', 'Searched web', 'Search web attempted'],
  web_fetch: ['Fetching', 'Fetched', 'Fetch attempted'],
  browser_navigate: ['Opening', 'Opened', 'Open attempted'],
  browser_snapshot: ['Capturing page', 'Captured page', 'Capture page attempted'],
  browser_click: ['Clicking', 'Clicked', 'Click attempted'],
  browser_type: ['Typing', 'Typed', 'Type attempted'],
  delegate_subagent: ['Working on task', 'Completed task', 'Work on task attempted'],
  ask_question: ['Asking', 'Asked', 'Ask attempted'],
  todo_write: ['Updating todos', 'Updated todos', 'Update todos attempted'],
  read_lints: ['Reading lints', 'Read lints', 'Read lints attempted'],
  generate_image: ['Generating image', 'Generated image', 'Generate image attempted'],
};

export function summarizeTool(name: string, args?: string, phase: ToolPhase = 'done'): string {
  const verb = name.startsWith('mcp__') ? mcpVerb(phase) : verbOf(name, phase);
  if (name.startsWith('mcp__')) {
    const label = name.replace(/^mcp__/, '').replace(/__/g, ' · ');
    return `${verb} ${label}`.trim();
  }
  const target = toolTarget(args);
  return target ? `${verb} ${target}` : verb;
}

export function toolTarget(args?: string): string {
  const parsed = parseArgs(args);
  return (
    str(parsed.path) ||
    str(parsed.file_path) ||
    str(parsed.query) ||
    str(parsed.pattern) ||
    str(parsed.command) ||
    str(parsed.job_id) ||
    str(parsed.url) ||
    str(parsed.task)
  );
}

function verbOf(name: string, phase: ToolPhase): string {
  const triple = VERBS[name];
  if (!triple) {
    return name;
  }
  if (phase === 'running') {
    return triple[0];
  }
  if (phase === 'failed') {
    return triple[2];
  }
  return triple[1];
}

function mcpVerb(phase: ToolPhase): string {
  if (phase === 'running') {
    return 'Running MCP';
  }
  if (phase === 'failed') {
    return 'Run MCP attempted';
  }
  return 'Ran MCP';
}

export function toolFilePath(args?: string): string | undefined {
  const parsed = parseArgs(args);
  return str(parsed.path) || str(parsed.file_path) || undefined;
}

function parseArgs(args?: string): Record<string, unknown> {
  if (!args) {
    return {};
  }
  try {
    return JSON.parse(args) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
