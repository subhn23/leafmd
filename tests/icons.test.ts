import { describe, expect, it } from 'vitest';
import { iconId, parseIconTheme } from '../src/icon-theme';

const theme = parseIconTheme(`{
  // comments are allowed
  "iconDefinitions": {}, "file": "f", "folder": "d", "folderExpanded": "do",
  "fileNames": { "README.md": "readme" }, "fileExtensions": { "spec.ts": "spec", "ts": "ts" },
  "languageIds": { "markdown": "md" }, "folderNames": { "src": "srcdir" },
  "light": { "file": "f-light", "fileExtensions": { "ts": "ts-light" } },
}`);
const id = (name: string, folder = false, open = false, light = false) => iconId(theme, name, folder, open, light);

describe('icon themes', () => {
  it('matches name, then longest extension, then language, then default', () => {
    expect([id('readme.md'), id('a.spec.ts'), id('a.ts'), id('notes.md'), id('a.xyz')]).toEqual(['readme', 'spec', 'ts', 'md', 'f']);
  });

  it('handles folders and light overrides', () => {
    expect([id('src', true), id('src', true, true), id('other', true)]).toEqual(['srcdir', 'do', 'd']);
    expect([id('a.ts', false, false, true), id('a.xyz', false, false, true)]).toEqual(['ts-light', 'f-light']);
  });

  it('rejects other JSON', () => {
    expect(() => parseIconTheme('{"colors":{}}')).toThrow(/icon theme/);
  });
});
