import * as vscode from 'vscode';
import { cdpClick, cdpNavigate, cdpSnapshot, cdpType } from './browserCdp';
import { capturePageScreenshot, findChrome } from './browserShot';
import { DaemonClient } from './daemonClient';

interface BrowserEvent {
  action_id: string;
  action: string;
  payload: string;
}

let panel: vscode.WebviewPanel | undefined;
let currentHtml = '';
let currentUrl = '';

export async function runHostBrowser(daemon: DaemonClient, event: BrowserEvent): Promise<void> {
  try {
    const output = await dispatchBrowser(event.action, event.payload);
    await daemon.request('agent/browserResult', { action_id: event.action_id, output });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await daemon.request('agent/browserResult', {
      action_id: event.action_id,
      output: `Browser action failed: ${message}`,
    });
  }
}

async function dispatchBrowser(action: string, payload: string): Promise<string> {
  const args = parsePayload(payload);
  const chrome = findChrome();
  if (chrome) {
    try {
      return await dispatchCdp(action, args, chrome);
    } catch (err) {
      console.debug('[T-Nexus IDE] CDP browser fallback:', err);
    }
  }
  if (action === 'browser_navigate') {
    return navigate(String(args.url ?? ''));
  }
  if (action === 'browser_snapshot') {
    return snapshotWithImage();
  }
  if (action === 'browser_click') {
    return mutate(
      `document.querySelector(${JSON.stringify(String(args.selector ?? ''))})?.click();`
    );
  }
  if (action === 'browser_type') {
    const selector = JSON.stringify(String(args.selector ?? ''));
    const text = JSON.stringify(String(args.text ?? ''));
    return mutate(
      `const el=document.querySelector(${selector}); if(el){ el.value=${text}; el.dispatchEvent(new Event('input',{bubbles:true})); }`
    );
  }
  return `Unknown browser action ${action}`;
}

async function navigate(url: string): Promise<string> {
  if (!/^https?:\/\//i.test(url)) {
    return 'Only http(s) URLs are allowed.';
  }
  const resp = await fetch(url, { headers: { 'User-Agent': 'T-Nexus-IDE/0.1.0' } });
  const html = await resp.text();
  currentUrl = url;
  currentHtml = html.slice(0, 200_000);
  showPanel(currentHtml, url);
  return snapshotWithImage();
}

export function getBrowserContext(): string {
  return snapshot();
}

async function snapshotWithImage(): Promise<string> {
  const text = snapshot();
  const shot = currentUrl ? await capturePageScreenshot(currentUrl) : '';
  return shot ? `${text}\nScreenshot: ${shot}` : text;
}

function snapshot(): string {
  const text = currentHtml
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 8_000);
  return `URL: ${currentUrl || '(none)'}\n${text || '(empty page)'}`;
}

function mutate(script: string): string {
  if (!currentHtml) {
    return 'No page loaded. Call browser_navigate first.';
  }
  currentHtml = `${currentHtml}\n<script>${script}</script>`;
  showPanel(currentHtml, currentUrl);
  return snapshot();
}

function showPanel(html: string, url: string): void {
  if (!panel) {
    panel = vscode.window.createWebviewPanel(
      't-nexus.browser',
      'T-Nexus Browser',
      vscode.ViewColumn.Beside,
      { enableScripts: true, retainContextWhenHidden: true }
    );
    panel.onDidDispose(() => {
      panel = undefined;
    });
  }
  panel.title = `T-Nexus Browser · ${url}`;
  panel.webview.html = wrapHtml(html);
  panel.reveal(vscode.ViewColumn.Beside, true);
}

function wrapHtml(html: string): string {
  if (/<html/i.test(html)) {
    return html;
  }
  return `<!DOCTYPE html><html><body>${html}</body></html>`;
}

async function dispatchCdp(
  action: string,
  args: Record<string, unknown>,
  chrome: string
): Promise<string> {
  if (action === 'browser_navigate') {
    const url = String(args.url ?? '');
    if (!/^https?:\/\//i.test(url)) {
      return 'Only http(s) URLs are allowed.';
    }
    currentUrl = url;
    return cdpNavigate(url, chrome);
  }
  if (action === 'browser_snapshot') {
    return (await cdpSnapshot()) || snapshotWithImage();
  }
  if (action === 'browser_click') {
    return cdpClick(String(args.selector ?? ''));
  }
  if (action === 'browser_type') {
    return cdpType(String(args.selector ?? ''), String(args.text ?? ''));
  }
  return `Unknown browser action ${action}`;
}

function parsePayload(payload: string): Record<string, unknown> {
  try {
    return JSON.parse(payload) as Record<string, unknown>;
  } catch {
    return {};
  }
}
