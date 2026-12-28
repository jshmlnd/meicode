import type { CompletionItem, CompletionList } from 'vscode-languageserver-protocol'
import { expect, test } from 'vitest'
import { toCompletion, toDocumentation, toHover, toMarker, toSignatureHelp } from './convert'
import fixtures from './fixtures.json'

const WORD = { startLineNumber: 3, startColumn: 1, endLineNumber: 3, endColumn: 4 }
const list = (c: unknown): CompletionList => (Array.isArray(c) ? { isIncomplete: false, items: c as CompletionItem[] } : (c as CompletionList))
const items = (c: unknown) => list(c).items.map((i) => toCompletion(i, list(c), WORD))

test('completions of each server', () => {
  expect(items(fixtures.typescript.completion)[0]).toEqual({ label: 'toString', kind: 0, insertText: 'toString', range: WORD, sortText: '11' })
  expect(items(fixtures.python.completion)[0]).toMatchObject({ label: '__package__', kind: 4, insertText: '__package__', range: WORD })
  const css = items(fixtures.css.completion)[0]!
  expect(css.range).toEqual({ startLineNumber: 1, startColumn: 19, endLineNumber: 1, endColumn: 22 })
  expect(css.documentation).toMatchObject({ value: expect.stringContaining('descriptor') })
  expect(items(fixtures.json.completion)[0]).toMatchObject({
    label: '$schema', insertText: '"\\$schema": $1', insertTextRules: 4, filterText: '"$schema"', range: { startColumn: 9, endColumn: 9 }
  })
  expect(items(fixtures.tailwind.completion)[0]).toMatchObject({ label: '*:', insertText: '*:', detail: ':is(& > *)' })
  expect(items(fixtures.html.completion)).toEqual([])
})

test('an import that comes with a completion', () => {
  const item = fixtures.typescript.autoImportResolved as CompletionItem
  expect(toCompletion(item, { isIncomplete: false, items: [] }, WORD)).toMatchObject({
    label: { label: 'add', description: './a' }, detail: 'Add import from "./a"',
    additionalTextEdits: [{ range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, text: 'import { add } from "./a";\n\n' }]
  })
})

test('the other ways to say what is inserted', () => {
  const at = (start: number, end: number) => ({ start: { line: 2, character: start }, end: { line: 2, character: end } })
  const none = { isIncomplete: false, items: [] }
  expect(toCompletion({ label: 'a', textEdit: { newText: 'b', insert: at(0, 1), replace: at(0, 3) } }, none, WORD)).toMatchObject({
    insertText: 'b', range: { insert: { endColumn: 2 }, replace: { endColumn: 4 } }
  })
  expect(toCompletion({ label: 'a', tags: [1], preselect: true, commitCharacters: ['.'] }, none, WORD)).toMatchObject({ tags: [1], preselect: true, commitCharacters: ['.'] })
  expect(toCompletion({ label: 'a', kind: 99 as never }, none, WORD)).toMatchObject({ kind: 18 })
  const defaults = { isIncomplete: false, items: [], itemDefaults: { insertTextFormat: 2 as const, commitCharacters: [';'], editRange: { insert: at(0, 1), replace: at(0, 2) } } }
  expect(toCompletion({ label: 'a' }, defaults, WORD)).toMatchObject({ insertTextRules: 4, commitCharacters: [';'], range: { insert: { endColumn: 2 } } })
})

test('hovers of each server', () => {
  expect(toHover(fixtures.python.hover as never)).toEqual({
    contents: [{ value: '```python\n(function) def f(\n    a: int,\n    b: int\n) -> str\n```', isTrusted: false, supportHtml: false }],
    range: { startLineNumber: 2, startColumn: 5, endLineNumber: 2, endColumn: 6 }
  })
  expect(toHover(fixtures.tailwind.hover as never)!.contents[0]!.value).toBe('```css\n.flex {\n  display: flex;\n}\n```')
  expect(toHover({ contents: ['one', { language: 'ts', value: 'two' }] })!.contents.map((c) => c.value)).toEqual(['one', '```ts\ntwo\n```'])
  expect(toHover({ contents: '' })).toBeNull()
  expect(toHover(null)).toBeNull()
  // Plain text is not Markdown.
  expect(toDocumentation({ kind: 'plaintext', value: '*a* <b> `c`' })).toEqual({ value: '\\*a\\* \\<b\\> \\`c\\`', isTrusted: false, supportHtml: false })
})

test('signatures', () => {
  expect(toSignatureHelp(fixtures.python.signature as never)).toMatchObject({
    activeSignature: 0, activeParameter: 1, signatures: [{ label: '(a: int, b: int) -> str', parameters: [{ label: [1, 7] }, { label: [9, 15] }], activeParameter: 1 }]
  })
  expect(toSignatureHelp({ signatures: [] })).toBeNull()
  expect(toSignatureHelp(null)).toBeNull()
})

test('problems', () => {
  const [first] = fixtures.eslint.diagnostics
  expect(toMarker(first as never)).toMatchObject({ severity: 8, source: 'eslint', code: 'no-var', startLineNumber: 1, startColumn: 1 })
  expect([1, 2, 3, 4, undefined].map((severity) => toMarker({ ...first, severity } as never).severity)).toEqual([8, 4, 2, 1, 8])
})
