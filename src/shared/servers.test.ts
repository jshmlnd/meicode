import { expect, test } from 'vitest'
import { LANGUAGE_IDS } from './languages'
import { lspLanguage, runsCode, SERVERS, serversFor } from './servers'

test('every server is for languages the editor knows', () => {
  for (const s of SERVERS) for (const l of s.languages) expect([s.id, LANGUAGE_IDS.includes(l)]).toEqual([s.id, true])
})

test('which servers a language has', () => {
  const ids = (l: string) => serversFor(l).map((s) => s.id)
  expect(ids('tsx')).toEqual(['typescript', 'eslint', 'tailwind'])
  expect(ids('python')).toEqual(['python'])
  expect(ids('jsonc')).toEqual(['json'])
  expect(ids('css')).toEqual(['css', 'tailwind'])
  expect(ids('html')).toEqual(['html', 'tailwind'])
  expect(ids('rust')).toEqual([])
})

test('JSON looks nothing up by itself', () => {
  expect(serversFor('json')[0]!.initializationOptions).toMatchObject({ handledSchemaProtocols: [] })
})

test('names that servers use', () => {
  expect(['jsx', 'tsx', 'typescript', 'jsonc'].map(lspLanguage)).toEqual(['javascriptreact', 'typescriptreact', 'typescript', 'jsonc'])
})

test.each([
  'eslint.config.js', 'ESLINT.CONFIG.MJS', 'eslint.config.ts', '.eslintrc', '.eslintrc.json', 'tailwind.config.cjs', 'postcss.config.mjs', '.postcssrc.json',
  '.prettierrc', '.prettierrc.yaml', 'prettier.config.js', 'package.json', 'sub/package.json', 'sub\\Package.JSON', 'package.json.', 'package.json ',
  'pyproject.toml', 'pyrightconfig.json', '.npmrc', '.yarnrc.yml', '.pnpmfile.cjs', '.pnp.cjs', '.yarn/releases/y.cjs',
  'package.yaml', 'tailwind.cjs', 'tailwind.foo.config.js', 'tailwind.config.dark.ts', '.pnp.loader.mjs', 'babel.config.json', '.babelrc', '.babelrc.js',
  '.prettierrc.json5',
  '.venv/Scripts/python.exe', 'venv/x', 'node_modules/eslint/lib/api.js', 'sub/Node_Modules/x'
])('tools run %j', (path) => {
  expect(runsCode(path, '')).toBe(true)
})

test.each(['my-package.json', 'eslint.config.md.txt', 'package.json.bak', 'src/a.ts', 'a.css', 'tsconfig.json', 'venv.ts', 'README.md', 'eslint.configs.js', 'package-lock.json'])(
  'tools do not run %j',
  (path) => {
    expect(runsCode(path, 'body { color: red }')).toBe(false)
  }
)

test('styles that load code', () => {
  for (const text of ['@plugin "./x.js";', '@config "../t.js";', 'a{}\n  @PLUGIN"x"']) {
    for (const path of ['a.css', 'a.pcss', 'sub/a.SCSS']) expect([text, path, runsCode(path, text)]).toEqual([text, path, true])
    // A style sheet can be imported under any name.
    expect(runsCode('x.txt', text)).toBe(true)
  }
  expect(runsCode('a.css', '@plugin /* so */\n  "./x.js"')).toBe(true)
  expect(runsCode('a.css', '/* the plugin */ @apply config;')).toBe(false)
  expect(runsCode('a.ts', '/** @plugin of vite */\n@Config()\nclass A {}')).toBe(false)
})
