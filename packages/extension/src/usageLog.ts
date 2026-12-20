import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export function recordUsage(kind: string, promptTokens: number, completionTokens: number): void {
  const dir = path.join(os.homedir(), '.t-nexus');
  fs.mkdirSync(dir, { recursive: true });
  const line = JSON.stringify({
    at: new Date().toISOString(),
    kind,
    promptTokens,
    completionTokens,
  });
  fs.appendFileSync(path.join(dir, 'usage.jsonl'), `${line}\n`);
}

export function readUsageSummary(): string {
  const file = path.join(os.homedir(), '.t-nexus', 'usage.jsonl');
  if (!fs.existsSync(file)) {
    return 'No local usage records yet.';
  }
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
  let prompt = 0;
  let completion = 0;
  for (const line of lines.slice(-500)) {
    try {
      const row = JSON.parse(line) as { promptTokens?: number; completionTokens?: number };
      prompt += Number(row.promptTokens || 0);
      completion += Number(row.completionTokens || 0);
    } catch {
      // skip malformed usage rows
    }
  }
  return `Local usage (last ${Math.min(lines.length, 500)} records): prompt ${prompt}, completion ${completion}.`;
}
