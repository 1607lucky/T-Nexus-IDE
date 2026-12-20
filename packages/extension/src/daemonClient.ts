import * as cp from 'child_process';
import * as fs from 'fs';
import * as net from 'net';
import * as path from 'path';
import * as readline from 'readline';
import { EventEmitter } from 'events';
import * as vscode from 'vscode';
import {
  connectDaemonSocket,
  daemonPortFile,
  readDaemonPort,
  waitForDaemonPort,
} from './daemonSocket';

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
}

export class DaemonClient extends EventEmitter {
  private proc: cp.ChildProcessWithoutNullStreams | cp.ChildProcess | null = null;
  private socket: net.Socket | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingCall>();
  private output: vscode.OutputChannel;
  private disposing = false;
  private starting: Promise<void> | null = null;
  public keepAlive = false;

  constructor(
    private readonly extensionRoot: string,
    output: vscode.OutputChannel
  ) {
    super();
    this.output = output;
  }

  public start(): void {
    void this.ensureStarted();
  }

  public async ensureStarted(): Promise<void> {
    if (this.socket || this.proc) {
      return;
    }
    if (!this.starting) {
      this.starting = this.startTcp()
        .catch((err) => {
          this.output.appendLine(`[T-Nexus] TCP daemon unavailable, falling back to stdio: ${err}`);
          if (this.proc) {
            this.proc.kill();
            this.proc = null;
          }
          this.startStdio();
        })
        .finally(() => {
          this.starting = null;
        });
    }
    await this.starting;
  }

  public async request<T = unknown>(method: string, params: unknown = {}): Promise<T> {
    await this.ensureStarted();
    if (!this.socket && !this.proc) {
      throw new Error(
        'T-Nexus Rust daemon is not running. Build it with `cargo build -p tnexus-daemon`.'
      );
    }
    const id = this.nextId++;
    const payload = `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.writeFrame(payload, (err) => {
        if (err) {
          this.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  public dispose(): void {
    this.disposing = true;
    if (this.keepAlive) {
      this.socket?.end();
      this.socket = null;
      return;
    }
    this.socket?.destroy();
    this.socket = null;
    if (this.proc) {
      this.proc.kill();
      this.proc = null;
    }
  }

  private async startTcp(): Promise<void> {
    const existing = readDaemonPort();
    if (existing) {
      try {
        await this.attachSocket(existing);
        this.output.appendLine(`[T-Nexus] Reconnected daemon TCP port ${existing}`);
        return;
      } catch {
        this.output.appendLine('[T-Nexus] Stale daemon port, spawning a new process');
      }
    }
    const binaryPath = this.resolveBinaryPath();
    if (!binaryPath) {
      this.output.appendLine(
        '[T-Nexus] Rust daemon binary not found. Run `cargo build -p tnexus-daemon` first.'
      );
      return;
    }
    const sandbox = vscode.workspace
      .getConfiguration('tnexus')
      .get<boolean>('agent.commandSandbox', false);
    try {
      fs.unlinkSync(daemonPortFile());
    } catch (err) {
      this.output.appendLine(`[T-Nexus] Port file reset skipped: ${err}`);
    }
    this.proc = cp.spawn(binaryPath, [], {
      detached: true,
      stdio: ['ignore', 'ignore', 'pipe'],
      env: {
        ...process.env,
        TNEXUS_SANDBOX: sandbox ? '1' : '0',
        TNEXUS_HOST_UI: '1',
        TNEXUS_RPC_TCP: '1',
        TNEXUS_RPC_PORT_FILE: daemonPortFile(),
      },
    });
    this.proc.stderr?.on('data', (chunk: Buffer) => {
      this.output.append(`[daemon] ${chunk.toString()}`);
    });
    this.proc.unref();
    this.proc.on('exit', (code) => this.onProcessExit(code));
    const port = await waitForDaemonPort(8000);
    await this.attachSocket(port);
  }

  private async attachSocket(port: number): Promise<void> {
    const socket = await connectDaemonSocket(port);
    this.socket = socket;
    const rl = readline.createInterface({ input: socket });
    rl.on('line', (line) => this.handleLine(line));
    socket.on('close', () => {
      this.socket = null;
      this.rejectPending('Rust daemon socket closed');
      this.emit('exit', 0);
      if (!this.disposing) {
        this.start();
      }
    });
  }

  private startStdio(): void {
    if (this.proc) {
      return;
    }
    const binaryPath = this.resolveBinaryPath();
    if (!binaryPath) {
      return;
    }
    const sandbox = vscode.workspace
      .getConfiguration('tnexus')
      .get<boolean>('agent.commandSandbox', false);
    this.proc = cp.spawn(binaryPath, [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        TNEXUS_SANDBOX: sandbox ? '1' : '0',
        TNEXUS_HOST_UI: '1',
      },
    });
    const stdout = (this.proc as cp.ChildProcessWithoutNullStreams).stdout;
    const rl = readline.createInterface({ input: stdout });
    rl.on('line', (line) => this.handleLine(line));
    this.proc.stderr?.on('data', (chunk: Buffer) => {
      this.output.append(`[daemon] ${chunk.toString()}`);
    });
    this.proc.on('exit', (code) => this.onProcessExit(code));
  }

  private handleLine(line: string): void {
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
  }

  private writeFrame(payload: string, cb: (err?: Error | null) => void): void {
    if (this.socket) {
      this.socket.write(payload, cb);
      return;
    }
    (this.proc as cp.ChildProcessWithoutNullStreams).stdin.write(payload, cb);
  }

  private onProcessExit(code: number | null): void {
    this.output.appendLine(`[T-Nexus] Daemon exited with code ${code}`);
    this.proc = null;
    this.rejectPending('Rust daemon exited unexpectedly');
    this.emit('exit', code);
    if (!this.disposing) {
      this.output.appendLine('[T-Nexus] Restarting daemon after unexpected exit');
      this.start();
    }
  }

  private rejectPending(message: string): void {
    for (const [, call] of this.pending) {
      call.reject(new Error(message));
    }
    this.pending.clear();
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
    return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
  }
}
