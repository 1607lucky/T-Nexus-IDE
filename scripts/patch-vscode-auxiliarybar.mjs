#!/usr/bin/env node
/**
 * Patches VS Code's `viewsExtensionPoint.ts` so built-in extensions can register
 * view containers directly into `auxiliarybar` (right-side Secondary Side Bar).
 */
import fs from 'fs';

const targetPath = process.argv[2];
if (!targetPath) {
  console.error('Usage: node patch-vscode-auxiliarybar.mjs <path/to/viewsExtensionPoint.ts>');
  process.exit(1);
}

let src = fs.readFileSync(targetPath, 'utf8');
if (src.includes("case 'auxiliarybar':")) {
  console.log('[T-Nexus IDE] auxiliarybar patch already applied.');
  process.exit(0);
}

const schemaTarget = `\t\t'panel': {\n\t\t\tdescription: localize('views.container.panel', "Contribute views containers to Panel"),\n\t\t\ttype: 'array',\n\t\t\titems: viewsContainerSchema\n\t\t}`;
const schemaReplacement = `${schemaTarget},\n\t\t'auxiliarybar': {\n\t\t\tdescription: localize('views.container.auxiliarybar', "Contribute views containers to Secondary Side Bar"),\n\t\t\ttype: 'array',\n\t\t\titems: viewsContainerSchema\n\t\t}`;

const switchTarget = `\t\t\t\t\tcase 'panel':\n\t\t\t\t\t\tpanelOrder = this.registerCustomViewContainers(value, description, panelOrder, existingViewContainers, ViewContainerLocation.Panel);\n\t\t\t\t\t\tbreak;`;
const switchReplacement = `${switchTarget}\n\t\t\t\t\tcase 'auxiliarybar':\n\t\t\t\t\t\tthis.registerCustomViewContainers(value, description, 0, existingViewContainers, ViewContainerLocation.AuxiliaryBar);\n\t\t\t\t\t\tbreak;`;

if (!src.includes(schemaTarget) || !src.includes(switchTarget)) {
  console.error('[T-Nexus IDE] Could not locate expected anchors in viewsExtensionPoint.ts');
  process.exit(1);
}

src = src.replace(schemaTarget, schemaReplacement).replace(switchTarget, switchReplacement);
fs.writeFileSync(targetPath, src, 'utf8');
console.log(`[T-Nexus IDE] Patched auxiliarybar support into ${targetPath}`);
