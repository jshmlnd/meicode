import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { format, formatterFor } from './formatters'
import { put, tempFolder } from './testing'

vi.setConfig({ testTimeout: 30_000 })

const name = (files: Record<string, string>, path: string) => formatterFor(tempFolder(files), path)

test('Prettier is used where the repo has or configures it', () => {
  const has = { 'node_modules/prettier/package.json': '{}' }
  for (const path of ['a.js', 'a.JSX', 'a.mjs', 'a.cjs', 'a.ts', 'a.tsx', 'a.mts', 'a.cts', 'a.html', 'a.htm', 'a.css', 'a.json', 'a.jsonc', 'a.md', 'deep/er/a.ts']) {
    expect([path, name(has, path)]).toEqual([path, 'prettier'])
    expect([path, name({}, path)]).toEqual([path, null])
  }
  for (const path of ['a.rs', 'a.txt', 'Makefile']) expect(name(has, path)).toBeNull()
  for (const config of ['.prettierrc', '.prettierrc.json', '.prettierrc.mjs', 'prettier.config.ts']) {
    expect([config, name({ [config]: '' }, 'sub/a.ts')]).toEqual([config, 'prettier'])
    expect([config, name({ [`sub/${config}`]: '' }, 'sub/deep/a.ts')]).toEqual([config, 'prettier'])
    expect([config, name({ [`other/${config}`]: '' }, 'sub/a.ts')]).toEqual([config, null])
  }
  expect(name({ 'package.json': '{"prettier":{}}' }, 'a.ts')).toBe('prettier')
  expect(name({ 'package.json': '{"name":"prettier"}' }, 'a.ts')).toBeNull()
  expect(name({ 'package.json': 'broken' }, 'a.ts')).toBeNull()
})

test('a config above the folder does not count', () => {
  const outer = tempFolder({ '.prettierrc': '', 'node_modules/prettier/package.json': '{}', 'repo/a.ts': '' })
  expect(formatterFor(join(outer, 'repo'), 'a.ts')).toBeNull()
})

test('ruff is for Python', () => {
  expect([name({}, 'a.py'), name({}, 'a.pyi')]).toEqual(['ruff', 'ruff'])
})

/** A program that tells what it was given, and does what the text says. */
const STUB = `
const { writeFileSync } = require('node:fs')
let text = ''
process.stdin.on('data', (d) => (text += d)).on('end', () => {
  writeFileSync('given.json', JSON.stringify({ args: process.argv.slice(2), text, pid: process.pid }))
  if (text.includes('HANG')) return setInterval(() => {}, 1000)
  if (text.includes('LEAVE')) {
    // Its parent is gone when the tree is ended, so it is not found.
    const run = (js) => require('node:child_process').spawn(process.execPath, ['-e', js], { stdio: 'inherit' })
    run('require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 12000)"], { stdio: "inherit", detached: true }).unref()')
    return setTimeout(() => process.exit(), 800)
  }
  if (text.includes('FAIL')) { console.error('\\x1b[31merror\\x1b[39m] wrong at (2:1)'); process.exit(2) }
  if (text.includes('EMPTY')) return
  process.stdout.write(text.replaceAll('  ', ' ').replaceAll('\\n', '\\r\\n'))
})
`
function repo(program = 'prettier') {
  const dir = tempFolder({ '.prettierrc': '' })
  put(dir, { 'stub.cjs': STUB, [`node_modules/.bin/${program}.cmd`]: '@node "%~dp0..\\..\\stub.cjs" %*\r\n' })
  return { dir, given: () => JSON.parse(readFileSync(join(dir, 'given.json'), 'utf8')) as { args: string[]; text: string; pid: number } }
}

test('the text goes in and comes back', async () => {
  const { dir, given } = repo()
  expect(await format(dir, 'sub/a.ts', 'a  =  ü\n')).toEqual({ text: 'a = ü\n' })
  expect(given()).toMatchObject({ args: ['--stdin-filepath', join(dir, 'sub', 'a.ts')], text: 'a  =  ü\n' })
})

test.each(['a b.ts', 'ü.ts', 'a&b.ts', '%PATH%.ts', "it's (1) [x] ^!.ts", '$id.ts'])('a file named %j keeps its name', async (path) => {
  const { dir, given } = repo()
  await format(dir, path, 'x\n')
  expect(given().args[1]).toBe(join(dir, path))
})

test('ruff has its own arguments, and a found one in the environment of the repo is used', async () => {
  const { dir, given } = repo('unused')
  put(dir, { '.venv/Scripts/ruff.cmd': '@node "%~dp0..\\..\\stub.cjs" %*\r\n' })
  expect(await format(dir, 'a.py', 'x  = 1\n')).toEqual({ text: 'x = 1\n' })
  expect(given().args).toEqual(['format', '--stdin-filename', join(dir, 'a.py'), '-'])
})

test('what it complains about is shown, without its colors', async () => {
  const { dir } = repo()
  await expect(format(dir, 'a.ts', 'FAIL')).rejects.toThrow(/^prettier: error\] wrong at \(2:1\)$/)
  await expect(format(dir, 'a.ts', 'EMPTY')).rejects.toThrow('prettier: It gave back no text.')
  expect(await format(dir, 'a.ts', ' \n')).toEqual({ text: ' \n' })
})

test('one that hangs is ended', async () => {
  const { dir, given } = repo()
  await expect(format(dir, 'a.ts', 'HANG', '', 2000)).rejects.toThrow('prettier: It took too long.')
  const { pid } = given()
  await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 10_000)
})

test('a missing program names its install', async () => {
  expect(await format(tempFolder({ '.prettierrc': '' }), 'a.ts', 'x', tempFolder())).toEqual({ missing: 'npm install -D prettier' })
  expect(await format(tempFolder(), 'a.py', 'x', tempFolder())).toEqual({ missing: 'pip install ruff' })
  expect(await format(tempFolder(), 'a.rs', 'x')).toBeNull()
})

test('a file outside the folder is not formatted', async () => {
  const { dir } = repo()
  await expect(format(dir, '../a.ts', 'x')).rejects.toThrow('outside workspace')
  expect(existsSync(join(dir, 'given.json'))).toBe(false)
})

test('one that leaves something holding its output is not waited for', async () => {
  const { dir } = repo()
  const start = Date.now()
  await expect(format(dir, 'a.ts', 'LEAVE', '', 1500)).rejects.toThrow('prettier: It took too long.')
  expect(Date.now() - start).toBeLessThan(6000)
})
