import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SlashCommandItem } from './slashCommands';

const SKILL_ROOTS = ['.cursor/skills', '.agents/skills', '.claude/skills', '.codex/skills'];
const SKIP = new Set(['node_modules', 'target', 'dist', 'out', '.git', '.t-nexus']);

export function listSkillCommands(workspaceRoot: string | null): SlashCommandItem[] {
  const roots = [
    path.join(os.homedir(), '.t-nexus', 'skills'),
    path.join(os.homedir(), '.cursor', 'skills'),
    path.join(os.homedir(), '.agents', 'skills'),
    path.join(os.homedir(), '.claude', 'skills'),
    path.join(os.homedir(), '.codex', 'skills'),
  ];
  if (workspaceRoot) {
    for (const rel of SKILL_ROOTS) {
      roots.push(path.join(workspaceRoot, rel));
    }
    roots.push(path.join(workspaceRoot, '.t-nexus', 'skills'));
    collectNestedSkillRoots(workspaceRoot, 0, roots);
  }
  const items: SlashCommandItem[] = [];
  const seen = new Set<string>();
  for (const root of roots) {
    collectSkills(root, items, seen, 0);
  }
  return items;
}

function collectNestedSkillRoots(dir: string, depth: number, roots: string[]): void {
  if (depth > 5 || !fs.existsSync(dir)) {
    return;
  }
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    console.debug('[T-Nexus IDE] Nested skill walk skipped:', dir, err);
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || SKIP.has(entry.name)) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.name === '.cursor' || entry.name === '.agents') {
      roots.push(path.join(full, 'skills'));
      continue;
    }
    if (entry.name.startsWith('.')) {
      continue;
    }
    collectNestedSkillRoots(full, depth + 1, roots);
  }
}

function collectSkills(
  dir: string,
  items: SlashCommandItem[],
  seen: Set<string>,
  depth: number
): void {
  if (depth > 4 || !fs.existsSync(dir)) {
    return;
  }
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    console.debug('[T-Nexus IDE] Skill dir skipped:', dir, err);
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const skillFile = path.join(full, 'SKILL.md');
      if (fs.existsSync(skillFile)) {
        pushSkill(full, skillFile, items, seen);
      } else {
        collectSkills(full, items, seen, depth + 1);
      }
    }
  }
}

function pushSkill(
  dir: string,
  skillFile: string,
  items: SlashCommandItem[],
  seen: Set<string>
): void {
  const name = path.basename(dir);
  if (!name || seen.has(name) || name.includes('..')) {
    return;
  }
  const content = fs.readFileSync(skillFile, 'utf8').trim();
  if (!content) {
    return;
  }
  seen.add(name);
  const first =
    content
      .split('\n')[0]
      ?.replace(/^#+\s*/, '')
      .slice(0, 60) || name;
  items.push({
    name,
    description: `Skill · ${first}`,
    template: `/${name} $ARGUMENTS`.trim(),
  });
}
