import 'katex/dist/katex.min.css';
import { compact, icon, placeIcons, type IconName, type LeafTree } from './ui';
import { toast } from './vendor/sutra-ui/src/display.js';
import './styles.css';
import { Explorer, isInside, isMarkdown, MARKDOWN } from './explorer';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open, save } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import { bundledThemesInfo } from 'shiki';
import { activateTheme, buildDocument, settled, type ActiveTheme } from './render';
import { cssVars, loadVsCodeTheme, resolvePath, type VsTheme } from './theme';
import { slugify } from './markdown';
import { loadSettings, settingsVars, type ElementKey, type Settings } from './settings';
import { SettingsPage } from './settings-page';
import { IconSet, iconThemePath } from './icon-theme';
import { toHex } from './elements';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const content = $('content');
const scroller = $('scroller');
const palette = $('palette') as HTMLElement & { show(): void };
const panel = $('print-panel');
const preview = $<HTMLIFrameElement>('preview');

const PRINT_THEME = 'github-light';

const stored = <T>(key: string, fallback: T): T => {
  try { return JSON.parse(localStorage.getItem(key)!) ?? fallback; } catch { return fallback; }
};
const store = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
const read = (path: string) => invoke<string>('read_text', { path });
const fail = (message: string) => { toast(message, { status: 'negative', duration: 8000 }); };
const busy = (text: string) => { $('print-status').textContent = text; };
/** Value of a `su-select`. */
const chosen = (id: string) => ($(id) as HTMLElement & { value: string }).value;
const explorer = new Explorer($('tree') as unknown as LeafTree, (path) => void openFile(path), fail);

let docPath = '';
let source = '';
let theme: ActiveTheme;
let renderId = 0;
let settings: Settings = loadSettings(stored('settings', null));

/** Colors and preferences as CSS variables. Cheap, so it needs no re-rendering. */
function applyStyle(using: ActiveTheme = theme) {
  const vars = { ...cssVars(using.colors, using.type), ...settingsVars(settings, using.type, using.elements) };
  for (const [name, value] of Object.entries(vars)) document.documentElement.style.setProperty(name, value);
  document.documentElement.style.colorScheme = using.type;
  document.documentElement.dataset.theme = using.type;
}

async function render(using: ActiveTheme = theme) {
  const id = ++renderId;
  applyStyle(using);
  if (!docPath) {
    content.innerHTML = '<p class="empty">Open a Markdown file, or drop one here.</p>';
    return;
  }
  const fragment = await buildDocument(source, docPath, using);
  if (id !== renderId) return;
  const scroll = scroller.scrollTop;
  content.replaceChildren(fragment);
  scroller.scrollTop = scroll;
}

function showRecent() {
  const recent = stored<string[]>('recent', []);
  $('recent').setAttribute('items', JSON.stringify(recent.length ? recent : ['No recent files']));
}

function showTitle() {
  const name = docPath.split(/[\\/]/).pop();
  const folder = explorer.root.split(/[\\/]/).pop();
  const title = [name, folder, 'LeafMD'].filter(Boolean).join(' - ');
  $('title').textContent = title;
  void getCurrentWindow().setTitle(title);
}

