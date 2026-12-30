import { parse, type ParseError } from 'jsonc-parser';

export interface VsTheme {
  name: string;
  type: 'light' | 'dark';
  colors: Record<string, string>;
  tokenColors: unknown[];
}

type Reader = (path: string) => Promise<string>;

export function parseJsonc(text: string): any {
  const errors: ParseError[] = [];
  const value = parse(text, errors, { allowTrailingComma: true });
  if (errors.length || typeof value !== 'object' || value === null) throw new Error('Not a valid theme JSON file');
  return value;
}

/** Resolves `relative` against the folder that holds `file`. */
export function resolvePath(file: string, relative: string): string {
  const parts = file.replace(/\\/g, '/').split('/');
  parts.pop();
  for (const part of relative.replace(/\\/g, '/').split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

export function isDark(color: string): boolean {
  const hex = /^#([0-9a-f]{3,8})$/i.exec(color)?.[1];
  if (!hex) return false;
  const full = hex.length < 6 ? [...hex].map((c) => c + c).join('') : hex;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b < 128;
}

async function loadParts(path: string, read: Reader, depth: number): Promise<any> {
  if (depth > 5) throw new Error('Theme includes are nested too deeply');
  const json = parseJsonc(await read(path));
  const base = json.include
    ? await loadParts(resolvePath(path, json.include), read, depth + 1)
    : { colors: {}, tokenColors: [] };
  let tokens = json.tokenColors ?? json.settings ?? [];
  if (typeof tokens === 'string') {
    if (!/\.jsonc?$/i.test(tokens)) throw new Error('This theme uses a .tmTheme file, which is not supported');
    const file = parseJsonc(await read(resolvePath(path, tokens)));
    tokens = file.tokenColors ?? file.settings ?? [];
  }
  return {
    name: json.name ?? base.name,
    type: json.type ?? base.type,
    colors: { ...base.colors, ...json.colors },
    tokenColors: [...base.tokenColors, ...tokens],
  };
}

export async function loadVsCodeTheme(path: string, read: Reader): Promise<VsTheme> {
  const t = await loadParts(path, read, 0);
  if (!t.tokenColors.length && !Object.keys(t.colors).length) throw new Error('No theme colors found in this file');
  const type = t.type === 'light' || t.type === 'dark'
    ? t.type
    : isDark(t.colors['editor.background'] ?? '#ffffff') ? 'dark' : 'light';
  return { name: t.name ?? path.split(/[\\/]/).pop()!.replace(/\.jsonc?$/i, ''), type, colors: t.colors, tokenColors: t.tokenColors };
}

/** Maps workbench colors to CSS variables, deriving any that the theme omits. */
export function cssVars(colors: Record<string, string | undefined>, type: 'light' | 'dark'): Record<string, string> {
  const bg = colors['editor.background'] ?? (type === 'dark' ? '#1e1e1e' : '#ffffff');
  const fg = colors['editor.foreground'] ?? colors['foreground'] ?? (type === 'dark' ? '#d4d4d4' : '#1f2328');
  const mix = (percent: number) => `color-mix(in srgb, ${fg} ${percent}%, ${bg})`;
  const side = colors['sideBar.background'] ?? mix(5);
  const link = colors['textLink.foreground'] ?? (type === 'dark' ? '#4daafc' : '#0969da');
  const border = colors['sideBar.border'] ?? colors['panel.border'] ?? mix(18);
  const hover = colors['list.hoverBackground'] ?? mix(9);
  return {
    // The sutra_ui components read these.
    '--su-background': bg,
    '--su-layer': side,
    '--su-layer-raised': hover,
    '--su-border': border,
    '--su-border-strong': mix(42),
    '--su-text': fg,
    '--su-text-subtle': mix(72),
    '--su-accent': colors['button.background'] ?? link,
    '--su-on-accent': colors['button.foreground'] ?? (type === 'dark' && !colors['button.background'] ? '#000000' : '#ffffff'),
    '--su-accent-text': link,
    '--su-focus': colors['focusBorder'] ?? link,
    // Workbench parts the components do not cover.
    '--title-bg': colors['titleBar.activeBackground'] ?? side,
    '--title-fg': colors['titleBar.activeForeground'] ?? fg,
    '--side-fg': colors['sideBar.foreground'] ?? fg,
    '--selected-bg': colors['list.activeSelectionBackground'] ?? mix(16),
    '--selected-fg': colors['list.activeSelectionForeground'] ?? fg,
    '--hover-bg': hover,
    '--bg': bg,
    '--fg': fg,
    '--link': link,
    '--code-bg': colors['textCodeBlock.background'] ?? mix(7),
    '--border': colors['panel.border'] ?? mix(22),
    '--quote-bg': colors['textBlockQuote.background'] ?? mix(4),
    '--quote-border': colors['textBlockQuote.border'] ?? mix(30),
    '--bar-bg': side,
  };
}
