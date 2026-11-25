import { expect, test } from 'vitest'
import { batches, numbered, skipReason } from './diff'

const DIFF = `diff --git a/a.ts b/a.ts
index 1..2 100644
--- a/a.ts
+++ b/a.ts
@@ -3,4 +3,5 @@ function f() {
 three
-four
+FOUR
+extra\r
 five
\\ No newline at end of file
@@ -20 +21 @@
-old
+--- new
`

test('lines get the numbers of the new file', () => {
  const { text, lines } = numbered(DIFF)
  expect(text.split('\n')).toEqual([
    '@@ from line 3 @@ function f() {', '    3   three', '      - four', '    4 + FOUR', '    5 + extra', '    6   five', '@@ from line 21 @@', '      - old', '   21 + --- new'
  ])
  expect([...lines]).toEqual([[3, 'three'], [4, 'FOUR'], [5, 'extra'], [6, 'five'], [21, '--- new']])
  expect(numbered('')).toEqual({ text: '', lines: new Map() })
  expect(numbered('@@ -1,2 +0,0 @@\n-a\n-b\n').lines.size).toBe(0)
  expect(numbered('--- a/x\n+++ b/x\n').text).toBe('')
})

test('what is not reviewed', () => {
  const text = '@@ -1 +1 @@\n-a\n+b\n'
  for (const path of ['package-lock.json', 'x/yarn.lock', 'pnpm-lock.yaml', 'Cargo.lock', 'go.sum', 'a.min.js', 'a.min.css', 'x/a.js.map']) expect(skipReason(path, text), path).toBe('generated')
  for (const path of ['a.ts', 'lock.ts', 'package.json', 'min.js', 'map.ts', 'a.lock.ts']) expect(skipReason(path, text), path).toBeNull()
  expect(skipReason('a.png', 'Binary files a/a.png and b/a.png differ\n')).toBe('binary')
  expect(skipReason('a.png', 'diff --git a/a b/a\nGIT binary patch\nliteral 5\n')).toBe('binary')
  expect(skipReason('a.ts', `@@ -1 +1 @@\n+${'x'.repeat(200_001)}\n`)).toBe('too large')
  expect(skipReason('a.sh', 'old mode 100644\nnew mode 100755\n')).toBe('no changed text')
  expect(skipReason('a.ts', '@@ -0,0 +1 @@\n+Binary files a and b differ\n')).toBeNull()
})

test('files are put together until a request is full', () => {
  const file = (path: string, size: number) => ({ path, diff: `@@ -0,0 +1 @@\n+${'x'.repeat(size)}\n` })
  const of = (...sizes: number[]) => batches(sizes.map((s, i) => file(`${i}`, s)), 1000).map((b) => b.map((f) => f.path).join(''))
  expect(of(100, 100, 100)).toEqual(['012'])
  expect(of(600, 600, 100)).toEqual(['0', '12'])
  expect(of(100, 5000, 100)).toEqual(['0', '1', '2'])
  expect(of()).toEqual([])
})
