/** The settings panel. It sits beside the document, so every change shows at once. */
import { invoke } from '@tauri-apps/api/core';
import { DEFAULTS, ELEMENTS, type Settings } from './settings';
import { compact } from './ui';
import { isThemeFile, type InstalledIconTheme } from './icon-theme';

interface Font { name: string; mono: boolean; }

type Key = Exclude<keyof Settings, 'colors'>;
type Control =
  | { key: Key; label: string; kind: 'switch' }
  | { key: Key; label: string; kind: 'slider'; min: number; max: number; step: number; unit?: string }
  | { key: Key; label: string; kind: 'select'; options: [string, string][] }
  | { key: Key; label: string; kind: 'font'; monoFirst?: boolean }
  | { key: Key; label: string; kind: 'icons' };

const SECTIONS: [string, Control[]][] = [
  ['Text', [
    { key: 'bodyFont', label: 'Document font', kind: 'font' },
    { key: 'headingFont', label: 'Heading font', kind: 'font' },
    { key: 'codeFont', label: 'Code and diagram font', kind: 'font', monoFirst: true },
    { key: 'uiFont', label: 'Interface font', kind: 'font' },
    { key: 'fontSize', label: 'Font size', kind: 'slider', min: 10, max: 28, step: 1, unit: 'px' },
    { key: 'lineHeight', label: 'Line spacing', kind: 'slider', min: 1.1, max: 2.4, step: 0.05 },
  ]],
  ['Page', [
    { key: 'pageWidth', label: 'Page width', kind: 'select', options: [['narrow', 'Narrow'], ['medium', 'Medium'], ['wide', 'Wide'], ['full', 'Full window']] },
    { key: 'pagePadding', label: 'Side padding', kind: 'slider', min: 8, max: 120, step: 4, unit: 'px' },
  ]],
  ['Headings and emphasis', [
    { key: 'themeElements', label: 'Color them from the theme', kind: 'switch' },
    { key: 'headingScale', label: 'Heading size', kind: 'slider', min: 0.7, max: 1.8, step: 0.05, unit: '×' },
    { key: 'headingRule', label: 'Line under H1 and H2', kind: 'switch' },
    { key: 'boldHighlight', label: 'Shade bold text', kind: 'switch' },
  ]],
  ['Code and diagrams', [
    { key: 'codeLineHeight', label: 'Code line spacing', kind: 'slider', min: 1, max: 2.2, step: 0.05 },
    { key: 'diagramLineHeight', label: 'Diagram line spacing', kind: 'slider', min: 1, max: 1.8, step: 0.05 },
    { key: 'ligatures', label: 'Font ligatures', kind: 'switch' },
    { key: 'wrapCode', label: 'Wrap long code lines', kind: 'switch' },
  ]],
  ['Printing', [
    { key: 'printOrientation', label: 'Orientation', kind: 'select', options: [['portrait', 'Portrait'], ['landscape', 'Landscape']] },
    { key: 'printMargin', label: 'Margins', kind: 'select', options: [['10', 'Narrow'], ['18', 'Normal'], ['25', 'Wide']] },
    { key: 'printColors', label: 'Colors', kind: 'select', options: [['light', 'Light (saves ink)'], ['screen', 'Match screen theme']] },
    { key: 'printFontSize', label: 'Font size', kind: 'slider', min: 7, max: 18, step: 0.5, unit: 'pt' },
    { key: 'printNumbers', label: 'Page numbers', kind: 'switch' },
  ]],
  ['Files', [
    { key: 'iconTheme', label: 'File icons', kind: 'icons' },
    { key: 'reopenFolder', label: 'Reopen the last folder', kind: 'switch' },
    { key: 'showAllFiles', label: 'Show non-Markdown files', kind: 'switch' },
    { key: 'liveReload', label: 'Reload when a file changes', kind: 'switch' },
  ]],
];

export interface SettingsHost {
  get(): Settings;
  set(next: Settings, changed: keyof Settings): void;
  themeType(): 'light' | 'dark';
  /** The color an element has when the user has not chosen one. */
  themeColor(key: string): string;
  pickTheme(): void;
  importTheme(): void;
  importIconTheme(): Promise<void>;
}

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}) =>
  Object.assign(document.createElement(tag), props);

function su(tag: string, attrs: Record<string, string>, text = ''): any {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  el.textContent = text;
  return el;
}

export class SettingsPage {
  private fonts: Font[] | undefined;
  private iconThemes: InstalledIconTheme[] = [];

  constructor(private root: HTMLElement, private host: SettingsHost) {}

  get open() {
    return !this.root.hidden;
  }

  close() {
    this.root.hidden = true;
  }

  async toggle() {
    if (this.open) return this.close();
    this.root.hidden = false;
    this.iconThemes = await invoke<InstalledIconTheme[]>('list_icon_themes').catch(() => []);
    this.fonts ??= await invoke<Font[]>('list_fonts').catch(() => []);
    this.draw();
  }

  private change<T extends Key>(key: T, value: Settings[T]) {
    this.host.set({ ...this.host.get(), [key]: value }, key);
  }

