import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';

export function daemonPortFile(): string {
  return path.join(os.homedir(), '.t-nexus', 'daemon.port');
}

export function readDaemonPort(): number | undefined {
  try {
    const raw = fs.readFileSync(daemonPortFile(), 'utf8').trim();
    const port = Number(raw);
    return Number.isInteger(port) && port > 0 ? port : undefined;
  } catch {
    return undefined;
  }
}

export function connectDaemonSocket(port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port }, () => resolve(socket));
    socket.once('error', reject);
  });
}

export async function waitForDaemonPort(timeoutMs: number): Promise<number> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const port = readDaemonPort();
    if (port) {
      try {
        const socket = await connectDaemonSocket(port);
        socket.end();
        return port;
      } catch {
        await sleep(80);
        continue;
      }
    }
    await sleep(80);
  }
  throw new Error('Timed out waiting for daemon TCP port');
}

export function writeLastPrompt(prompt: string): void {
  const dir = path.join(os.homedir(), '.t-nexus');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'last-agent-run.json'),
    `${JSON.stringify({ prompt, at: Date.now() })}\n`
  );
}

export function readLastAgentDone(): { at?: number; request_id?: string } | undefined {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(os.homedir(), '.t-nexus', 'last-agent-done.json'), 'utf8')
    ) as { at?: number; request_id?: string };
  } catch {
    return undefined;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
