import type {
  ChatMessage,
  MemoryExtractParams,
  MemoryExtractResult,
} from '@t-nexus/shared-protocol';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getLlmConfig } from './config';
import { DaemonClient } from './daemonClient';

export async function extractAndStoreMemories(
  daemon: DaemonClient,
  messages: unknown[]
): Promise<void> {
  const protocolMessages = messages
    .map(toChatMessage)
    .filter((m): m is ChatMessage => Boolean(m))
    .slice(-16);
  if (protocolMessages.length < 2) {
    return;
  }
  try {
    const params: MemoryExtractParams = {
      messages: protocolMessages,
      config: getLlmConfig(),
    };
    const res = await daemon.request<MemoryExtractResult>('memory/extract', params);
    appendFacts(res.facts);
  } catch (err) {
    console.debug('[T-Nexus IDE] Memory extract skipped:', err);
  }
}

function toChatMessage(raw: unknown): ChatMessage | undefined {
  if (!raw || typeof raw !== 'object' || !('content' in raw) || !('role' in raw)) {
    return undefined;
  }
  const role = String((raw as { role?: string }).role);
  if (role !== 'user' && role !== 'assistant' && role !== 'system' && role !== 'tool') {
    return undefined;
  }
  return {
    role,
    content: String((raw as { content?: string }).content ?? ''),
  };
}

function appendFacts(facts: string[]): void {
  if (facts.length === 0) {
    return;
  }
  const file = path.join(os.homedir(), '.t-nexus', 'memories.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '# User Memories\n';
  const lines = facts
    .map((f) => `- ${f.replace(/\s+/g, ' ').trim()}`)
    .filter((line) => line.length > 4 && !existing.includes(line));
  if (lines.length === 0) {
    return;
  }
  fs.appendFileSync(file, `${existing.endsWith('\n') ? '' : '\n'}${lines.join('\n')}\n`);
}
