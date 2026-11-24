// @vitest-environment jsdom
import { expect, test } from 'vitest'
import { linkedPath, renderMarkdown } from './markdown'

test('Markdown, with tables and task lists', () => {
  expect(renderMarkdown('# Hi\n\n- [x] done')).toMatch(/<h1>Hi<\/h1>[\s\S]*<input[^>]*checkbox/)
  expect(renderMarkdown('|a|\n|-|\n|b|')).toContain('<td>b</td>')
})

test('pasted HTML cannot run, restyle the app or pose as it', () => {
  const html = renderMarkdown(
    '<script>x()</script><img src=x onerror="x()"><style>body{display:none}</style>' +
      '<form action="https://e.vil"><button>ok</button></form>' +
      '<div style="position:fixed" class="palette-overlay" id="root">t</div><iframe src="//e.vil"></iframe>' +
      '<table background="//e.vil/a"></table><video poster="//e.vil/b"></video>\n\n![pic](//e.vil/c.png) [l](javascript:x())'
  )
  expect(html).not.toMatch(/script|onerror|<style|style=|class=|id=|<form|<iframe|javascript:|e\.vil/i)
  expect(html).toContain('alt="pic"')
})

test('a pasted link cannot download, and a pasted dialog cannot float over the note', () => {
  // A middle click on a download link skips every navigation guard, and //host/x makes Windows sign in there.
  expect(renderMarkdown('<a download href="//e.vil/x">l</a>')).not.toContain('download')
  expect(renderMarkdown('<dialog open>Password</dialog>')).not.toContain('<dialog')
})

test('a link to another file in the workspace', () => {
  expect(linkedPath('docs/a.md', 'b%20c.md#part')).toBe('docs/b c.md')
  expect(linkedPath('docs/a.md', '../README.md')).toBe('README.md')
  expect(linkedPath('docs/100% #1.md', '/src/x.ts?plain=1')).toBe('src/x.ts')
  for (const href of ['https://x.dev/a.md', 'mailto:a@b.c', '//host/share/a.md', '\\\\host\\a.md', '#part', '%zz']) {
    expect(linkedPath('docs/a.md', href)).toBe(null)
  }
})
