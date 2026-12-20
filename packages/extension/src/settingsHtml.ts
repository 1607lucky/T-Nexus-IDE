import { SETTINGS_BODY } from './settingsMarkup';
import { renderSettingsScript } from './settingsScript';
import { SETTINGS_STYLES } from './settingsStyles';

export function renderSettingsHtml(): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><style>${SETTINGS_STYLES}</style></head><body>${SETTINGS_BODY}<script>${renderSettingsScript()}</script></body></html>`;
}
