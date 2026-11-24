// @vitest-environment jsdom
import { expect, test } from 'vitest'
import { renderMarkdown } from './markdown'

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
