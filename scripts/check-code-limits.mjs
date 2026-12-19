#!/usr/bin/env node
/**
 * Mechanical file-size gate for T-Nexus IDE.
 * Enforces software design modularity across humans, agents, and AI IDEs:
 * - Source files (.rs, .ts, .tsx): WARN > 300 lines, FAIL > 400 lines
 * - Test files (*_test.rs, *.test.ts, *.spec.ts): FAIL > 600 lines
 */
import fs from 'fs';
import path from 'path';

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SCAN_ROOTS = ['crates', 'packages'];
const ALLOWED_EXTS = new Set(['.rs', '.ts', '.tsx']);
const IGNORE_DIRS = new Set(['node_modules', 'target', 'dist', 'out', '.t-nexus', '.git']);

const WARN_LIMIT = 300;
const HARD_LIMIT = 400;
const TEST_HARD_LIMIT = 600;

let failures = 0;
let warnings = 0;

function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (entry.isFile() && ALLOWED_EXTS.has(path.extname(entry.name))) {
      checkFile(full);
    }
  }
}

function checkFile(fullPath) {
  const rel = path.relative(REPO_ROOT, fullPath);
  const content = fs.readFileSync(fullPath, 'utf8');
  const lineCount = content.split('\n').length;
  const isTest =
    rel.includes('/tests/') ||
    rel.endsWith('_test.rs') ||
    rel.endsWith('.test.ts') ||
    rel.endsWith('.spec.ts');

  const limit = isTest ? TEST_HARD_LIMIT : HARD_LIMIT;

  if (lineCount > limit) {
    console.error(`[FAIL] ${rel}: ${lineCount} lines (limit: ${limit}). Split into smaller modules.`);
    failures++;
  } else if (!isTest && lineCount > WARN_LIMIT) {
    console.warn(`[WARN] ${rel}: ${lineCount} lines (approaching ${HARD_LIMIT}-line limit).`);
    warnings++;
  }
}

for (const root of SCAN_ROOTS) {
  walk(path.join(REPO_ROOT, root));
}

if (failures > 0) {
  console.error(`\nCode-size gate failed: ${failures} file(s) exceed the hard line limit.`);
  process.exit(1);
}

console.log(`Code-size gate passed (${warnings} warning(s), 0 failures).`);
