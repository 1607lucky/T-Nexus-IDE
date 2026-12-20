import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export interface RuleItem {
  name: string;
  enabled: boolean;
}

export function globalTnexusPath(...parts: string[]): string {
  return path.join(os.homedir(), '.t-nexus', ...parts);
}

export function readTextFile(file: string, max = 12_000): string {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').slice(0, max) : '';
}

export function writeTextFile(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

export function listGlobalRules(): RuleItem[] {
  const dir = globalTnexusPath('rules');
  if (!fs.existsSync(dir)) {
    return [];
  }
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.md') || f.endsWith('.mdc') || f.endsWith('.txt'))
    .map((name) => {
      const body = readTextFile(path.join(dir, name), 4000);
      const enabled = !/enabled:\s*false/i.test(body);
      return { name, enabled };
    });
}

export function setRuleEnabled(name: string, enabled: boolean): void {
  const file = globalTnexusPath('rules', name);
  if (!fs.existsSync(file) || name.includes('..')) {
    return;
  }
  let body = fs.readFileSync(file, 'utf8');
  if (/^---[\s\S]*?enabled:\s*(true|false)/m.test(body)) {
    body = body.replace(/enabled:\s*(true|false)/i, `enabled: ${enabled}`);
  } else if (body.trimStart().startsWith('---')) {
    body = body.replace('---', `---\nenabled: ${enabled}`);
  } else {
    body = `---\nenabled: ${enabled}\n---\n\n${body}`;
  }
  fs.writeFileSync(file, body, 'utf8');
}

export function readMcpFile(): {
  mcpServers?: Record<string, { disabled?: boolean; disabledTools?: string[] }>;
} {
  const file = globalTnexusPath('mcp.json');
  if (!fs.existsSync(file)) {
    return { mcpServers: {} };
  }
  return JSON.parse(fs.readFileSync(file, 'utf8')) as {
    mcpServers?: Record<string, { disabled?: boolean; disabledTools?: string[] }>;
  };
}

export function writeMcpFile(parsed: unknown): void {
  writeTextFile(globalTnexusPath('mcp.json'), `${JSON.stringify(parsed, null, 2)}\n`);
}

export function toggleMcpServer(name: string, enabled: boolean): void {
  const parsed = readMcpFile();
  const server = parsed.mcpServers?.[name];
  if (!server) {
    return;
  }
  server.disabled = !enabled;
  writeMcpFile(parsed);
}

export function toggleMcpTool(serverName: string, tool: string, enabled: boolean): void {
  const parsed = readMcpFile();
  const server = parsed.mcpServers?.[serverName];
  if (!server || !tool) {
    return;
  }
  const current = new Set(server.disabledTools ?? []);
  if (enabled) {
    current.delete(tool);
  } else {
    current.add(tool);
  }
  server.disabledTools = Array.from(current);
  writeMcpFile(parsed);
}
