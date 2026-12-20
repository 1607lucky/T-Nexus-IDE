import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

interface McpServerJson {
  url?: string;
  command?: string;
  headers?: Record<string, string>;
  oauth?: {
    clientId?: string;
    authorizationUrl?: string;
    tokenUrl?: string;
    scopes?: string[];
  };
}

export function registerMcpOauth(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('t-nexus.mcpOauthLogin', () => loginMcpOauth(context))
  );
}

async function loginMcpOauth(context: vscode.ExtensionContext): Promise<void> {
  const file = path.join(os.homedir(), '.t-nexus', 'mcp.json');
  if (!fs.existsSync(file)) {
    vscode.window.showWarningMessage('No ~/.t-nexus/mcp.json found.');
    return;
  }
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as {
    mcpServers?: Record<string, McpServerJson>;
  };
  const names = Object.keys(parsed.mcpServers ?? {}).filter((n) => parsed.mcpServers?.[n]?.url);
  const picked = await vscode.window.showQuickPick(names, { placeHolder: 'HTTP MCP server' });
  if (!picked) {
    return;
  }
  const server = parsed.mcpServers?.[picked];
  if (!server?.url) {
    return;
  }
  const oauth = await resolveOauth(server);
  if (!oauth) {
    vscode.window.showErrorMessage('Could not discover OAuth endpoints for this MCP server.');
    return;
  }
  const token = await runPkce(oauth);
  if (!token) {
    return;
  }
  await context.secrets.store(`tnexus.mcp.token.${picked}`, token);
  parsed.mcpServers = parsed.mcpServers ?? {};
  parsed.mcpServers[picked] = {
    ...server,
    headers: { ...(server.headers ?? {}), Authorization: `Bearer ${token}` },
  };
  fs.writeFileSync(file, `${JSON.stringify(parsed, null, 2)}\n`);
  vscode.window.showInformationMessage(`MCP OAuth token saved for ${picked}.`);
}

async function resolveOauth(server: McpServerJson): Promise<
  | {
      clientId: string;
      authorizationUrl: string;
      tokenUrl: string;
      scopes: string[];
    }
  | undefined
> {
  if (server.oauth?.authorizationUrl && server.oauth.tokenUrl) {
    return {
      clientId: server.oauth.clientId || 't-nexus-ide',
      authorizationUrl: server.oauth.authorizationUrl,
      tokenUrl: server.oauth.tokenUrl,
      scopes: server.oauth.scopes ?? [],
    };
  }
  if (!server.url) {
    return undefined;
  }
  try {
    const origin = new URL(server.url).origin;
    const candidates = [
      `${origin}/.well-known/oauth-authorization-server`,
      `${server.url.replace(/\/$/, '')}/.well-known/oauth-authorization-server`,
      `${origin}/.well-known/openid-configuration`,
    ];
    let meta: { authorization_endpoint?: string; token_endpoint?: string } | undefined;
    for (const candidate of candidates) {
      try {
        const resp = await fetch(candidate);
        if (resp.ok) {
          meta = (await resp.json()) as {
            authorization_endpoint?: string;
            token_endpoint?: string;
          };
          break;
        }
      } catch (err) {
        console.debug('[T-Nexus IDE] OAuth discovery candidate skipped:', candidate, err);
      }
    }
    if (!meta) {
      return undefined;
    }
    if (!meta.authorization_endpoint || !meta.token_endpoint) {
      return undefined;
    }
    return {
      clientId: server.oauth?.clientId || 't-nexus-ide',
      authorizationUrl: meta.authorization_endpoint,
      tokenUrl: meta.token_endpoint,
      scopes: server.oauth?.scopes ?? [],
    };
  } catch (err) {
    console.debug('[T-Nexus IDE] OAuth discovery skipped:', err);
    return undefined;
  }
}

async function runPkce(oauth: {
  clientId: string;
  authorizationUrl: string;
  tokenUrl: string;
  scopes: string[];
}): Promise<string | undefined> {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const { port, code } = await waitForCode();
  const redirect = `http://127.0.0.1:${port}/callback`;
  const auth = new URL(oauth.authorizationUrl);
  auth.searchParams.set('response_type', 'code');
  auth.searchParams.set('client_id', oauth.clientId);
  auth.searchParams.set('redirect_uri', redirect);
  auth.searchParams.set('code_challenge', challenge);
  auth.searchParams.set('code_challenge_method', 'S256');
  if (oauth.scopes.length > 0) {
    auth.searchParams.set('scope', oauth.scopes.join(' '));
  }
  await vscode.env.openExternal(vscode.Uri.parse(auth.toString()));
  const authCode = await code;
  if (!authCode) {
    vscode.window.showWarningMessage('MCP OAuth was cancelled or timed out.');
    return undefined;
  }
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: authCode,
    redirect_uri: redirect,
    client_id: oauth.clientId,
    code_verifier: verifier,
  });
  const resp = await fetch(oauth.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!resp.ok) {
    vscode.window.showErrorMessage(`MCP token exchange failed: ${resp.status}`);
    return undefined;
  }
  const json = (await resp.json()) as { access_token?: string };
  return json.access_token;
}

function waitForCode(): Promise<{ port: number; code: Promise<string | undefined> }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer();
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind OAuth callback port'));
        return;
      }
      const code = new Promise<string | undefined>((done) => {
        const timer = setTimeout(() => {
          server.close();
          done(undefined);
        }, 120_000);
        server.on('request', (req, res) => {
          const url = new URL(req.url ?? '/', 'http://127.0.0.1');
          const value = url.searchParams.get('code') ?? undefined;
          res.end('T-Nexus IDE MCP OAuth complete. You can close this tab.');
          clearTimeout(timer);
          server.close();
          done(value);
        });
      });
      resolve({ port: addr.port, code });
    });
  });
}
