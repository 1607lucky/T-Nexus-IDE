import { spawn } from 'child_process';
import * as fs from 'fs';
import * as http from 'http';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';

interface CdpSession {
  port: number;
  wsUrl: string;
}

let session: CdpSession | undefined;

export async function cdpNavigate(url: string, chrome: string): Promise<string> {
  const cdp = await ensureSession(chrome);
  await cdpCall(cdp, 'Page.enable');
  await cdpCall(cdp, 'Page.navigate', { url });
  await sleep(800);
  return cdpSnapshot();
}

export async function cdpSnapshot(): Promise<string> {
  if (!session) {
    return '';
  }
  const text = await cdpCall(session, 'Runtime.evaluate', {
    expression: 'document.body ? document.body.innerText.slice(0, 8000) : ""',
    returnByValue: true,
  });
  const shot = await cdpCall(session, 'Page.captureScreenshot', { format: 'png' });
  const data = (shot as { data?: string }).data;
  const out = data ? writeShot(data) : '';
  const body = String((text as { result?: { value?: string } }).result?.value ?? '');
  return out ? `${body}\nScreenshot: ${out}` : body;
}

export async function cdpClick(selector: string): Promise<string> {
  if (!session) {
    return 'No live Chrome page.';
  }
  await cdpCall(session, 'Runtime.evaluate', {
    expression: `document.querySelector(${JSON.stringify(selector)})?.click()`,
  });
  await sleep(300);
  return cdpSnapshot();
}

export async function cdpType(selector: string, value: string): Promise<string> {
  if (!session) {
    return 'No live Chrome page.';
  }
  const expr = `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`;
  await cdpCall(session, 'Runtime.evaluate', { expression: expr });
  return cdpSnapshot();
}

async function ensureSession(chrome: string): Promise<CdpSession> {
  if (session) {
    return session;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tnexus-chrome-'));
  const child = spawn(chrome, [
    '--headless=new',
    '--disable-gpu',
    '--remote-debugging-port=0',
    `--user-data-dir=${dir}`,
    'about:blank',
  ]);
  child.unref();
  const portFile = path.join(dir, 'DevToolsActivePort');
  const started = Date.now();
  while (!fs.existsSync(portFile) && Date.now() - started < 8000) {
    await sleep(100);
  }
  const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
  const list = (await httpJson(`http://127.0.0.1:${port}/json/list`)) as Array<{
    webSocketDebuggerUrl?: string;
  }>;
  const wsUrl = list[0]?.webSocketDebuggerUrl;
  if (!wsUrl) {
    throw new Error('Chrome DevTools endpoint missing');
  }
  session = { port, wsUrl };
  return session;
}

async function cdpCall(
  cdp: CdpSession,
  method: string,
  params: Record<string, unknown> = {}
): Promise<unknown> {
  const id = Date.now() % 1_000_000;
  const payload = JSON.stringify({ id, method, params });
  const raw = await wsRequest(cdp.wsUrl, payload);
  const parsed = JSON.parse(raw) as { result?: unknown; error?: { message?: string } };
  if (parsed.error) {
    throw new Error(parsed.error.message || 'CDP error');
  }
  return parsed.result ?? {};
}

function wsRequest(wsUrl: string, payload: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = new URL(wsUrl);
    const key = Buffer.from(`${Date.now()}`).toString('base64');
    const socket = net.connect(Number(url.port), url.hostname, () => {
      socket.write(
        `GET ${url.pathname} HTTP/1.1\r\nHost: ${url.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
      );
    });
    let buf = Buffer.alloc(0);
    let upgraded = false;
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!upgraded) {
        const idx = buf.indexOf('\r\n\r\n');
        if (idx < 0) {
          return;
        }
        upgraded = true;
        buf = buf.subarray(idx + 4);
        socket.write(encodeFrame(payload));
      }
      let decoded = decodeFrame(buf);
      while (decoded) {
        buf = buf.subarray(decoded.size);
        if (decoded.text.includes(`"id":${idFromPayload(payload)}`)) {
          socket.end();
          resolve(decoded.text);
          return;
        }
        decoded = decodeFrame(buf);
      }
    });
    socket.on('error', reject);
    setTimeout(() => reject(new Error('CDP websocket timeout')), 8000);
  });
}

function encodeFrame(text: string): Buffer {
  const payload = Buffer.from(text);
  const header = Buffer.alloc(payload.length < 126 ? 6 : 8);
  header[0] = 0x81;
  if (payload.length < 126) {
    header[1] = 0x80 | payload.length;
    header.writeUInt32BE(0, 2);
    return Buffer.concat([header.subarray(0, 6), mask(payload, header.subarray(2, 6))]);
  }
  header[1] = 0x80 | 126;
  header.writeUInt16BE(payload.length, 2);
  header.writeUInt32BE(0, 4);
  return Buffer.concat([header, mask(payload, header.subarray(4, 8))]);
}

function mask(payload: Buffer, key: Buffer): Buffer {
  const out = Buffer.alloc(payload.length);
  for (let i = 0; i < payload.length; i++) {
    out[i] = payload[i] ^ key[i % 4];
  }
  return out;
}

function idFromPayload(payload: string): number {
  try {
    return Number((JSON.parse(payload) as { id?: number }).id ?? 0);
  } catch {
    return 0;
  }
}

function decodeFrame(buf: Buffer): { text: string; size: number } | undefined {
  if (buf.length < 2) {
    return undefined;
  }
  let len = buf[1] & 0x7f;
  let offset = 2;
  if (len === 126) {
    if (buf.length < 4) {
      return undefined;
    }
    len = buf.readUInt16BE(2);
    offset = 4;
  }
  if (buf.length < offset + len) {
    return undefined;
  }
  return { text: buf.subarray(offset, offset + len).toString('utf8'), size: offset + len };
}

function httpJson(url: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c as Buffer));
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch (err) {
            reject(err);
          }
        });
      })
      .on('error', reject);
  });
}

function writeShot(b64: string): string {
  const out = path.join(os.tmpdir(), `tnexus-cdp-${Date.now()}.png`);
  fs.writeFileSync(out, Buffer.from(b64, 'base64'));
  return out;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
