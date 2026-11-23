import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { listFiles } from './search'

export function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'meicode-search-'))
  for (const [p, text] of Object.entries({ '.git/HEAD': 'x', ...files })) {
    mkdirSync(dirname(join(dir, p)), { recursive: true })
    writeFileSync(join(dir, p), text)
  }
  return dir
}

test('lists hidden files but not ignored ones or .git', async () => {
  const dir = folder({ '.gitignore': 'out/\n', 'src/a b.ts': '', 'out/x.js': '', '.env.example': '' })
  expect((await listFiles(dir)).sort()).toEqual(['.env.example', '.gitignore', 'src/a b.ts'])
})

test('an empty folder lists nothing', async () => {
  expect(await listFiles(folder({}))).toEqual([])
})
