import { ThemeMode } from './api';

export function lighten(hex: string, amount: number): string {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) {
    return hex;
  }
  const int = parseInt(match[1], 16);
  const mix = (c: number) => Math.round(c + (255 - c) * amount);
  const r = mix((int >> 16) & 255);
  const g = mix((int >> 8) & 255);
  const b = mix(int & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

export function hexToRgba(hex: string, alpha: number): string {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) {
    return hex;
  }
  const int = parseInt(match[1], 16);
  const r = (int >> 16) & 255;
  const g = (int >> 8) & 255;
  const b = int & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function resolveTheme(mode?: ThemeMode): 'dark' | 'light' {
  if (mode === 'light' || mode === 'dark') {
    return mode;
  }
  if (!mode) {
    try {
      const cached = localStorage.getItem('tnexus-theme');
      if (cached === 'light' || cached === 'dark') {
        return cached;
      }
    } catch {
      // ignore storage errors
    }
  }
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}
