/** The folder sidebar. */
import { invoke } from '@tauri-apps/api/core';
import { LeafTree, type TreeNode } from './ui';

interface DirEntry { name: string; path: string; isDir: boolean; }

export const MARKDOWN = ['md', 'markdown', 'mdown', 'mkd', 'txt'];
export const isMarkdown = (path: string) => MARKDOWN.includes(path.split('.').pop()!.toLowerCase());

const withSlash = (folder: string) => (folder.endsWith('\\') ? folder : `${folder}\\`);
export const isInside = (path: string, folder: string) => path.toLowerCase().startsWith(withSlash(folder).toLowerCase());

/** Trims trailing slashes, except on a drive root: "C:" alone means something else to Windows. */
export function folderPath(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '');
  return /^[a-z]:$/i.test(trimmed) ? `${trimmed}\\` : trimmed;
}

export class Explorer {
  root = '';
  /** When false, only folders and Markdown files are listed. */
  showAll = true;

  constructor(
    private tree: LeafTree,
    private onOpen: (path: string) => void,
    private onError: (message: string) => void,
  ) {
    const el = tree as unknown as HTMLElement;
    el.addEventListener('su-select', (event) => {
      const node = this.find((event as CustomEvent).detail.id);
      if (node && !node.folder && node.openable) this.onOpen(node.id);
    });
    el.addEventListener('leaf-load', (event) => void this.load((event as CustomEvent).detail.id));
  }

  private find(id: string, nodes = this.tree.data): TreeNode | undefined {
    for (const node of nodes) {
      if (node.id === id) return node;
      const found = node.children && this.find(id, node.children);
      if (found) return found;
    }
  }

  private async read(path: string): Promise<TreeNode[]> {
    const entries = await invoke<DirEntry[]>('list_dir', { path });
    return entries.filter((e) => this.showAll || e.isDir || isMarkdown(e.name)).map((e) => ({ id: e.path, label: e.name, folder: e.isDir, openable: !e.isDir && isMarkdown(e.name) }));
  }

  private reading = new Set<string>();

  private async load(id: string) {
    const node = this.find(id);
    if (!node || node.children || this.reading.has(id)) return;
    this.reading.add(id);
    try {
      node.children = await this.read(id);
    } catch (error) {
      node.children = [];
      this.onError(`Could not read the folder: ${error}`);
    }
    this.reading.delete(id);
    this.tree.update();
  }

  async open(folder: string) {
    const data = await this.read(folder);
    this.root = folderPath(folder);
    this.tree.data = data;
    this.tree._open = new Set();
    this.tree.update();
    await invoke('watch_folder', { path: folder }).catch((e) => this.onError(`The folder will not update by itself: ${e}`));
  }

  /** Re-reads every folder that has been read, keeping what is expanded. */
  async refresh() {
    if (!this.root) return;
    const again = async (path: string, before: TreeNode[]): Promise<TreeNode[]> => {
      const now = await this.read(path);
      for (const node of now) {
        const old = before.find((n) => n.id === node.id);
        if (old?.children) node.children = await again(node.id, old.children).catch(() => undefined);
      }
      return now;
    };
    try {
      this.tree.data = await again(this.root, this.tree.data);
      this.tree.update();
    } catch (error) {
      this.onError(`Could not read the folder: ${error}`);
    }
  }

  /** Whether the contents of this folder are held in the tree. */
  isLoaded(dir: string): boolean {
    const path = folderPath(dir);
    return path.toLowerCase() === this.root.toLowerCase() || !!this.find(path)?.children;
  }

  collapse() {
    this.tree._open?.clear();
    this.tree.update();
  }

  /** Expands down to a file and highlights it, if it is inside the folder. */
  async reveal(path: string) {
    this.tree._selected = path;
    if (this.root && isInside(path, this.root)) {
      const parts = path.slice(withSlash(this.root).length).split('\\').slice(0, -1);
      let id = this.root;
      for (const part of parts) {
        id = `${withSlash(id)}${part}`;
        this.tree._open.add(id);
        await this.load(id);
      }
    }
    this.tree.update();
    (this.tree as unknown as HTMLElement).shadowRoot!.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
  }
}
