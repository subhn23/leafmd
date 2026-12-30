import { describe, expect, it } from 'vitest';
import { cssVars, isDark, loadVsCodeTheme, parseJsonc, resolvePath } from '../src/theme';
import { folderPath, isInside } from '../src/explorer';

const reader = (files: Record<string, string>) => async (path: string) => {
  if (!(path in files)) throw new Error(`missing ${path}`);
  return files[path];
};

describe('theme parser', () => {
  it('accepts comments and trailing commas', () => {
    expect(parseJsonc('{ // c\n "a": [1,], }')).toEqual({ a: [1] });
  });

  it('rejects broken JSON', () => {
    expect(() => parseJsonc('{ "a": ')).toThrow();
  });

  it('resolves relative paths with Windows separators', () => {
    expect(resolvePath('C:\\t\\themes\\a.json', '../base.json')).toBe('C:/t/base.json');
  });

  it('merges includes, with the child winning', async () => {
    const theme = await loadVsCodeTheme('/x/child.json', reader({
      '/x/child.json': '{"name":"Child","include":"./base.json","colors":{"editor.background":"#000000"},"tokenColors":[{"scope":"b"}]}',
      '/x/base.json': '{"colors":{"editor.background":"#ffffff","editor.foreground":"#eeeeee"},"tokenColors":[{"scope":"a"}]}',
    }));
    expect(theme.colors).toEqual({ 'editor.background': '#000000', 'editor.foreground': '#eeeeee' });
    expect(theme.tokenColors).toEqual([{ scope: 'a' }, { scope: 'b' }]);
    expect(theme.type).toBe('dark');
  });

  it('reads token colors from a separate file', async () => {
    const theme = await loadVsCodeTheme('/x/a.json', reader({
      '/x/a.json': '{"type":"light","tokenColors":"./t.json"}',
      '/x/t.json': '{"tokenColors":[{"scope":"s"}]}',
    }));
    expect(theme.tokenColors).toHaveLength(1);
    expect(theme.name).toBe('a');
  });

  it('stops include loops', async () => {
    await expect(loadVsCodeTheme('/a.json', reader({ '/a.json': '{"include":"./a.json"}' }))).rejects.toThrow(/deeply/);
  });

  it('rejects a file that is not a theme', async () => {
    await expect(loadVsCodeTheme('/a.json', reader({ '/a.json': '{"name":"x"}' }))).rejects.toThrow(/No theme colors/);
  });

  it('derives colors the theme omits', () => {
    const vars = cssVars({}, 'dark');
    expect(vars['--bg']).toBe('#1e1e1e');
    expect(vars['--quote-border']).toContain('color-mix');
    expect(isDark('#fff')).toBe(false);
  });
});

describe('component colors', () => {
  it('take workbench colors from the theme', () => {
    const vars = cssVars({ 'sideBar.background': '#111111', 'button.background': '#222222', 'list.activeSelectionBackground': '#333333' }, 'dark');
    expect([vars['--su-layer'], vars['--su-accent'], vars['--selected-bg']]).toEqual(['#111111', '#222222', '#333333']);
    expect(vars['--title-bg']).toBe('#111111');
  });
});

describe('folder paths', () => {
  it('keep the slash on a drive root only', () => {
    expect([folderPath('C:\\'), folderPath('C:\\a\\')]).toEqual(['C:\\', 'C:\\a']);
    expect(isInside('C:\\a.md', 'C:\\')).toBe(true);
    expect(isInside('C:\\ab\\x.md', 'C:\\a')).toBe(false);
  });
});
