import { expect, test } from 'vitest'
import { LANGUAGE_IDS } from './languages'
import { lspLanguage, SERVERS, serversFor } from './servers'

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

test('names that servers use', () => {
  expect(['jsx', 'tsx', 'typescript', 'jsonc'].map(lspLanguage)).toEqual(['javascriptreact', 'typescriptreact', 'typescript', 'jsonc'])
})