async function openFile(path: string) {
  // Links resolve with "/", the folder tree uses "\".
  path = path.replace(/\//g, '\\');
  let text: string;
  try {
    text = await read(path);
  } catch (error) {
    fail(String(error));
    return;
  }
  // A preview of the previous file must not stay on screen, or be saved as this one.
  panel.hidden = true;
  await queued(async () => {
    docPath = path;
    source = text;
    scroller.scrollTop = 0;
    await render();
  });
  store('recent', [path, ...stored<string[]>('recent', []).filter((p) => p !== path)].slice(0, 12));
  showRecent();
  showTitle();
  await explorer.reveal(path);
  await invoke('watch_file', { path }).catch((e) => fail(`Live reload is off: ${e}`));
}

async function openFolder(path: string) {
  try {
    await explorer.open(path);
  } catch (error) {
    fail(`Could not open the folder: ${error}`);
    store('folder', '');
    return;
  }
  store('folder', explorer.root);
  const name = explorer.root.split(/[\\/]/).pop() || explorer.root;
  $('folder-name').textContent = name;
  $('folder-name').title = explorer.root;
  $('no-folder').hidden = true;
  showSidebar(true);
  showTitle();
  if (docPath) await explorer.reveal(docPath);
}

function showSidebar(visible: boolean) {
  document.body.classList.toggle('no-sidebar', !visible);
  store('sidebar', visible);
}
const toggleSidebar = () => showSidebar(document.body.classList.contains('no-sidebar'));

function sidebarWidth(width: number) {
  const value = Math.min(Math.max(width, 160), Math.round(window.innerWidth * 0.6));
  document.documentElement.style.setProperty('--sidebar', `${value}px`);
  store('sidebar-width', value);
}

let folderTimer: number | undefined;
function scheduleFolderRefresh(changed: string[]) {
  // Changes in folders that were never opened, such as during an install, are ignored.
  if (!changed.some((dir) => explorer.isLoaded(dir))) return;
  // Not restarted by new events, so a busy folder cannot postpone it for ever.
  folderTimer ??= window.setTimeout(() => {
    folderTimer = undefined;
    void explorer.refresh();
  }, 300);
}

let reloadTimer: number | undefined;
function scheduleReload() {
  if (!settings.liveReload) return;
  clearTimeout(reloadTimer);
  reloadTimer = window.setTimeout(() => {
    // Queued behind print jobs, so a save cannot swap the theme mid-print.
    printQueue = printQueue.then(async () => {
      const next = await read(docPath);
      if (next !== source) { source = next; await render(); }
    }).catch(() => { /* The editor is mid-save; the next event retries. */ });
  }, 150);
}

async function setTheme(value: string, remember = true) {
  await queued(() => applyTheme(value, remember));
  void refreshPreview();
}

async function applyTheme(value: string, remember: boolean) {
  try {
    const custom = stored<VsTheme | null>('custom-theme', null);
    theme = await activateTheme(value === 'custom' && custom ? custom : value === 'custom' ? PRINT_THEME : value);
  } catch (error) {
    fail(`Could not load the theme: ${error}`);
    theme = await activateTheme(PRINT_THEME);
  }
  if (remember) store('theme', value);
  await render();
  // Icon themes have separate icons for light color themes.
  tree.update();
  settingsPage.draw();
}

const IMPORT = 'Import VS Code theme file…';

/** Label shown in the theme list, mapped to the value `setTheme` takes. */
function themeChoices(): Map<string, string> {
  const custom = stored<VsTheme | null>('custom-theme', null);
  return new Map([
    ...(custom ? [[`Imported: ${custom.name}`, 'custom'] as const] : []),
    ...bundledThemesInfo.map((t) => [t.displayName, t.id] as const),
  ]);
}

function pickTheme() {
  palette.setAttribute('commands', JSON.stringify([IMPORT, ...themeChoices().keys()]));
  palette.show();
}

async function importTheme() {
  const path = await open({ filters: [{ name: 'VS Code theme', extensions: ['json', 'jsonc'] }] });
  if (!path) return;
  try {
    store('custom-theme', await loadVsCodeTheme(path, read));
    await setTheme('custom');
  } catch (error) {
    fail(`Could not import the theme: ${(error as Error).message ?? error}`);
  }
}

async function pickFile() {
  const path = await open({ filters: [{ name: 'Markdown', extensions: MARKDOWN }] });
  if (path) await openFile(path);
}

async function pickFolder() {
  const path = await open({ directory: true });
  if (path) await openFolder(path);
}

function zoom(step: number | null) {
  const value = step === null ? 1 : Math.min(2, Math.max(0.6, stored('zoom', 1) + step));
  store('zoom', value);
  document.documentElement.style.setProperty('--zoom', String(value));
}

// ---- Printing ----

interface PrintOptions { landscape: boolean; margin: number; numbers: boolean; light: boolean; }

const printOptions = (): PrintOptions => ({
  landscape: chosen('orientation') === 'landscape',
  margin: Number(chosen('margins')),
  numbers: ($('numbers') as HTMLElement & { checked: boolean }).checked,
  light: chosen('print-colors') === 'light',
});

/** Shrinks text drawings until their longest line fits the paper, since they cannot wrap. */
function fitDiagrams(o: PrintOptions) {
  const pageMm = (o.landscape ? 297 : 210) - 2 * o.margin;
  // Page width in CSS pixels, less the padding of the block.
  const room = (pageMm * 96) / 25.4 - 36;
  const pen = document.createElement('canvas').getContext('2d')!;
  for (const pre of content.querySelectorAll<HTMLElement>('pre.ascii')) {
    pen.font = `100px ${getComputedStyle(pre.querySelector('code') ?? pre).fontFamily}`;
    const longest = Math.max(...(pre.textContent ?? '').split('\n').map((line) => pen.measureText(line).width));
    const normal = (settings.printFontSize * 0.9 * 96) / 72;
    pre.style.setProperty('--fit', `${Math.min(normal, (room / longest) * 100 * 0.98)}px`);
  }
}

/** Puts the page into its print form and returns a function that restores it. */
async function preparePrint(o: PrintOptions): Promise<() => Promise<void>> {
  const printing = o.light ? await activateTheme(PRINT_THEME) : theme;
  await render(printing);
  const vars = cssVars(printing.colors, printing.type);
  const footer = o.numbers
    ? `@bottom-center { content: counter(page) " / " counter(pages); font: 8pt "Segoe UI"; color: ${printing.type === 'dark' ? '#bbb' : '#555'}; }`
    : '';
  $('page-style').textContent = `@page { size: A4 ${o.landscape ? 'landscape' : 'portrait'}; margin: ${o.margin}mm; background: ${vars['--bg']}; ${footer} }`;
  // Tall images and diagrams must fit on one page in either orientation.
  const pageHeight = (o.landscape ? 210 : 297) - 2 * o.margin;
  document.documentElement.style.setProperty('--print-max-height', `${pageHeight - 8}mm`);
  const closed = [...content.querySelectorAll('details:not([open])')] as HTMLDetailsElement[];
  closed.forEach((d) => { d.open = true; });
  await settled(content);
  fitDiagrams(o);
  return async () => {
    closed.forEach((d) => { d.open = false; });
    await render();
  };
}

let printQueue: Promise<unknown> = Promise.resolve();
/**
 * Runs anything that redraws the page one at a time, so a print job is never
 * disturbed. Never call it from inside a queued job: it would wait on itself.
 */
function queued(work: () => Promise<void>): Promise<void> {
  const job = printQueue.then(work);
  printQueue = job.catch(() => {});
  return job;
}

function exportPdf(path: string | null, o: PrintOptions): Promise<void> {
  return queued(async () => {
    const restore = await preparePrint(o);
    try {
      await invoke('export_pdf', { path, landscape: o.landscape, marginMm: o.margin });
    } finally {
      await restore();
    }
  });
}

async function refreshPreview() {
  if (panel.hidden || !docPath) return;
  busy('Building preview…');
  try {
    await exportPdf(null, printOptions());
    const bytes = await invoke<ArrayBuffer>('read_pdf_preview');
    URL.revokeObjectURL(preview.src);
    preview.src = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    busy('');
  } catch (error) {
    busy('');
    alertInPanel(String(error));
  }
}

function alertInPanel(text: string) {
  preview.removeAttribute('src');
  preview.srcdoc = `<p style="font-family:sans-serif">${text.replace(/[<&]/g, '')}</p>`;
}

function printDefaults() {
  const value = (id: string, v: string) => { ($(id) as HTMLElement & { value: string }).value = v; };
  value('orientation', settings.printOrientation);
  value('margins', settings.printMargin);
  value('print-colors', settings.printColors);
  ($('numbers') as HTMLElement & { checked: boolean }).checked = settings.printNumbers;
}

async function showPrintPanel() {
  if (!docPath) return;
  settingsPage.close();
  if (panel.hidden) printDefaults();
  preview.removeAttribute('srcdoc');
  panel.hidden = false;
  await refreshPreview();
}

async function savePdf() {
  const path = await save({ defaultPath: docPath.replace(/\.[^.\\/]*$/, '') + '.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (!path) return;
  try {
    await exportPdf(path, printOptions());
    toast(`Saved ${path}`, { status: 'positive' });
    panel.hidden = true;
  } catch (error) {
    alertInPanel(String(error));
  }
}

function systemPrint() {
  // Stays in the queue until the dialog closes, so a live reload cannot change the page.
  printQueue = printQueue.then(async () => {
    const restore = await preparePrint(printOptions());
    try {
      const closed = new Promise((done) => window.addEventListener('afterprint', done, { once: true }));
      window.print();
      await closed;
    } finally {
      await restore();
    }
  }).catch((error) => fail(String(error)));
}

// ---- Events ----

content.addEventListener('click', (event) => {
  const link = (event.target as Element).closest('a, area');
  if (!link) return;
  event.preventDefault();
  const href = link.getAttribute('href') ?? link.getAttribute('xlink:href') ?? '';
  if (href.startsWith('#')) {
    const id = decodeURIComponent(href.slice(1));
    const target = [id, `user-content-${id}`, `user-content-${slugify(id)}`]
      .map((i) => document.getElementById(i)).find((e) => e && content.contains(e));
    target?.scrollIntoView();
  } else if (/^(https?:|mailto:)/i.test(href)) {
    void openUrl(href);
  } else if (!/^([a-z][a-z0-9+.-]+:|\\\\|\/\/)/i.test(href)) {
    const file = decodeURIComponent(href.replace(/[?#].*$/, ''));
    if (MARKDOWN.includes(file.split('.').pop()!.toLowerCase())) void openFile(resolvePath(docPath, file));
  }
});
content.addEventListener('auxclick', (event) => event.preventDefault());

const tree = $('tree') as unknown as LeafTree & { update(): void };
let iconRequest = 0;

async function applyIconTheme() {
  const id = ++iconRequest;
  const path = settings.iconTheme;
  let set: IconSet | undefined;
  if (path) {
    try {
      set = await IconSet.load(await iconThemePath(path), () => tree.update());
    } catch (error) {
      fail(`Could not load the icon theme: ${(error as Error).message ?? error}`);
    }
  }
  if (id !== iconRequest) return;
  tree.iconSet = set && {
    hidesArrows: set.hidesArrows,
    html: (name, folder, open) => set.html(name, folder, open, theme.type === 'light'),
  };
  tree.update();
}

async function importIconTheme() {
  const path = await open({ filters: [{ name: 'VS Code icon theme', extensions: ['json', 'jsonc'] }] });
  if (!path) return;
  try {
    // Only a file that loads is remembered.
    await IconSet.load(path, () => {});
  } catch (error) {
    fail(`Could not import the icon theme: ${(error as Error).message ?? error}`);
    return;
  }
  setSettings({ ...settings, iconTheme: path }, 'iconTheme');
}

function setSettings(next: Settings, changed: keyof Settings) {
  const icons = settings.iconTheme;
  settings = loadSettings(next);
  if (settings.iconTheme !== icons) void applyIconTheme();
  store('settings', settings);
  applyStyle();
  if (changed === 'showAllFiles' || changed === 'colors') {
    explorer.showAll = settings.showAllFiles;
    void explorer.refresh();
  }
}

const settingsPage = new SettingsPage($('settings'), {
  get: () => settings,
  set: setSettings,
  themeType: () => theme.type,
  themeColor: (key) => {
    const fallback = key === 'mark' ? '#ffd54a' : key === 'link' ? cssVars(theme.colors, theme.type)['--link'] : cssVars(theme.colors, theme.type)['--fg'];
    return theme.elements[key as ElementKey] ?? toHex(fallback) ?? '#808080';
  },
  pickTheme,
  importTheme: () => void importTheme(),
  importIconTheme,
});

let chord = false;
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (!panel.hidden) panel.hidden = true;
    else settingsPage.close();
  }
  if (!event.ctrlKey) return;
  const key = event.key.toLowerCase();
  if (key === 'control') return;
  if (chord && (key === 't' || key === 'o')) {
    event.preventDefault();
    chord = false;
    if (key === 't') pickTheme(); else void pickFolder();
    return;
  }
  chord = key === 'k';
  const actions: Record<string, () => unknown> = {
    k: () => {}, o: pickFile, p: showPrintPanel, b: toggleSidebar, ',': () => settingsPage.toggle(),
    '=': () => zoom(0.1), '+': () => zoom(0.1), '-': () => zoom(-0.1), '0': () => zoom(null),
  };
  if (actions[key]) { event.preventDefault(); void actions[key](); }
});

const onClick = (id: string, run: () => unknown) => $(id).addEventListener('click', () => void run());
onClick('toggle-sidebar', toggleSidebar);
onClick('open', pickFile);
onClick('open-folder', pickFolder);
onClick('choose-folder', pickFolder);
onClick('theme', pickTheme);
onClick('zoom-in', () => zoom(0.1));
onClick('zoom-out', () => zoom(-0.1));
onClick('print', showPrintPanel);
onClick('settings-button', () => settingsPage.toggle());
onClick('refresh', () => explorer.refresh());
onClick('collapse', () => explorer.collapse());
onClick('save-pdf', savePdf);
onClick('system-print', systemPrint);
onClick('close-print', () => { panel.hidden = true; });
onClick('win-min', () => getCurrentWindow().minimize());
onClick('win-max', () => getCurrentWindow().toggleMaximize());
onClick('win-close', () => getCurrentWindow().close());

$('recent').addEventListener('su-select', (event) => {
  const path = (event as CustomEvent).detail.item;
  if (stored<string[]>('recent', []).includes(path)) void openFile(path);
});
palette.addEventListener('su-run', (event) => {
  const label = (event as CustomEvent).detail.command;
  if (label === IMPORT) void importTheme();
  else void setTheme(themeChoices().get(label) ?? PRINT_THEME);
});
for (const id of ['orientation', 'margins', 'numbers', 'print-colors']) {
  $(id).addEventListener('su-change', () => void refreshPreview());
}

$('sash').addEventListener('pointerdown', (event) => {
  const sash = event.currentTarget as HTMLElement;
  sash.setPointerCapture(event.pointerId);
  sash.onpointermove = (e) => sidebarWidth(e.clientX);
  sash.onpointerup = sash.onpointercancel = () => { sash.onpointermove = null; };
});

/** Fits the library's touch-sized controls to a desktop title bar and panel. */
function dressChrome() {
  placeIcons();
  for (const button of document.querySelectorAll<HTMLElement>('[data-button-icon]')) {
    const mark = icon(button.dataset.buttonIcon as IconName, 14);
    mark.setAttribute('slot', 'icon');
    button.append(mark);
  }
  compact('#titlebar su-icon-button, .side-head su-icon-button', 'button { min-width: 28px; min-height: 28px; width: 28px; height: 28px; }');
  compact('.window su-icon-button', 'button { width: 46px; height: 36px; min-height: 36px; }');
  compact('#win-close', 'button.quiet:hover:not(:disabled) { background: #c42b1c; color: #fff; }');
  compact('su-menu', '.panel { max-width: 70vw; max-height: 60vh; overflow: auto; } button { min-height: 28px; font-size: 13px; white-space: nowrap; }');
  compact('su-select', 'select { min-height: 30px !important; padding: 2px 8px !important; font-size: 13px; }');
  compact('su-checkbox', '.row { min-height: 30px; padding: 0; gap: 8px; font-size: 13px; } input[type=checkbox] { width: 16px; height: 16px; }');
  compact('su-button', 'button { min-height: 30px; gap: 8px; font-size: 13px; } button.primary, button.tertiary, button.ghost { padding: 0 12px; }');
}

async function watchMaximize() {
  const win = getCurrentWindow();
  const show = async () => {
    const max = await win.isMaximized();
    $('win-max').replaceChildren(icon(max ? 'restore' : 'maximize'));
    $('win-max').setAttribute('label', max ? 'Restore' : 'Maximize');
  };
  await win.onResized(() => void show());
  await show();
}

// ---- Start ----

interface LaunchArgs { file: string | null; folder: string | null; exportPdf: string | null; landscape: boolean; theme: string | null; }

async function start() {
  const args = await invoke<LaunchArgs>('launch_args');
  dressChrome();
  showRecent();
  zoom(0);
  explorer.showAll = settings.showAllFiles;
  const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  let wanted = stored('theme', dark ? 'github-dark' : 'github-light');
  if (args.exportPdf) wanted = PRINT_THEME;
  await setTheme(wanted, !args.exportPdf);

  if (args.exportPdf) {
    try {
      if (!args.file) throw new Error('No Markdown file was given');
      source = await read(args.file);
      docPath = args.file;
      if (args.theme) {
        theme = await activateTheme(/\.jsonc?$/i.test(args.theme) ? await loadVsCodeTheme(args.theme, read) : args.theme);
      }
      await exportPdf(args.exportPdf, {
        landscape: args.landscape || settings.printOrientation === 'landscape',
        margin: Number(settings.printMargin), numbers: settings.printNumbers, light: !args.theme,
      });
      await invoke('exit_app', { code: 0, message: null });
    } catch (error) {
      await invoke('exit_app', { code: 1, message: String(error) });
    }
    return;
  }

  await watchMaximize();
  await listen('file-changed', scheduleReload);
  await listen<string[]>('folder-changed', (event) => scheduleFolderRefresh(event.payload));
  await getCurrentWebview().onDragDropEvent(async (event) => {
    if (event.payload.type !== 'drop') return;
    for (const path of event.payload.paths) {
      if (await invoke<boolean>('is_dir', { path })) return void openFolder(path);
      if (isMarkdown(path)) return void openFile(path);
    }
  });

  await applyIconTheme();
  sidebarWidth(stored('sidebar-width', 240));
  showSidebar(stored('sidebar', true));
  // With a file on the command line, reuse the last folder only if the file is inside it.
  const last = stored<string>('folder', '');
  const folder = args.folder
    ?? (settings.reopenFolder && last && (!args.file || isInside(args.file, last)) ? last : null);
  if (folder) await openFolder(folder);
  if (args.file) await openFile(args.file);
}

void start();
