import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

const MAX_DOC_CHARS = 40_000;

function docsDir(): string {
  return path.join(os.homedir(), '.t-nexus', 'docs');
}

export function listIndexedDocs(): string[] {
  const dir = docsDir();
  if (!fs.existsSync(dir)) {
    return [];
  }
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => `doc:${f.slice(0, -3)}`);
}

export function readIndexedDoc(nameWithPrefix: string): string | null {
  const slug = nameWithPrefix.replace(/^doc:/, '').replace(/[^a-zA-Z0-9._-]/g, '');
  if (!slug) {
    return null;
  }
  const file = path.join(docsDir(), `${slug}.md`);
  if (!fs.existsSync(file)) {
    return null;
  }
  return `Indexed Documentation (${slug}):\n${fs.readFileSync(file, 'utf8').slice(0, 14_000)}`;
}

export async function addDocUrlCommand(): Promise<void> {
  const url = await vscode.window.showInputBox({
    title: 'T-Nexus IDE: Index External Documentation URL (@Docs)',
    prompt: 'Enter a documentation URL to fetch and index locally',
    placeHolder: 'https://docs.rs/tokio/latest/tokio/',
  });
  if (!url?.trim()) {
    return;
  }
  const defaultSlug = url
    .replace(/^https?:\/\//, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  const slug = await vscode.window.showInputBox({
    title: 'Short name for @doc:<name>',
    value: defaultSlug,
  });
  if (!slug?.trim()) {
    return;
  }
  const cleanSlug = slug.trim().replace(/[^a-zA-Z0-9._-]/g, '-');

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `T-Nexus IDE: Fetching @doc:${cleanSlug}...`,
      cancellable: false,
    },
    async () => {
      const resp = await fetch(url.trim());
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const html = await resp.text();
      const text = stripHtmlToText(html).slice(0, MAX_DOC_CHARS);
      fs.mkdirSync(docsDir(), { recursive: true });
      fs.writeFileSync(
        path.join(docsDir(), `${cleanSlug}.md`),
        `# ${cleanSlug}\nSource: ${url.trim()}\n\n${text}\n`,
        'utf8'
      );
    }
  );
  vscode.window.showInformationMessage(
    `Indexed @doc:${cleanSlug} under ~/.t-nexus/docs/. Reference it in chat with @doc:${cleanSlug}.`
  );
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, '\n')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
