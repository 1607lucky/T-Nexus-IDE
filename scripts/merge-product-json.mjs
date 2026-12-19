#!/usr/bin/env node
/**
 * Merges `branding/product.json` into a cloned VS Code repository's `product.json`
 * without clobbering upstream fields like `builtInExtensions`.
 */
import fs from 'fs';
import path from 'path';

const [vscodeProductPath, brandingPath] = process.argv.slice(2);
if (!vscodeProductPath || !brandingPath) {
  console.error('Usage: node merge-product-json.mjs <vscode/product.json> <branding/product.json>');
  process.exit(1);
}

const base = JSON.parse(fs.readFileSync(vscodeProductPath, 'utf8'));
const overlay = JSON.parse(fs.readFileSync(brandingPath, 'utf8'));

function deepMerge(target, source) {
  const out = { ...target };
  for (const [key, value] of Object.entries(source)) {
    if (value && typeof value === 'object' && !Array.isArray(value) && typeof out[key] === 'object') {
      out[key] = deepMerge(out[key], value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

const merged = deepMerge(base, overlay);
fs.writeFileSync(vscodeProductPath, JSON.stringify(merged, null, 2) + '\n', 'utf8');
console.log(`[T-Nexus IDE] Merged branding into ${path.resolve(vscodeProductPath)}`);
