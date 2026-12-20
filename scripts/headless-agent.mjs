#!/usr/bin/env node
/**
 * Canonical copy lives in packages/extension/headless-agent.mjs.
 * This wrapper keeps `node scripts/headless-agent.mjs` working.
 */
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const target = path.join(here, '..', 'packages', 'extension', 'headless-agent.mjs');
const child = spawn(process.execPath, [target, ...process.argv.slice(2)], { stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 1));
