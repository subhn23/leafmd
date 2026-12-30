/** User preferences: one typed object, validated on load, turned into CSS variables. */

export const ELEMENTS = [
  ['h1', 'Heading 1'], ['h2', 'Heading 2'], ['h3', 'Heading 3'], ['h4', 'Headings 4–6'],
  ['bold', 'Bold'], ['italic', 'Italic'], ['link', 'Links'], ['code', 'Inline code'],
  ['quote', 'Quotes'], ['marker', 'List bullets and numbers'], ['mark', '==Highlight== background'],
] as const;
export type ElementKey = (typeof ELEMENTS)[number][0];
export type Colors = Partial<Record<ElementKey, string>>;

export const PAGE_WIDTHS = { narrow: '720px', medium: '960px', wide: '1280px', full: 'none' } as const;

export const DEFAULTS = {
  bodyFont: '', headingFont: '', codeFont: '', uiFont: '',
  /** Id of an installed VS Code icon theme, or the path of an imported one; empty for built-in. */
  iconTheme: '',
  fontSize: 16, lineHeight: 1.6,
  pageWidth: 'full' as keyof typeof PAGE_WIDTHS, pagePadding: 40,
  themeElements: true, headingScale: 1, headingRule: true, boldHighlight: false,
  ligatures: false, wrapCode: false, codeLineHeight: 1.45, diagramLineHeight: 1.2,
  printOrientation: 'portrait' as 'portrait' | 'landscape',
  printMargin: '18' as '10' | '18' | '25',
  printColors: 'light' as 'light' | 'screen',
  printNumbers: true, printFontSize: 11,
  reopenFolder: true, showAllFiles: true, liveReload: true,
  // Kept apart, so colors chosen for a dark theme do not end up on a white page.
  colors: { light: {} as Colors, dark: {} as Colors },
};
export type Settings = typeof DEFAULTS;

const RANGES: Partial<Record<keyof Settings, [number, number]>> = {
  fontSize: [10, 28], lineHeight: [1.1, 2.4], pagePadding: [8, 120], headingScale: [0.7, 1.8],
  codeLineHeight: [1, 2.2], diagramLineHeight: [1, 1.8], printFontSize: [7, 18],
};
const CHOICES: Partial<Record<keyof Settings, readonly string[]>> = {
  pageWidth: Object.keys(PAGE_WIDTHS), printOrientation: ['portrait', 'landscape'],
  printMargin: ['10', '18', '25'], printColors: ['light', 'screen'],
};

export const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

/** Merges stored data over the defaults, dropping anything of the wrong kind or range. */
export function loadSettings(stored: unknown): Settings {
  const out: Settings = structuredClone(DEFAULTS);
  if (typeof stored !== 'object' || !stored) return out;
  const raw = stored as Record<string, unknown>;
  for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    const value = raw[key];
    if (key === 'colors' || typeof value !== typeof DEFAULTS[key]) continue;
    const range = RANGES[key];
    if (CHOICES[key] && !CHOICES[key].includes(value as string)) continue;
    if (range && !Number.isFinite(value)) continue;
    (out as any)[key] = range ? Math.min(range[1], Math.max(range[0], value as number)) : value;
  }
  for (const type of ['light', 'dark'] as const) {
    const colors = (raw.colors as any)?.[type] ?? {};
    for (const [key] of ELEMENTS) if (isHex(colors[key])) out.colors[type][key] = colors[key];
  }
  return out;
}

// Nerd Fonts come first so that icons in diagrams and prompts have glyphs.
export const CODE_STACK = '"FiraCode Nerd Font Mono", "JetBrainsMono Nerd Font Mono", "JetBrainsMono NFM", "CaskaydiaCove Nerd Font Mono", "CaskaydiaMono NFM", "Hack Nerd Font Mono", "MesloLGS NF", "Symbols Nerd Font Mono", "Cascadia Mono", Consolas, monospace';
const BODY_STACK = '"Segoe UI", system-ui, sans-serif';
const UI_STACK = "'IBM Plex Sans', system-ui, sans-serif";

/** The chosen font first, with the usual ones behind it for missing glyphs. */
const stack = (font: string, rest: string) => (font ? `${JSON.stringify(font)}, ${rest}` : rest);

export function settingsVars(s: Settings, type: 'light' | 'dark', theme: Colors): Record<string, string> {
  const vars: Record<string, string> = {
    '--font-body': stack(s.bodyFont, BODY_STACK),
    '--font-heading': stack(s.headingFont, stack(s.bodyFont, BODY_STACK)),
    '--font-code': stack(s.codeFont, CODE_STACK),
    '--su-font': stack(s.uiFont, UI_STACK),
    '--font-size': `${s.fontSize}px`,
    '--print-size': `${s.printFontSize}pt`,
    '--line-height': String(s.lineHeight),
    '--page-width': PAGE_WIDTHS[s.pageWidth],
    '--page-padding': `${s.pagePadding}px`,
    '--heading-scale': String(s.headingScale),
    '--heading-rule': s.headingRule ? '1px' : '0',
    '--code-line-height': String(s.codeLineHeight),
    '--diagram-line-height': String(s.diagramLineHeight),
    '--code-ligatures': s.ligatures ? 'normal' : 'none',
    '--code-wrap': s.wrapCode ? 'pre-wrap' : 'pre',
  };
  for (const [key] of ELEMENTS) {
    // An empty value removes the variable, so the stylesheet's plain color applies.
    vars[`--c-${key}`] = s.colors[type][key] ?? (s.themeElements ? theme[key] ?? '' : '');
  }
  const bold = vars['--c-bold'] || 'var(--link)';
  vars['--bold-bg'] = s.boldHighlight ? `color-mix(in srgb, ${bold} 18%, transparent)` : 'transparent';
  return vars;
}
