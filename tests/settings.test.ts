import { describe, expect, it } from 'vitest';
import { elementColors } from '../src/elements';
import { DEFAULTS, loadSettings, settingsVars } from '../src/settings';

describe('settings', () => {
  it('fills gaps and rejects wrong or out-of-range values', () => {
    const s = loadSettings({ fontSize: 500, pageWidth: 'huge', liveReload: 'no', colors: { dark: { h1: '#ff0000', bold: 'red; x' } } });
    expect([s.fontSize, s.pageWidth, s.liveReload]).toEqual([28, 'full', true]);
    expect(s.colors.dark).toEqual({ h1: '#ff0000' });
    expect(loadSettings(null)).toEqual(DEFAULTS);
  });

  it('lets the user color win, only for that kind of theme', () => {
    const s = loadSettings({ colors: { dark: { h1: '#ff0000' } } });
    expect(settingsVars(s, 'dark', { h1: '#00ff00' })['--c-h1']).toBe('#ff0000');
    expect(settingsVars(s, 'light', { h1: '#00ff00' })['--c-h1']).toBe('#00ff00');
    expect(settingsVars({ ...s, themeElements: false }, 'light', { h1: '#00ff00' })['--c-h1']).toBe('');
  });

  it('quotes font names and keeps fallbacks behind them', () => {
    expect(settingsVars(loadSettings({ codeFont: 'My "Font"' }), 'dark', {})['--font-code']).toMatch(/^"My \\"Font\\"", "FiraCode Nerd Font Mono"/);
  });
});

describe('element colors', () => {
  const code = [{ content: 'const', color: '#ff7b72' }, { content: 'zfunction', color: '#d2a8ff' }];

  it('uses the theme scope when it differs from plain text', () => {
    const out = elementColors([{ content: 'zh1', color: '#79c0ff' }], code, '#000000', '#eeeeee', '#58a6ff');
    expect(out.h1).toBe('#79c0ff');
  });

  it('borrows from code highlighting when a scope looks like plain text', () => {
    const out = elementColors([{ content: 'zh1', color: '#EEEEEE' }], code, '#000000', '#eeeeee', '#58a6ff');
    expect(out.h1).toBe('#d2a8ff');
  });
});
