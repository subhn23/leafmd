import MarkdownIt from 'markdown-it';
import anchor from 'markdown-it-anchor';
import footnote from 'markdown-it-footnote';
import taskLists from 'markdown-it-task-lists';
import mark from 'markdown-it-mark';
import katexPlugin from '@vscode/markdown-it-katex';
import DOMPurify from 'dompurify';

export function slugify(text: string): string {
  // \p{M} keeps vowel signs in Indic and other scripts.
  return text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
}

const md = new MarkdownIt({ html: true, linkify: true })
  .use(anchor, { slugify })
  .use(footnote)
  .use(taskLists)
  .use(mark)
  .use((katexPlugin as any).default ?? katexPlugin, { throwOnError: false, enableFencedBlocks: true });

// Each block picks its own direction, so right-to-left scripts read correctly.
const DIRECTED = new Set(['paragraph_open', 'heading_open', 'list_item_open', 'blockquote_open', 'th_open', 'td_open', 'bullet_list_open', 'ordered_list_open', 'table_open']);
md.core.ruler.push('dir_auto', (state) => {
  for (const token of state.tokens) if (DIRECTED.has(token.type)) token.attrSet('dir', 'auto');
});

// GitHub alerts: a quote starting with [!NOTE], [!TIP], [!IMPORTANT], [!WARNING] or [!CAUTION].
md.core.ruler.after('block', 'alerts', (state) => {
  const tokens = state.tokens;
  for (let i = 0; i + 2 < tokens.length; i++) {
    if (tokens[i].type !== 'blockquote_open' || tokens[i + 2].type !== 'inline') continue;
    const found = /^\[!(note|tip|important|warning|caution)\][ \t]*(\n|$)/i.exec(tokens[i + 2].content);
    if (!found) continue;
    const kind = found[1].toLowerCase();
    tokens[i].attrJoin('class', `alert alert-${kind}`);
    tokens[i + 2].content = tokens[i + 2].content.slice(found[0].length);
    const title = new state.Token('html_block', '', 0);
    title.content = `<p class="alert-title">${kind[0].toUpperCase()}${kind.slice(1)}</p>`;
    tokens.splice(i + 1, 0, title);
  }
});

DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
  // Keep Windows drive paths on images; DOMPurify reads "C:" as an unknown protocol.
  if (node.nodeName === 'IMG' && data.attrName === 'src' && /^[a-z]:/i.test(data.attrValue)) data.forceKeepAttr = true;
});

/**
 * Returns sanitized, inert content. Image sources are moved to `data-src`
 * so nothing is fetched until the caller decides how to load it.
 */
export function renderMarkdown(source: string): DocumentFragment {
  const body = source.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
  const clean = DOMPurify.sanitize(md.render(body), {
    ADD_TAGS: ['semantics', 'annotation'],
    FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', 'video', 'audio', 'source', 'dialog'],
    FORBID_ATTR: ['srcset', 'autofocus', 'background', 'poster'],
    SANITIZE_NAMED_PROPS: true,
  });
  const template = document.createElement('template');
  template.innerHTML = clean;
  const root = template.content;
  for (const img of root.querySelectorAll('img')) {
    img.dataset.src = img.getAttribute('src') ?? '';
    img.removeAttribute('src');
  }
  for (const input of root.querySelectorAll('input')) {
    if (input.type !== 'checkbox') input.remove();
    else input.disabled = true;
  }
  // Sanitizing prefixes ids, so point in-page links at the new ids (needed in PDFs).
  for (const link of root.querySelectorAll('a[href^="#"]')) {
    const id = `user-content-${decodeURIComponent(link.getAttribute('href')!.slice(1))}`;
    if (root.getElementById(id)) link.setAttribute('href', `#${id}`);
  }
  for (const table of root.querySelectorAll('table')) {
    const wrap = document.createElement('div');
    wrap.className = 'table-wrap';
    table.replaceWith(wrap);
    wrap.append(table);
  }
  return root;
}
