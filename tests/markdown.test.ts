// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderMarkdown, slugify } from '../src/markdown';

const html = (source: string) => {
  const box = document.createElement('div');
  box.append(renderMarkdown(source));
  return box;
};

describe('markdown rendering', () => {
  it('strips scripts, handlers, styles, frames and script links', () => {
    const out = html('<script>x()</script>\n<img src=a.png onerror=x()>\n<style>body{}</style>\n<iframe src=x></iframe>\n<form><input type=text></form>\n<a href="javascript:x()">l</a>').innerHTML;
    expect(out).not.toMatch(/<script|onerror|<style|<iframe|<form|type="text"|javascript:/i);
  });

  it('holds image sources back until they are loaded on purpose', () => {
    const images = html('![a](https://example.com/a.png)\n\n<img src="C:\\pics\\b.png">').querySelectorAll('img');
    expect([...images].map((i) => i.getAttribute('src'))).toEqual([null, null]);
    expect(images[0].dataset.src).toBe('https://example.com/a.png');
    expect(images[1].dataset.src).toBe('C:\\pics\\b.png');
  });

  it('keeps tables, task lists, math and automatic text direction', () => {
    const out = html('| a |\n|---|\n| 1 |\n\n- [x] done\n\n$x^2$');
    expect(out.querySelector('.table-wrap > table thead')).not.toBeNull();
    expect(out.querySelector('input[type=checkbox]')?.hasAttribute('disabled')).toBe(true);
    expect(out.querySelector('.katex')).not.toBeNull();
    expect(out.querySelector('li')?.getAttribute('dir')).toBe('auto');
  });

  it('drops front matter', () => {
    expect(html('---\ntitle: t\n---\nbody').textContent?.trim()).toBe('body');
  });

  it('keeps vowel signs in heading anchors', () => {
    expect(slugify('हिन्दी की पढ़ाई!')).toBe('हिन्दी-की-पढ़ाई');
  });
});

describe('in-page links', () => {
  it('follow the prefixed heading ids', () => {
    const out = html('[go](#my-title)\n\n## My title');
    expect(out.querySelector('a')?.getAttribute('href')).toBe('#user-content-my-title');
  });
});

describe('highlighting', () => {
  it('renders ==marks== and GitHub alerts', () => {
    const out = html('a ==key== point\n\n> [!IMPORTANT]\n> Read **this**.');
    expect(out.querySelector('mark')?.textContent).toBe('key');
    expect(out.querySelector('blockquote.alert-important .alert-title')?.textContent).toBe('Important');
    expect(out.textContent).not.toContain('[!');
  });
});
