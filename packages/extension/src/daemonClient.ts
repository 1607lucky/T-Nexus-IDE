import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as readline from 'readline';
import { EventEmitter } from 'events';
import * as vscode from 'vscode';

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
}

export class DaemonClient extends EventEmitter {
  private proc: cp.ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingCall>();
  private output: vscode.OutputChannel;

  constructor(
    private readonly extensionRoot: string,
    output: vscode.OutputChannel
  ) {
    super();
    this.output = output;
  }

  public start(): void {
    if (this.proc) {
      return;
    }

    const binaryPath = this.resolveBinaryPath();
    if (!binaryPath) {
      this.output.appendLine(
        '[T-Nexus] Rust daemon binary not found. Run `cargo build -p tnexus-daemon` first.'
      );
      return;
    }

    this.output.appendLine(`[T-Nexus] Spawning daemon: ${binaryPath}`);
    this.proc = cp.spawn(binaryPath, [], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const rl = readline.createInterface({ input: this.proc.stdout });
    rl.on('line', (line) => {
      if (!line.trim()) {
        return;
      }
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && this.pending.has(msg.id)) {
          const call = this.pending.get(msg.id)!;
          this.pending.delete(msg.id);
          if (msg.error) {
            call.reject(new Error(msg.error.message || 'Unknown RPC error'));
          } else {
            call.resolve(msg.result);
          }
        } else if (msg.method) {
          this.emit('notification', msg.method, msg.params);
        }
      } catch (err) {
        this.output.appendLine(`[T-Nexus] Failed to parse daemon message: ${err}`);
      }
    });

    this.proc.stderr.on('data', (chunk: Buffer) => {
      this.output.append(`[daemon] ${chunk.toString()}`);
    });

    this.proc.on('exit', (code) => {
      this.output.appendLine(`[T-Nexus] Daemon exited with code ${code}`);
      this.proc = null;
      for (const [, call] of this.pending) {
        call.reject(new Error('Rust daemon exited unexpectedly'));
      }
      this.pending.clear();
    });
  }

  public async request<T = unknown>(method: string, params: unknown = {}): Promise<T> {
    if (!this.proc) {
      this.start();
    }
    if (!this.proc) {
      throw new Error(
        'T-Nexus Rust daemon is not running. Build it with `cargo build -p tnexus-daemon`.'
      );
    }

    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });

    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      this.proc!.stdin.write(`${payload}\n`, (err) => {
        if (err) {
          this.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  public dispose(): void {
    if (this.proc) {
      this.proc.kill();
      this.proc = null;
    }
  }

  private resolveBinaryPath(): string | null {
    const configPath = vscode.workspace
      .getConfiguration('tnexus')
      .get<string>('daemon.binaryPath', '')
      .trim();
    if (configPath && fs.existsSync(configPath)) {
      return configPath;
    }

    const ext = process.platform === 'win32' ? '.exe' : '';
    const binName = `tnexus-daemon${ext}`;
    const repoRoot = path.resolve(this.extensionRoot, '..', '..');

    const candidates = [
      path.join(this.extensionRoot, 'bin', binName),
      path.join(repoRoot, 'target', 'release', binName),
      path.join(repoRoot, 'target', 'debug', binName),
    ];

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
    return null;
  }
}
