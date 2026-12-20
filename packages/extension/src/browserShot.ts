import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export async function capturePageScreenshot(url: string): Promise<string> {
  if (!/^https?:\/\//i.test(url)) {
    return '';
  }
  const chrome = findChrome();
  if (!chrome) {
    return '';
  }
  const out = path.join(os.tmpdir(), `tnexus-browser-${Date.now()}.png`);
  try {
    await execFileAsync(chrome, [
      '--headless=new',
      '--disable-gpu',
      '--window-size=1280,800',
      `--screenshot=${out}`,
      url,
    ]);
    return fs.existsSync(out) ? out : '';
  } catch (err) {
    console.debug('[T-Nexus IDE] Browser screenshot skipped:', err);
    return '';
  }
}

export function findChrome(): string | undefined {
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ];
  return candidates.find((p) => fs.existsSync(p));
}

function execFileAsync(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 20_000 }, (err) => {
      if (err) {
        reject(err);
        return;
      }
      resolve();
    });
  });
}
