import { existsSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { tempFolder } from './testing'
import setup from './testTemp'

afterEach(() => vi.unstubAllEnvs())

test('every test makes its temp folders inside the folder of this run', () => {
  expect(basename(tmpdir())).toMatch(/^meicode-run-/)
})

test('a run removes its own folder and old ones, but not those of a run that may be going on', () => {
  const base = tempFolder({ 'meicode-run-old/a': '', 'meicode-run-new/a': '', 'other-old/a': '' })
  vi.stubEnv('TEMP', base)
  vi.stubEnv('TMP', base)
  const old = new Date(Date.now() - 25 * 60 * 60 * 1000)
  for (const name of ['meicode-run-old', 'other-old']) utimesSync(join(base, name), old, old)

  const teardown = setup()
  const run = tmpdir()
  expect(run).not.toBe(base)
  // Git marks its objects read-only.
  mkdirSync(join(run, 'deep'))
  writeFileSync(join(mkdtempSync(join(tmpdir(), 'x-')), 'ro'), '', { mode: 0o444 })
  teardown()

  expect(tmpdir()).toBe(base)
  const left = (name: string) => existsSync(join(base, name))
  expect([existsSync(run), left('meicode-run-old'), left('meicode-run-new'), left('other-old')]).toEqual([false, false, true, true])
})
