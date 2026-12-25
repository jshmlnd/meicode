import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { Markdown } from '@/components/markdown'
import { linkedPath } from './markdown'

test('pasted text cannot run, load a picture, or link outside the web', () => {
  // A picture at //host/x.png would make Windows sign in there.
  const text = [
    '# Hi', '<script>x()</script>', '<img src="//e.vil/x.png" onerror="x()">', '<style>body{display:none}</style>',
    '<form action="https://e.vil"><button>ok</button></form>', '<a download href="//e.vil/x">l</a>', '<iframe src="//e.vil"></iframe>',
    '![pic](//e.vil/c.png)', '[run](javascript:x())', '[data](data:text/html,x)', '[file](file:///C:/x)', '[ok](https://ok.dev/)'
  ].join('\n\n')
  const html = renderToStaticMarkup(createElement(Markdown, { text, topLevel: 1 }))
  expect(html).toContain('Hi</h1>')
  expect(html).not.toMatch(/<(script|img|style|form|button|iframe)|download=|href="(javascript|data|file)/i)
  expect(html).toContain('href="https://ok.dev/"')
})

test('a link to another file in the workspace', () => {
  expect(linkedPath('docs/a.md', 'b%20c.md#part')).toBe('docs/b c.md')
  expect(linkedPath('docs/a.md', '../README.md')).toBe('README.md')
  expect(linkedPath('docs/100% #1.md', '/src/x.ts?plain=1')).toBe('src/x.ts')
  for (const href of ['https://x.dev/a.md', 'mailto:a@b.c', '//host/share/a.md', '\\\\host\\a.md', '#part', '%zz']) {
    expect(linkedPath('docs/a.md', href)).toBe(null)
  }
})
