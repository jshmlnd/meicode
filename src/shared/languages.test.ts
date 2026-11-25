import { createHighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { expect, test } from 'vitest'
import { LANGUAGE_IDS, languageForPath, setExtraLanguages, SPEC_LANGUAGES } from './languages'

const TABLE = `
a.js javascript|a.mjs javascript|a.cjs javascript|a.jsx jsx|a.ts typescript|a.mts typescript|a.tsx tsx|a.php php
a.rb ruby|a.py python|A.java java|a.cs csharp|a.go go|a.c c|a.h c|a.cpp cpp|a.hpp cpp|a.rs rust|a.swift swift
a.kt kotlin|a.kts kotlin|a.dart dart|a.sql sql|a.R r|a.jl julia|a.html html|a.json json|tsconfig.jsonc jsonc
README.md markdown|a.css css|a.lua lua|a.sh shellscript|.bashrc shellscript|src/x/.bashrc shellscript
a.unknownext plaintext|Makefile plaintext|src/x/A.TSX tsx|my.dir/noext plaintext|js plaintext`
  .trim()
  .split(/[|\n]/)
  .map((row) => row.split(' ') as [string, string])

test.each(TABLE)('%s is %s', (path, id) => expect(languageForPath(path)).toBe(id))

test('languages of extensions come after the built-in ones', () => {
  setExtraLanguages([
    { id: 'vue', extensions: ['vue', 'd.vue', 'ts'], filenames: ['vuefile', 'a.json'] },
    { id: 'other', extensions: ['vue', 'x'], filenames: ['VUEFILE', 'makefile'] }
  ])
  const ids = ['a.vue', 'src/A.D.VUE', 'a.ts', 'x/Vuefile', 'a.json', 'a.b.x', '.x', 'src.x/y', 'Makefile'].map(languageForPath)
  expect(ids).toEqual(['vue', 'vue', 'typescript', 'vue', 'json', 'other', 'other', 'plaintext', 'other'])
  setExtraLanguages([])
  expect(languageForPath('a.vue')).toBe('plaintext')
})

test('the 23 languages of the spec', () => {
  expect(SPEC_LANGUAGES).toEqual([
    'JavaScript', 'TypeScript', 'PHP', 'Ruby', 'Python', 'Java', 'C#', 'Go', 'C', 'C++', 'Rust', 'Swift', 'Kotlin',
    'Dart', 'SQL', 'R', 'Julia', 'HTML', 'JSON', 'Markdown', 'CSS', 'Lua', 'Bash'
  ])
})

test.each(LANGUAGE_IDS)('%s has a grammar that colors a comment or string', async (id) => {
  const highlighter = await createHighlighterCore({
    themes: [import('@shikijs/themes/dark-plus')],
    langs: [import(`../../node_modules/@shikijs/langs/dist/${id}.mjs`)],
    engine: createJavaScriptRegexEngine({ forgiving: true })
  })
  const code = '"text" /* c */ # c\n-- c\n<a href="b">c</a>\n# *head*\nlet x = 1;\nfunction f() end\na { color: red; }\n<?php echo 1;'
  const colors = new Set(highlighter.codeToTokensBase(code, { lang: id, theme: 'dark-plus' }).flat().map((t) => t.color))
  expect(colors.size).toBeGreaterThan(1)
})
