#!/usr/bin/env node
/**
 * Headless T-Nexus Agent with TUI and a minimal ACP stdio loop.
 * Usage:
 *   node headless-agent.mjs "prompt"
 *   node headless-agent.mjs tui
 *   node headless-agent.mjs acp
 */
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { fileURLToPath } from 'url';

const argv = process.argv.slice(2);
const mode = argv[0] === 'tui' || argv[0] === 'acp' ? argv[0] : 'once';
const prompt = mode === 'once' ? argv.join(' ').trim() : '';
if (mode === 'once' && !prompt) {
  console.error('Usage: t-nexus agent "prompt" | t-nexus agent tui | t-nexus agent acp');
  process.exit(1);
}

const root = process.cwd();
const daemon = resolveDaemon();
if (!daemon) {
  console.error('tnexus-daemon not found. Build with cargo build -p tnexus-daemon.');
  process.exit(1);
}

const proc = spawn(daemon, [], {
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, TNEXUS_HOST_UI: '0' },
});
proc.stderr.on('data', (chunk) => process.stderr.write(chunk));

let nextId = 1;
const pending = new Map();
let sink = { onDelta: (d) => process.stdout.write(d), onDone: () => undefined };
const rl = readline.createInterface({ input: proc.stdout });
rl.on('line', (line) => {
  if (!line.trim()) {
    return;
  }
  const msg = JSON.parse(line);
  if (msg.id !== undefined && pending.has(msg.id)) {
    const call = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) {
      call.reject(new Error(msg.error.message || 'RPC error'));
    } else {
      call.resolve(msg.result);
    }
    return;
  }
  if (msg.method === 'agent/event') {
    handleEvent(msg.params?.event);
  }
});

function handleEvent(ev) {
  if (ev?.kind === 'text_delta' && ev.delta) {
    sink.onDelta(ev.delta);
  } else if (ev?.kind === 'tool_call') {
    process.stderr.write(`\n[${ev.tool_name}] ${String(ev.arguments || '').slice(0, 120)}\n`);
  } else if (ev?.kind === 'command_approval_required') {
    request('agent/approve', { approval_id: ev.approval_id, approved: false }).catch(() => undefined);
    process.stderr.write(`\n[skipped command] ${ev.command}\n`);
  } else if (ev?.kind === 'error') {
    process.stderr.write(`\n${ev.message}\n`);
  } else if (ev?.kind === 'done') {
    sink.onDone();
  }
}

function request(method, params) {
  const id = nextId++;
  proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

function resolveDaemon() {
  const envPath = process.env.TNEXUS_DAEMON_PATH;
  if (envPath && fs.existsSync(envPath)) {
    return envPath;
  }
  const recorded = path.join(process.env.HOME || '', '.t-nexus', 'daemon-path');
  if (fs.existsSync(recorded)) {
    const value = fs.readFileSync(recorded, 'utf8').trim();
    if (value && fs.existsSync(value)) {
      return value;
    }
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  const names = process.platform === 'win32' ? 'tnexus-daemon.exe' : 'tnexus-daemon';
  const candidates = [
    path.join(here, '..', 'target', 'release', names),
    path.join(here, '..', 'target', 'debug', names),
    path.join(process.env.HOME || '', '.t-nexus', 'bin', names),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

function runAgent(text) {
  return request('agent/run', {
    session_id: `cli-${Date.now()}`,
    request_id: `cli-${Date.now()}`,
    workspace_root: root,
    workspace_roots: [root],
    messages: [{ role: 'user', content: text }],
    config: {
      base_url: process.env.TNEXUS_BASE_URL || '',
      api_key: process.env.TNEXUS_API_KEY || '',
      model: process.env.TNEXUS_MODEL || 'mock',
    },
    max_steps: 40,
    auto_run: false,
    ask_only: false,
    privacy_mode: process.env.TNEXUS_PRIVACY === '1',
  });
}

await request('system/health', {});

if (mode === 'once') {
  sink = {
    onDelta: (d) => process.stdout.write(d),
    onDone: () => {
      process.stdout.write('\n');
      proc.kill();
      process.exit(0);
    },
  };
  await runAgent(prompt);
} else if (mode === 'tui') {
  const input = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = () =>
    input.question('t-nexus> ', async (line) => {
      const text = line.trim();
      if (!text || text === '/exit') {
        proc.kill();
        process.exit(0);
      }
      await new Promise((resolve) => {
        sink = {
          onDelta: (d) => process.stdout.write(d),
          onDone: () => {
            process.stdout.write('\n');
            resolve();
          },
        };
        void runAgent(text);
      });
      ask();
    });
  ask();
} else {
  const input = readline.createInterface({ input: process.stdin });
  input.on('line', async (line) => {
    if (!line.trim()) {
      return;
    }
    const msg = JSON.parse(line);
    if (msg.method === 'initialize') {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agent: 't-nexus', capabilities: { streaming: true } } })}\n`
      );
      return;
    }
    if (msg.method === 'session/prompt') {
      let text = '';
      await new Promise((resolve) => {
        sink = {
          onDelta: (d) => {
            text += d;
            process.stdout.write(
              `${JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { delta: d } })}\n`
            );
          },
          onDone: resolve,
        };
        void runAgent(String(msg.params?.prompt || msg.params?.text || ''));
      });
      process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { text } })}\n`);
    }
  });
}
