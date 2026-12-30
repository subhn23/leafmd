/** VS Code file icon themes: which icon a name gets, and the markup for it. */
import { invoke } from '@tauri-apps/api/core';
import { parseJsonc } from './theme';

type Map_ = Record<string, string>;
interface Associations {
  file?: string;
  folder?: string;
  folderExpanded?: string;
  fileExtensions?: Map_;
  fileNames?: Map_;
  languageIds?: Map_;
  folderNames?: Map_;
  folderNamesExpanded?: Map_;
}
interface Definition { iconPath?: string; fontCharacter?: string; fontColor?: string; fontSize?: string; fontId?: string; }
export interface IconThemeFile extends Associations {
  iconDefinitions: Record<string, Definition>;
  light?: Associations;
  fonts?: { id: string; size?: string; src: { path: string }[] }[];
  hidesExplorerArrows?: boolean;
  usesCurrentColor?: boolean;
}

// Some themes (Seti above all) match by VS Code language rather than extension.
const LANGUAGES: Map_ = {
  md: 'markdown', markdown: 'markdown', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascriptreact',
  ts: 'typescript', tsx: 'typescriptreact', json: 'json', jsonc: 'jsonc', py: 'python', rs: 'rust', go: 'go', java: 'java',
  c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp', cs: 'csharp', php: 'php', rb: 'ruby', swift: 'swift', kt: 'kotlin', dart: 'dart',
  html: 'html', htm: 'html', css: 'css', scss: 'scss', less: 'less', xml: 'xml', svg: 'xml', yml: 'yaml', yaml: 'yaml',
  toml: 'toml', ini: 'ini', gitignore: 'ignore', dockerignore: 'ignore', npmignore: 'ignore', sh: 'shellscript', bash: 'shellscript', ps1: 'powershell', bat: 'bat', cmd: 'bat', sql: 'sql',
  lua: 'lua', r: 'r', vue: 'vue', dockerfile: 'dockerfile', txt: 'plaintext', log: 'log', tex: 'latex',
};

const lower = (map?: Map_): Map_ => Object.fromEntries(Object.entries(map ?? {}).map(([k, v]) => [k.toLowerCase(), v]));

function normalise<T extends Associations>(a: T): T {
  return {
    ...a,
    fileExtensions: lower(a.fileExtensions), fileNames: lower(a.fileNames), languageIds: a.languageIds ?? {},
    folderNames: lower(a.folderNames), folderNamesExpanded: lower(a.folderNamesExpanded),
  };
}

export function parseIconTheme(text: string): IconThemeFile {
  const json = parseJsonc(text) as IconThemeFile;
  if (typeof json.iconDefinitions !== 'object') throw new Error('Not a VS Code file icon theme');
  return { ...normalise(json), light: json.light && normalise(json.light) };
}

/** VS Code's order: file name, then longest extension, then language, then the default. */
export function iconId(theme: IconThemeFile, name: string, folder: boolean, open: boolean, light: boolean): string | undefined {
  const sets = [light ? theme.light : undefined, theme].filter(Boolean) as Associations[];
  const find = (get: (a: Associations) => string | undefined) => {
    for (const set of sets) {
      const found = get(set);
      if (found) return found;
    }
  };
  const key = name.toLowerCase();
  if (folder) {
    return open
      ? find((a) => a.folderNamesExpanded?.[key]) ?? find((a) => a.folderExpanded) ?? find((a) => a.folder)
      : find((a) => a.folderNames?.[key]) ?? find((a) => a.folder);
  }
  const byName = find((a) => a.fileNames?.[key]);
  if (byName) return byName;
  const parts = key.split('.');
  for (let i = 1; i < parts.length; i++) {
    const extension = parts.slice(i).join('.');
    const found = find((a) => a.fileExtensions?.[extension]);
    if (found) return found;
  }
  const language = LANGUAGES[parts[parts.length - 1]];
  return (language && find((a) => a.languageIds?.[language])) || find((a) => a.file);
}

export interface InstalledIconTheme { id: string; label: string; path: string; }

/** The setting holds a file path for imported themes and a stable id for installed ones. */
export const isThemeFile = (value: string) => /^([a-z]:|[\\/])/i.test(value);

export async function iconThemePath(value: string): Promise<string> {
  if (isThemeFile(value)) return value;
  const found = (await invoke<InstalledIconTheme[]>('list_icon_themes')).find((t) => t.id === value);
  if (!found) throw new Error(`${value} is no longer installed`);
  return found.path;
}

let fontCount = 0;

/** A loaded theme. Icons are read the first time they are needed. */
export class IconSet {
  private cache = new Map<string, string>();
  private fonts = new Map<string, { family: string; size?: string }>();
  private pending: number | undefined;

  private constructor(private path: string, private theme: IconThemeFile, private onLoad: () => void) {}

  get hidesArrows() {
    return !!this.theme.hidesExplorerArrows;
  }

  static async load(path: string, onLoad: () => void): Promise<IconSet> {
    const set = new IconSet(path, parseIconTheme(await invoke<string>('read_text', { path })), onLoad);
    for (const font of set.theme.fonts ?? []) {
      const family = `leafmd-icons-${++fontCount}`;
      const data = await set.read(font.src[0].path);
      document.fonts.add(await new FontFace(family, `url(${data})`).load());
      set.fonts.set(font.id, { family, size: font.size });
    }
    return set;
  }

  private read(reference: string) {
    return invoke<string>('read_icon', { theme: this.path, reference });
  }

  /** Markup for a tree row, or undefined to use the built-in icon. */
  html(name: string, folder: boolean, open: boolean, light: boolean): string | undefined {
    const id = iconId(this.theme, name, folder, open, light);
    const def = id ? this.theme.iconDefinitions[id] : undefined;
    if (!id || !def) return undefined;
    const known = this.cache.get(id);
    if (known !== undefined) return known;

    if (def.fontCharacter) {
      const fallback = this.fonts.values().next().value;
      const font = (def.fontId && this.fonts.get(def.fontId)) || fallback;
      const code = parseInt(def.fontCharacter.replace(/^\\/, ''), 16);
      if (!font || !code) return undefined;
      const color = /^#[0-9a-f]{3,8}$/i.test(def.fontColor ?? '') ? `color:${def.fontColor};` : '';
      const size = def.fontSize ?? font.size ?? '';
      const scale = /^\d+(\.\d+)?%$/.test(size) ? `font-size:${size};` : '';
      const out = `<i class="ico" style="font-family:${font.family};${color}${scale}">&#x${code.toString(16)};</i>`;
      this.cache.set(id, out);
      return out;
    }

    if (!def.iconPath) return undefined;
    this.cache.set(id, '<i class="ico"></i>');
    this.read(def.iconPath).then((data) => {
      this.cache.set(id, this.theme.usesCurrentColor
        ? `<i class="ico mask" style="-webkit-mask-image:url(${data})"></i>`
        : `<img class="ico" alt="" src="${data}">`);
      // Many icons arrive together; redraw once.
      this.pending ??= window.setTimeout(() => {
        this.pending = undefined;
        this.onLoad();
      }, 30);
    }).catch((error) => console.warn(error));
    return this.cache.get(id);
  }
}
