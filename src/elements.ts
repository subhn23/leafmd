/** Works out how a VS Code theme would color headings, bold text and so on. */
import type { Colors, ElementKey } from './settings';

export interface Token { content: string; color?: string; }

export const MARKDOWN_SAMPLE = [
  '# zh1', '## zh2', '### zh3', '#### zh4', '**zbold**', '*zitalic*', '`zcode`', '> zquote', '- zitem', '[zlink](u)',
].join('\n\n');
export const CODE_SAMPLE = 'const a = "zstring";\nfunction zfunction() { return 1234; }';

function rgb(color: string): [number, number, number] | undefined {
  let hex = /^#([0-9a-f]{3,8})$/i.exec(color)?.[1];
  if (!hex) return;
  if (hex.length < 6) hex = [...hex].map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

/** `#rrggbb` for the color inputs; alpha is dropped. */
export function toHex(color: string | undefined): string | undefined {
  const c = color ? rgb(color) : undefined;
  return c && `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function contrast(a: string, b: string): number {
  const light = (color: string) => {
    const [r, g, bl] = (rgb(color) ?? [0, 0, 0]).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Uses the theme's own Markdown scopes where they stand out from plain text,
 * and otherwise borrows a readable color from its code highlighting.
 */
export function elementColors(
  markdown: Token[], code: Token[], bg: string, fg: string, link: string,
): Colors {
  const find = (tokens: Token[], text: string) => toHex(tokens.find((t) => t.content.includes(text))?.color);
  const plain = toHex(fg);
  const usable = (c: string | undefined) => !!c && c !== plain && contrast(c, bg) >= 3;
  const first = (...options: (string | undefined)[]) => options.find(usable);

  const keyword = find(code, 'const');
  const string = find(code, 'zstring');
  const func = find(code, 'zfunction');
  const number = find(code, '1234');
  const accent = toHex(link);

  const pick = (sample: string, ...fallback: (string | undefined)[]) => first(find(markdown, sample), ...fallback);
  const heading = [func, accent, keyword, number];
  const out: Record<ElementKey, string | undefined> = {
    h1: pick('zh1', ...heading),
    h2: pick('zh2', ...heading),
    h3: pick('zh3', ...heading),
    h4: pick('zh4', ...heading),
    bold: pick('zbold', number, keyword, string, func),
    italic: pick('zitalic', string, keyword),
    link: first(accent, find(markdown, 'zlink')),
    code: pick('zcode', string, number, keyword),
    quote: first(find(markdown, 'zquote')),
    marker: first(keyword, func, accent),
    mark: undefined,
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v)) as Colors;
}