  private control(c: Control): HTMLElement {
    const value = this.host.get()[c.key];
    if (c.kind === 'switch') {
      const el = su('su-switch', value ? { checked: '' } : {}, c.label);
      el.addEventListener('su-change', (e: CustomEvent) => this.change(c.key, e.detail.checked));
      return el;
    }
    if (c.kind === 'slider') {
      const row = make('div', { className: 'setting-slider' });
      const out = make('output', { textContent: `${value}${c.unit ?? ''}` });
      const el = su('su-slider', { label: c.label, min: String(c.min), max: String(c.max), step: String(c.step), value: String(value) });
      el.addEventListener('su-change', (e: CustomEvent) => {
        out.textContent = `${e.detail.value}${c.unit ?? ''}`;
        this.change(c.key, Number(e.detail.value));
      });
      row.append(el, out);
      return row;
    }
    let options: [string, string][];
    if (c.kind === 'icons') {
      options = [['default', 'Built-in'], ...this.iconThemes.map((t): [string, string] => [t.id, t.label])];
      if (value && !this.iconThemes.some((t) => t.id === value)) {
        const name = value as string;
        options.push([name, isThemeFile(name) ? `Imported: ${name.split(/[\\/]/).pop()}` : `Not installed: ${name}`]);
      }
    } else if (c.kind === 'font') {
      const fonts = [...this.fonts!].sort((a, b) => (c.monoFirst ? Number(b.mono) - Number(a.mono) : 0));
      const names = fonts.map((f) => f.name);
      // A saved font that has since been removed stays listed.
      if (value && !names.includes(value as string)) names.unshift(value as string);
      options = [['default', 'Default'], ...names.map((n): [string, string] => [n, n])];
    } else {
      options = c.options;
    }
    const el = su('su-select', { label: c.label, options: JSON.stringify(options), value: String(value || 'default') });
    el.addEventListener('su-change', (e: CustomEvent) => {
      this.change(c.key, (e.detail.value === 'default' ? '' : e.detail.value) as never);
    });
    return el;
  }

  private colorRows(): HTMLElement[] {
    const type = this.host.themeType();
    const note = make('p', { className: 'setting-note', textContent: `Colors below apply to ${type} themes only.` });
    const rows = ELEMENTS.map(([key, label]) => {
      const row = make('div', { className: 'setting-color' });
      const own = this.host.get().colors[type][key];
      const picker = su('su-color-picker', { label, value: own ?? this.host.themeColor(key) });
      const reset = su('su-button', { kind: 'ghost', label: `Use the theme color for ${label}` }, 'Theme');
      if (!own) reset.setAttribute('disabled', '');
      const save = (color: string | undefined) => {
        const settings = structuredClone(this.host.get());
        if (color) settings.colors[type][key] = color;
        else delete settings.colors[type][key];
        this.host.set(settings, 'colors');
      };
      picker.addEventListener('su-change', (e: CustomEvent) => {
        reset.removeAttribute('disabled');
        save(e.detail.value);
      });
      reset.addEventListener('click', () => {
        if (reset.hasAttribute('disabled')) return;
        save(undefined);
        this.draw();
      });
      row.append(picker, reset);
      return row;
    });
    return [note, ...rows];
  }

  /** Builds the whole panel from the current settings. */
  draw() {
    if (!this.open || !this.fonts) return;
    const scroll = this.root.scrollTop;
    const head = make('div', { className: 'setting-head' });
    const close = su('su-button', { kind: 'ghost', id: 'close-settings' }, 'Close');
    close.addEventListener('click', () => this.close());
    head.append(make('h2', { textContent: 'Settings' }), close);

    const theme = su('su-button', { kind: 'tertiary' }, 'Choose color theme');
    theme.addEventListener('click', () => this.host.pickTheme());
    const imported = su('su-button', { kind: 'ghost' }, 'Import a VS Code theme');
    imported.addEventListener('click', () => this.host.importTheme());

    const sections = SECTIONS.map(([title, controls]) => {
      const section = make('section');
      section.append(make('h3', { textContent: title }), ...controls.map((c) => this.control(c)));
      if (title === 'Headings and emphasis') section.append(...this.colorRows());
      if (title === 'Files') {
        const icons = su('su-button', { kind: 'ghost' }, 'Import an icon theme file');
        icons.addEventListener('click', () => void this.host.importIconTheme().then(() => this.draw()));
        section.append(icons);
      }
      return section;
    });

    const reset = su('su-button', { kind: 'tertiary' }, 'Reset all settings');
    reset.addEventListener('click', () => {
      this.host.set(structuredClone(DEFAULTS), 'colors');
      this.draw();
    });

    this.root.replaceChildren(head, theme, imported, ...sections, reset);
    compact('#settings su-select', 'select { min-height: 30px !important; padding: 2px 8px !important; font-size: 13px; }');
    compact('#settings su-switch', '.row { min-height: 30px; padding: 0; font-size: 13px; }');
    compact('#settings su-slider', 'input[type=range] { height: 24px; min-height: 24px; }');
    compact('#settings su-color-picker', 'div { gap: 6px; } input[type=color] { width: 30px; height: 30px; } input[data-key=c] { min-height: 30px !important; padding: 2px 8px !important; font-size: 13px; }');
    compact('#settings su-button', 'button { min-height: 30px; font-size: 13px; padding: 0 10px !important; justify-content: center; }');
    this.root.scrollTop = scroll;
  }
}
