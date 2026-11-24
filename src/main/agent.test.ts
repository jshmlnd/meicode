import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { commandProblem, cut, editFile, removeFile, replaceOnce, requireOpen, writeFile } from './agent'
import type { Checkpoint } from './checkpoints'
import { tempFolder } from './testing'

const setup = (files: Record<string, string>) => {
  const dir = tempFolder(files)
  const touched: string[] = []
  // What the file held when it was touched, so "before" is proved.
  const touch = async (abs: string) => void touched.push(existsSync(abs) ? readFileSync(abs, 'utf8') : '(none)')
  return { dir, touched, checkpoint: { touch } as Checkpoint }
}
const text = (dir: string, path: string) => readFileSync(join(dir, path), 'utf8')

test('replaces one place only', () => {
  expect(replaceOnce('a b c', 'b', '$&x')).toBe('a $&x c')
  expect(() => replaceOnce('a', 'b', 'c')).toThrow('Not found.')
  expect(() => replaceOnce('aa', 'a', 'b')).toThrow('Found more than once.')
  expect(() => replaceOnce('a', '', 'b')).toThrow('Nothing to find.')
  // Overlapping counts too.
  expect(() => replaceOnce('aaa', 'aa', 'b')).toThrow('Found more than once.')
})

test('commands that cannot be shown as they are, are refused', () => {
  expect(commandProblem('npm test')).toBeNull()
  expect(commandProblem('one\ntwo\r\nthree\tx')).toBeNull()
  for (const bad of ['npm test\u202e', 'npm\u200b test', 'a\rb', 'a\x1b[2K', '  ', '', 'x'.repeat(4001)]) {
    expect(commandProblem(bad)).not.toBeNull()
  }
})

test('long output keeps its start and end', () => {
  expect(cut('abc')).toBe('abc')
  const out = cut('A' + 'x'.repeat(100_000) + 'Z')
  expect(out.length).toBeLessThan(31_000)
  expect(out).toMatch(/^A.*Z$/s)
  expect(out).toContain('70002 characters left out')
})

test('write keeps line endings and BOM, makes folders, and reports the path', async () => {
  const { dir, touched, checkpoint } = setup({ 'Src/A.txt': '\ufeffone\r\ntwo\r\n' })
  expect(await writeFile(dir, checkpoint, 'src/a.txt', 'x\ny\n')).toBe('Src/A.txt')
  expect(text(dir, 'Src/A.txt')).toBe('\ufeffx\r\ny\r\n')
  expect(await writeFile(dir, checkpoint, 'new/deep/b.txt', 'b\n')).toBe('new/deep/b.txt')
  expect(text(dir, 'new/deep/b.txt')).toBe('b\n')
  expect(touched).toEqual(['\ufeffone\r\ntwo\r\n', '(none)'])
})

test('write refuses binary files and folders, and touches nothing', async () => {
  const { dir, touched, checkpoint } = setup({ 'sub/x': '' })
  writeFileSync(join(dir, 'a.bin'), Buffer.from([1, 0, 2]))
  await expect(writeFile(dir, checkpoint, 'a.bin', 'x')).rejects.toThrow('a.bin is not a text file.')
  await expect(writeFile(dir, checkpoint, 'sub', 'x')).rejects.toThrow()
  expect(touched).toEqual([])
})

test('edit works on the text as the editor shows it', async () => {
  const { dir, touched, checkpoint } = setup({ 'a.txt': 'one\r\ntwo\r\nthree\r\n' })
  expect(await editFile(dir, checkpoint, 'a.txt', 'one\ntwo', 'ONE\nTWO')).toBe('a.txt')
  expect(text(dir, 'a.txt')).toBe('ONE\r\nTWO\r\nthree\r\n')
  await editFile(dir, checkpoint, 'a.txt', 'TWO\r\nthree', 'x')
  expect(text(dir, 'a.txt')).toBe('ONE\r\nx\r\n')
  await expect(editFile(dir, checkpoint, 'a.txt', 'zzz', 'x')).rejects.toThrow('Not found.')
  await expect(editFile(dir, checkpoint, 'no.txt', 'a', 'b')).rejects.toThrow('no.txt does not exist.')
  expect(touched.length).toBe(2)
})

test('remove takes files only', async () => {
  const { dir, touched, checkpoint } = setup({ 'a.txt': 'a', 'sub/b.txt': 'b' })
  expect(await removeFile(dir, checkpoint, 'a.txt')).toBe('a.txt')
  expect(existsSync(join(dir, 'a.txt'))).toBe(false)
  await expect(removeFile(dir, checkpoint, 'sub')).rejects.toThrow('sub is a folder.')
  await expect(removeFile(dir, checkpoint, 'a.txt')).rejects.toThrow('a.txt does not exist.')
  await expect(removeFile(dir, checkpoint, '.git/x')).rejects.toThrow('off limits')
  expect(touched).toEqual(['a'])
})

test('what git runs or reads settings from is closed', () => {
  const closed = ['C:\\r\\.husky\\_', 'C:\\r\\x.cfg']
  for (const bad of ['C:\\r\\.husky\\_', 'C:\\r\\.HUSKY\\_\\pre-commit', 'C:\\r\\X.cfg']) {
    expect(() => requireOpen(bad, closed)).toThrow('git runs commands from it')
  }
  for (const fine of ['C:\\r\\.husky\\pre-commit', 'C:\\r\\x.cfg2', 'C:\\r\\.husky\\_x']) requireOpen(fine, closed)
})

test('a write waits for the checkpoint to agree', async () => {
  const { dir } = setup({ 'a.txt': 'a' })
  const checkpoint = { touch: () => Promise.reject(new Error('it cannot be undone')) } as unknown as Checkpoint
  await expect(writeFile(dir, checkpoint, 'a.txt', 'x')).rejects.toThrow('cannot be undone')
  await expect(writeFile(dir, checkpoint, 'new/b.txt', 'x')).rejects.toThrow('cannot be undone')
  await expect(editFile(dir, checkpoint, 'a.txt', 'a', 'x')).rejects.toThrow('cannot be undone')
  await expect(removeFile(dir, checkpoint, 'a.txt')).rejects.toThrow('cannot be undone')
  expect([text(dir, 'a.txt'), existsSync(join(dir, 'new'))]).toEqual(['a', false])
})
