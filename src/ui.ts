/** sutra_ui web components, plus the few things an editor-style shell needs on top. */
import './vendor/sutra-ui/src/sutra.css';
import './vendor/sutra-ui/src/inputs.js';
import './vendor/sutra-ui/src/overlays.js';
import './vendor/sutra-ui/src/navigation.js';
import {
  ChevronDown, ChevronRight, ChevronsDownUp, Copy, File, FileCode, FileImage, FileText, FolderClosed, FolderOpen,
  History, Minus, PanelLeft, Palette, Printer, RefreshCw, Save, Settings, Square, X, ZoomIn, ZoomOut, createElement,
  type IconNode,
} from 'lucide';

const ICONS = {
  'chevron-down': ChevronDown, 'chevron-right': ChevronRight, collapse: ChevronsDownUp, restore: Copy,
  file: File, code: FileCode, image: FileImage, text: FileText, folder: FolderClosed, 'folder-open': FolderOpen,
  history: History, minimize: Minus, sidebar: PanelLeft, palette: Palette, print: Printer, refresh: RefreshCw,
  save: Save, settings: Settings, maximize: Square, close: X, 'zoom-in': ZoomIn, 'zoom-out': ZoomOut,
} satisfies Record<string, IconNode>;

export type IconName = keyof typeof ICONS;

export function icon(name: IconName, size = 16): SVGElement {
  return createElement(ICONS[name], { width: size, height: size, 'aria-hidden': 'true' });
}

/** Puts an icon into every element that names one with `data-icon`. */
export function placeIcons() {
  for (const el of document.querySelectorAll<HTMLElement>('[data-icon]')) {
    el.prepend(icon(el.dataset.icon as IconName));
  }
}

/** The components are sized for touch (48px); a desktop shell needs them tighter. */
export function compact(selector: string, css: string) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  for (const el of document.querySelectorAll(selector)) {
    el.shadowRoot!.adoptedStyleSheets = [...el.shadowRoot!.adoptedStyleSheets, sheet];
  }
}

export interface TreeNode {
  id: string;
  label: string;
  folder: boolean;
  openable: boolean;
  /** Undefined until the folder has been read. */
  children?: TreeNode[];
}

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const svg = (name: IconName) => icon(name, 15).outerHTML;

function fileIcon(name: string): IconName {
  if (/\.(md|markdown|mdown|mkd|txt)$/i.test(name)) return 'text';
  if (/\.(png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i.test(name)) return 'image';
  if (/\.(js|ts|jsx|tsx|json|jsonc|rs|py|go|dart|java|c|h|cpp|cs|html|css|sh|ps1|ya?ml|toml|xml|sql)$/i.test(name)) return 'code';
  return 'file';
}

const SuTree = customElements.get('su-tree') as any;

/** `su-tree` with icons, indentation and folders that are read when first opened. */
export class LeafTree extends SuTree {
  static styles = `
    ul { list-style: none; margin: 0; padding: 0; }
    button { display: flex; align-items: center; gap: 4px; width: 100%; min-width: 0; min-height: 24px; height: 24px;
             padding: 0 8px 0 0; font-size: 13px; white-space: nowrap; color: var(--side-fg); }
    button span { overflow: hidden; text-overflow: ellipsis; }
    button svg { flex: none; opacity: .85; }
    button.quiet:hover:not(:disabled) { background: var(--hover-bg); }
    button[aria-current=true], button[aria-current=true]:hover:not(:disabled) { background: var(--selected-bg); color: var(--selected-fg); }
    button.dim span { opacity: .6; }
    .gap { width: 15px; flex: none; }
    .ico { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 16px; height: 16px; font-style: normal; font-weight: normal; line-height: 16px; -webkit-font-smoothing: antialiased; }
    .mask { background: currentColor; -webkit-mask-size: contain; -webkit-mask-repeat: no-repeat; -webkit-mask-position: center; }`;

  data: TreeNode[] = [];
  /** A VS Code icon theme, when one is chosen. */
  iconSet?: { hidesArrows: boolean; html(name: string, folder: boolean, open: boolean): string | undefined };
  declare _open: Set<string>;
  declare _selected: string;
  declare update: () => void;
  declare emit: (name: string, detail: unknown) => void;

  items(nodes: TreeNode[], depth = 0): string {
    return `<ul role="${depth ? 'group' : 'tree'}">${nodes.map((n) => {
      const open = n.folder && this._open.has(n.id);
      return `<li role="none"><button type="button" role="treeitem" class="quiet${n.folder || n.openable ? '' : ' dim'}"
        data-key="${esc(n.id)}" title="${esc(n.id)}" style="padding-left:${6 + depth * 12}px"
        aria-current="${n.id === this._selected}" ${n.folder ? `aria-expanded="${open}"` : ''}>
        ${this.iconSet?.hidesArrows ? '' : n.folder ? svg(open ? 'chevron-down' : 'chevron-right') : '<i class="gap"></i>'}
        ${this.iconSet?.html(n.label, n.folder, open) ?? svg(n.folder ? (open ? 'folder-open' : 'folder') : fileIcon(n.label))}<span>${esc(n.label)}</span></button>
        ${open && n.children ? this.items(n.children, depth + 1) : ''}</li>`;
    }).join('')}</ul>`;
  }

  render() {
    this._open ??= new Set();
    return this.items(this.data);
  }

  wire() {
    super.wire();
    // Ask for the contents of any folder that is open but not read yet.
    const pending = (nodes: TreeNode[]) => {
      for (const n of nodes) {
        if (!n.folder || !this._open.has(n.id)) continue;
        if (n.children) pending(n.children);
        else queueMicrotask(() => this.emit('leaf-load', { id: n.id }));
      }
    };
    pending(this.data);
  }
}
(LeafTree as any).observedAttributes = [];
customElements.define('leaf-tree', LeafTree as any);

const SuPalette = customElements.get('su-command-palette') as any;

/** `su-command-palette` with arrow-key movement, as in VS Code's quick pick. */
class LeafPalette extends SuPalette {
  static styles = `${SuPalette.styles}
    dialog { margin-top: 48px; padding: 8px; width: min(520px, calc(100vw - 32px)); }
    input { min-height: 32px !important; padding: 4px 10px !important; }
    ul { max-height: 50vh; overflow-y: auto; }
    li button { min-height: 28px; font-size: 13px; }`;

  wire() {
    super.wire();
    const root = (this as unknown as HTMLElement).shadowRoot!;
    root.querySelector('dialog')!.addEventListener('keydown', (event) => {
      const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
      if (!step) return;
      event.preventDefault();
      const stops = [root.querySelector('input')!, ...root.querySelectorAll<HTMLElement>('li button')];
      const at = stops.indexOf(root.activeElement as HTMLElement);
      stops[(at + step + stops.length) % stops.length].focus();
    });
  }
}
(LeafPalette as any).observedAttributes = ['commands'];
customElements.define('leaf-palette', LeafPalette as any);
