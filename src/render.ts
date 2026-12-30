import { invoke } from '@tauri-apps/api/core';
import { bundledLanguages, createHighlighter, createJavaScriptRegexEngine, type Highlighter } from 'shiki';
import { renderMarkdown } from './markdown';
import { cssVars, type VsTheme } from './theme';
import { CODE_SAMPLE, MARKDOWN_SAMPLE, elementColors } from './elements';
import type { Colors } from './settings';

export interface ActiveTheme {
  /** Name registered with the highlighter. */
  id: string;
  type: 'light' | 'dark';
  colors: Record<string, string | undefined>;
  /** Colors for headings, bold text and so on. */
  elements: Colors;
}

let highlighter: Highlighter | undefined;
let customCount = 0;
let diagramCount = 0;

async function getHighlighter(): Promise<Highlighter> {
  highlighter ??= await createHighlighter({
    themes: [],
    langs: [],
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  });
  return highlighter;
}

export async function activateTheme(choice: string | VsTheme): Promise<ActiveTheme> {
  const h = await getHighlighter();
  let id: string;
  if (typeof choice === 'string') {
    await h.loadTheme(choice as any);
    id = choice;
  } else {
    id = `custom-${++customCount}`;
    await h.loadTheme({
      name: id,
      type: choice.type,
      colors: choice.colors,
      settings: choice.tokenColors as any,
    });
  }
  const theme = h.getTheme(id);
  const colors = typeof choice === 'string'
    ? { 'editor.background': theme.bg, 'editor.foreground': theme.fg, ...theme.colors }
    : choice.colors;
  await h.loadLanguage('markdown', 'javascript');
  const tokens = (text: string, lang: 'markdown' | 'javascript') => h.codeToTokensBase(text, { lang, theme: id as any }).flat();
  const vars = cssVars(colors, theme.type);
  const elements = elementColors(
    tokens(MARKDOWN_SAMPLE, 'markdown'), tokens(CODE_SAMPLE, 'javascript'), vars['--bg'], vars['--fg'], vars['--link'],
  );
  return { id, type: theme.type, colors, elements };
}

async function drawDiagrams(root: DocumentFragment, theme: ActiveTheme) {
  const blocks = [...root.querySelectorAll('code.language-mermaid')];
  if (!blocks.length) return;
  const { default: mermaid } = await import('mermaid');
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: theme.type === 'dark' ? 'dark' : 'default' });
  for (const code of blocks) {
    const id = `mermaid-${++diagramCount}`;
    const box = document.createElement('div');
    box.className = 'diagram';
    try {
      box.innerHTML = (await mermaid.render(id, code.textContent ?? '')).svg;
      code.parentElement!.replaceWith(box);
    } catch (error) {
      document.getElementById(`d${id}`)?.remove();
      box.className = 'render-error';
      box.textContent = `Diagram error: ${(error as Error).message}`;
      code.parentElement!.before(box);
    }
  }
}

/** Text drawings must never wrap, and need tight lines so vertical strokes join. */
export function isDiagram(lang: string, text: string): boolean {
  if (/^(ascii|diagram|ditaa|art|tree)$/.test(lang)) return true;
  if (lang && !/^(text|txt|plaintext)$/.test(lang)) return false;
  return /[\u2500-\u259F]/.test(text) || (text.match(/\+-{2,}|-{2,}\+|-{2,}>|<-{2,}|^\s*\|.*\|\s*$/gm)?.length ?? 0) >= 2;
}

async function highlight(root: DocumentFragment, theme: ActiveTheme) {
  const h = await getHighlighter();
  for (const code of root.querySelectorAll('pre > code')) {
    if (code.classList.contains('language-mermaid')) continue;
    const name = /language-(\S+)/.exec(code.className)?.[1]?.toLowerCase() ?? '';
    let lang = 'text';
    if (Object.hasOwn(bundledLanguages, name)) {
      await h.loadLanguage(name as any);
      lang = name;
    }
    const text = (code.textContent ?? '').replace(/\n$/, '');
    const holder = document.createElement('template');
    holder.innerHTML = h.codeToHtml(text, { lang, theme: theme.id });
    const pre = holder.content.firstElementChild as HTMLElement;
    pre.style.removeProperty('background-color');
    if (isDiagram(name, text)) {
      pre.classList.add('ascii');
      pre.dir = 'ltr';
    }
    // Short blocks stay on one printed page; long ones may split.
    if (text.split('\n').length <= 30) pre.classList.add('keep');
    code.parentElement!.replaceWith(pre);
  }
}

async function loadImages(root: DocumentFragment, docPath: string) {
  await Promise.all([...root.querySelectorAll('img')].map(async (img) => {
    const src = img.dataset.src ?? '';
    delete img.dataset.src;
    if (!src) return;
    try {
      if (/^(https:|data:)/i.test(src)) img.src = src;
      else if (/^\/\/[^/]/.test(src)) img.src = `https:${src}`;
      else if (/^[a-z][a-z0-9+.-]+:/i.test(src)) throw new Error('blocked address');
      else {
        const reference = decodeURIComponent(src.replace(/[?#].*$/, ''));
        img.src = await invoke<string>('read_image', { doc: docPath, reference });
      }
    } catch (error) {
      img.alt = `${img.alt || 'Image'} (could not load: ${src})`;
      console.warn(error);
    }
  }));
}

export async function buildDocument(source: string, docPath: string, theme: ActiveTheme): Promise<DocumentFragment> {
  const root = renderMarkdown(source);
  await drawDiagrams(root, theme);
  await highlight(root, theme);
  await loadImages(root, docPath);
  return root;
}

/** Resolves once fonts and images are ready, or after a time limit. */
export async function settled(container: HTMLElement, timeoutMs = 15000): Promise<void> {
  const images = [...container.querySelectorAll('img')]
    .filter((img) => img.src && !img.complete)
    .map((img) => new Promise((done) => { img.onload = img.onerror = done; }));
  await Promise.race([
    Promise.all([document.fonts.ready, ...images]),
    new Promise((done) => setTimeout(done, timeoutMs)),
  ]);
  await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 50)));
}
