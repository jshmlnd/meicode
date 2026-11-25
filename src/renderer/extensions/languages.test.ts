// @vitest-environment jsdom
import darkPlus from '@shikijs/themes/dark-plus'
import ts from '@shikijs/langs/typescript'
import { createHighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { afterEach, expect, test } from 'vitest'
import { Grammars, readGrammar, readRules } from './languages'

const given = { language: 'vue', scopeName: 'source.vue', path: 'v.json' }
const json = (value: unknown) => JSON.stringify(value)

test('a grammar is read from JSON and from XML, and only its own parts are taken', () => {
  expect(readGrammar(json({ name: 'Other', scopeName: 'x', aliases: ['typescript'], embeddedLangs: ['y'], patterns: [{ match: 'a' }], injections: { 'L:x': {} }, injectionSelector: 'L:x' }), 'v.json', given)).toEqual({
    name: 'vue', scopeName: 'source.vue', patterns: [{ match: 'a' }], repository: {}, injections: { 'L:x': {} }, injectionSelector: 'L:x'
  })
  const xml = '<?xml version="1.0"?><plist version="1.0"><dict><key>scopeName</key><string>x</string><key>patterns</key><array><dict><key>match</key><string>a</string></dict></array></dict></plist>'
  expect(readGrammar(xml, 'v.tmLanguage', given)).toEqual({ name: 'vue', scopeName: 'source.vue', patterns: [{ match: 'a' }], repository: {} })
  expect(readGrammar(json({ patterns: [] }), 'i.json', { scopeName: 'a.b', path: 'i.json', injectTo: ['source.ts'] })).toMatchObject({ name: 'a.b', injectTo: ['source.ts'] })
})

test('what is no grammar is refused', () => {
  for (const bad of [null, 1, 'x', [], {}, { patterns: 'x' }, { patterns: {} }, { patterns: [], repository: 'x' }, { patterns: [], repository: [] }, { patterns: [], injections: 'x' }, { patterns: [], injectionSelector: 5 }]) {
    expect(readGrammar(json(bad), 'v.json', given), json(bad)).toBeNull()
  }
  expect(() => readGrammar('{broken', 'v.json', given)).toThrow()
})

const make = () => createHighlighterCore({ themes: [darkPlus], langs: [ts], engine: createJavaScriptRegexEngine({ forgiving: true }) })
const good = (name: string) => ({ name, scopeName: `source.${name}`, patterns: [{ match: 'x', name: 'keyword.control.x' }], repository: {} })
const scopes = new Set(ts.map((g) => g.scopeName))

test.each<[string, object]>([
  ['a null pattern', { patterns: [null] }],
  ['a null pattern further in', { patterns: [{ patterns: [{ patterns: [null] }] }] }],
  ['a null in the repository', { patterns: [{ include: '#a' }], repository: { a: null } }],
  ['patterns of text further in', { patterns: [{ include: '#a' }], repository: { a: { patterns: 'x' } } }],
  ['a broken regex', { patterns: [{ match: '(((' }, { begin: '[', end: ')' }] }],
  ['a broken selector', { injectTo: ['source.ts'], injectionSelector: '(((', patterns: [{ match: 'x' }] }],
  ['a broken injection', { injectTo: ['source.ts'], injectionSelector: 'L:source.ts', patterns: [null] }],
  ['captures of text', { patterns: [{ match: '(x)', captures: 'a' }, { begin: 'y', end: 'z', beginCaptures: { 1: null } }] }],
  ['itself, over and over', { patterns: [{ include: '$self' }, { include: '#a' }], repository: { a: { patterns: [{ include: '#a' }] } } }]
])('%s does not keep the next grammar from working', async (_what, part) => {
  const h = await make()
  const grammars = new Grammars(h, scopes, createJavaScriptRegexEngine({ forgiving: true }))
  await grammars.add({ ...good('bad'), repository: {}, ...part } as never, 'a.b')
  expect(await grammars.add(good('good') as never, 'a.b')).toBeNull()
  expect(h.codeToTokens('x', { lang: 'good', theme: 'dark-plus' }).tokens[0]![0]!.color).toBe('#C586C0')
  expect(h.codeToTokens('const a = 1', { lang: 'typescript', theme: 'dark-plus' }).tokens[0]![0]!.color).toBe('#569CD6')
})

test('a grammar of a scope that is there already is not loaded again', async () => {
  const h = await make()
  const grammars = new Grammars(h, scopes, createJavaScriptRegexEngine({ forgiving: true }))
  expect(await grammars.add({ ...good('mine'), scopeName: 'source.ts' } as never, 'a.b')).toBe('source.ts is there already.')
  expect(await grammars.add(good('x') as never, 'a.b')).toBeNull()
  expect(await grammars.add(good('x') as never, 'a.b')).toBeNull()
  expect(await grammars.add(good('x') as never, 'c.d')).toBe('source.x is there already.')
  expect(h.codeToTokens('const a = 1', { lang: 'typescript', theme: 'dark-plus' }).tokens[0]![0]!.color).toBe('#569CD6')
  expect([grammars.nameFor('x', ['source.x']), grammars.nameFor('typescript', []), grammars.nameFor('y', [])]).toEqual(['x', 'typescript', null])
})

test('a grammar whose name is taken gets its scope as name', async () => {
  const h = await make()
  const grammars = new Grammars(h, scopes, createJavaScriptRegexEngine({ forgiving: true }))
  expect(await grammars.add({ ...good('x'), name: 'typescript', scopeName: 'source.other' } as never, 'a.b')).toBeNull()
  expect(grammars.nameFor('typescript', ['source.other'])).toBe('source.other')
})

test('a grammar inside a language that is there already, and one that includes it', async () => {
  const h = await make()
  const grammars = new Grammars(h, scopes, createJavaScriptRegexEngine({ forgiving: true }))
  const inside = { name: 'in', scopeName: 'in.ts', injectTo: ['source.ts'], injectionSelector: 'L:source.ts -comment', patterns: [{ match: 'MARK', name: 'keyword.control.x' }], repository: {} }
  expect(await grammars.add(inside as never, 'a.b')).toBeNull()
  expect(h.codeToTokens('MARK', { lang: 'typescript', theme: 'dark-plus' }).tokens[0]![0]!.color).toBe('#C586C0')
  expect(await grammars.add({ ...good('wraps'), patterns: [{ begin: '<s>', end: '</s>', patterns: [{ include: 'source.ts' }] }] } as never, 'a.b')).toBeNull()
  expect(h.codeToTokens('<s>const a</s>', { lang: 'wraps', theme: 'dark-plus' }).tokens[0]!.some((t) => t.content === 'const' && t.color === '#569CD6')).toBe(true)
})

test('rules: comments, brackets and pairs', () => {
  expect(
    readRules({
      comments: { lineComment: '//', blockComment: ['<!--', '-->'] },
      brackets: [['{', '}'], ['(', ')'], ['x'], 5, ['', ']']],
      autoClosingPairs: [['{', '}'], { open: '"', close: '"', notIn: ['string', 5] }, { open: 'x' }, null],
      surroundingPairs: [['<', '>'], { open: "'", close: "'" }],
      wordPattern: '(((', onEnterRules: [{}], folding: {}
    })
  ).toEqual({
    comments: { lineComment: '//', blockComment: ['<!--', '-->'] },
    brackets: [['{', '}'], ['(', ')']],
    autoClosingPairs: [{ open: '{', close: '}' }, { open: '"', close: '"', notIn: ['string'] }],
    surroundingPairs: [{ open: '<', close: '>' }, { open: "'", close: "'" }]
  })
  expect(readRules({ comments: { lineComment: { comment: '#', noIndent: true } } })).toEqual({ comments: { lineComment: '#' } })
  for (const wrong of [null, 1, 'x', [], {}, { comments: 5, brackets: 'x', autoClosingPairs: {}, surroundingPairs: null }, { comments: { lineComment: 5, blockComment: ['a'] } }]) {
    expect(readRules(wrong), json(wrong)).toEqual({})
  }
})

const polluted = () => [...Object.keys(Object.prototype), ...['id', '_id', '$self', '$base'].filter((k) => k in {} || k in Object)]
afterEach(() => {
  // So one failing test does not take the others with it.
  for (const key of polluted()) for (const of of [Object.prototype, Object] as Record<string, unknown>[]) delete of[key]
})

const NAMES = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf']
test.each(NAMES.flatMap((n) => [`#${n}`, `source.evil#${n}`, `source.ts#${n}`, n, `${n}#x`]))('a grammar that includes %s reaches nothing but itself', async (include) => {
  const h = await make()
  const grammars = new Grammars(h, scopes, createJavaScriptRegexEngine({ forgiving: true }))
  const text = JSON.stringify({ patterns: [{ include }, { begin: 'x', end: 'y', patterns: [{ include }], captures: { 1: { patterns: [{ include }] } } }], repository: { a: { patterns: [{ include }] } }, injections: { 'L:source.evil': { patterns: [{ include }] } } })
  const grammar = readGrammar(text, 'v.json', { language: 'evil', scopeName: 'source.evil', path: 'v.json' })!
  await grammars.add(grammar, 'a.b')
  expect(polluted()).toEqual([])
  expect(await grammars.add(good('good') as never, 'a.b')).toBeNull()
  expect(h.codeToTokens('x', { lang: 'good', theme: 'dark-plus' }).tokens[0]![0]!.color).toBe('#C586C0')
  const fresh = await make()
  expect(fresh.codeToTokens('const a', { lang: 'typescript', theme: 'dark-plus' }).tokens[0]![0]!.color).toBe('#569CD6')
})

test('a repository of such names is harmless, and a rule named constructor works', async () => {
  const own = readGrammar('{"patterns":[{"include":"#constructor"}],"repository":{"constructor":{"match":"x","name":"keyword.control.x"},"__proto__":{"match":"y"}}}', 'v.json', given)!
  expect(Object.getOwnPropertyNames(own.repository)).toEqual(['constructor'])
  const h = await make()
  const grammars = new Grammars(h, scopes, createJavaScriptRegexEngine({ forgiving: true }))
  expect(await grammars.add(own, 'a.b')).toBeNull()
  expect(polluted()).toEqual([])
  expect(h.codeToTokens('x', { lang: 'vue', theme: 'dark-plus' }).tokens[0]![0]!.color).toBe('#C586C0')
})

test('only the sound parts of a grammar are taken', () => {
  const g = readGrammar(json({
    patterns: [null, 5, { match: 'a', name: 5, contentName: {} }, { match: 5 }, { include: 5 }, { begin: 'b', end: 'c', patterns: 'x', captures: { 1: null, 2: 'x', 3: { name: 'ok' } }, applyEndPatternLast: 1 }, { patterns: [{ patterns: [null] }] }],
    repository: { a: null, b: { patterns: [null] }, c: { match: 'c', repository: { d: null, e: { match: 'e' } } } }
  }), 'v.json', given)!
  expect(g.patterns).toEqual([{ match: 'a' }, {}, {}, { begin: 'b', end: 'c', captures: { 3: { name: 'ok' } }, applyEndPatternLast: 1 }, { patterns: [{ patterns: [] }] }])
  expect(g.repository).toEqual({ b: { patterns: [] }, c: { match: 'c', repository: { e: { match: 'e' } } } })
})

test('a bad rule that only another grammar uses does not stop the ones after it', async () => {
  const h = await make()
  const grammars = new Grammars(h, scopes, createJavaScriptRegexEngine({ forgiving: true }))
  const read = (scopeName: string, body: object) => readGrammar(json(body), 'v.json', { language: scopeName.split('.')[1]!, scopeName, path: 'v.json' })!
  await grammars.add(read('s.a', { patterns: [{ match: 'a' }], repository: { bad: { patterns: [null] } } }), 'a.b')
  await grammars.add(read('s.b', { patterns: [{ include: 's.a#bad' }] }), 'a.b')
  expect(await grammars.add(read('s.c', { patterns: [{ match: 'x', name: 'keyword.control.x' }] }), 'a.b')).toBeNull()
  expect(h.codeToTokens('x', { lang: 'c', theme: 'dark-plus' }).tokens[0]![0]!.color).toBe('#C586C0')
  const inside = readGrammar(json({ injectionSelector: 'L:source.ts', patterns: [{ match: 'const', name: 5 }] }), 'i.json', { scopeName: 'i.ts', path: 'i.json', injectTo: ['source.ts'] })!
  h.codeToTokens('const a', { lang: 'typescript', theme: 'dark-plus' })
  expect(await grammars.add(inside, 'a.b')).toBeNull()
  expect(() => h.codeToTokens('const a', { lang: 'typescript', theme: 'dark-plus' })).not.toThrow()
})

test('a grammar nested without end is refused, not followed', () => {
  expect(readGrammar(`{"patterns":${'[{"patterns":'.repeat(3000)}[]${'}]'.repeat(3000)}}`, 'v.json', given)).toBeTruthy()
})
