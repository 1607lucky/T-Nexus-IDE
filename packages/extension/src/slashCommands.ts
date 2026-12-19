import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export interface SlashCommandItem {
  name: string;
  description: string;
  template: string;
}

const BUILTIN_COMMANDS: SlashCommandItem[] = [
  {
    name: 'review',
    description: 'Review code changes for bugs, security & modularity',
    template:
      'Review the attached code or recent git changes for bugs, edge cases, security risks, and modularity issues. List concrete fixes.',
  },
  {
    name: 'test',
    description: 'Write deterministic unit tests for the target code',
    template:
      'Write concise, deterministic unit tests covering normal paths and edge cases for the attached code or file.',
  },
  {
    name: 'fix',
    description: 'Diagnose and fix errors or failing tests',
    template:
      'Inspect the attached diagnostics/code, identify the root cause, and apply a clean minimal fix.',
  },
  {
    name: 'explain',
    description: 'Explain architecture and control flow concisely',
    template: 'Explain how this code works, its key invariants, and data flow concisely.',
  },
];

export function listSlashCommands(workspaceRoot: string | null, query: string): SlashCommandItem[] {
  const all = [...BUILTIN_COMMANDS];

  const dirs = [path.join(os.homedir(), '.t-nexus', 'commands')];
  if (workspaceRoot) {
    dirs.push(path.join(workspaceRoot, '.t-nexus', 'commands'));
  }

  for (const dir of dirs) {
    if (!fs.existsSync(dir)) {
      continue;
    }
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.md'))
      .sort();
    for (const file of files) {
      const name = file.slice(0, -3);
      const content = fs.readFileSync(path.join(dir, file), 'utf8').trim();
      if (!content) {
        continue;
      }
      const firstLine = content
        .split('\n')[0]
        .replace(/^#+\s*/, '')
        .slice(0, 60);
      all.push({ name, description: firstLine || `Custom command /${name}`, template: content });
    }
  }

  const needle = query.trim().toLowerCase();
  return needle
    ? all.filter(
        (c) => c.name.toLowerCase().includes(needle) || c.description.toLowerCase().includes(needle)
      )
    : all;
}
