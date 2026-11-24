import { expect, test, vi } from 'vitest'
import type { GitFileStatus } from '../shared/api'
import type { Step } from '../shared/workflow'
import { restage, runSteps } from './steps'

vi.mock('electron', () => ({ ipcMain: {} }))
vi.mock('./windows', () => ({ send: () => {} }))

const step = (run: string, required = true): Step => ({ on: 'commit', run, required })
const runner = (codes: Record<string, number | 'cancelled'>) => {
  const ran: string[] = []
  return { ran, run: async (c: string) => (ran.push(c), codes[c] ?? 0) }
}

test('a required failure stops the rest; an optional one only warns', async () => {
  const a = runner({ lint: 1 })
  expect(await runSteps([step('fmt'), step('lint'), step('test')], a.run)).toEqual({ outcome: { failed: 'lint (exit code 1)' }, warnings: [] })
  expect(a.ran).toEqual(['fmt', 'lint'])
  const b = runner({ lint: 1 })
  expect(await runSteps([step('lint', false), step('test')], b.run)).toEqual({ outcome: 'ok', warnings: ['lint (exit code 1)'] })
  expect(b.ran).toEqual(['lint', 'test'])
})

test('cancelling stops everything, even in an optional step', async () => {
  const a = runner({ lint: 'cancelled' })
  expect(await runSteps([step('lint', false), step('test')], a.run)).toEqual({ outcome: 'cancelled', warnings: [] })
  expect(a.ran).toEqual(['lint'])
})

test('restage: only files that were completely staged and then changed', () => {
  const f = (path: string, index: string, worktree: string) => ({ path, index, worktree }) as GitFileStatus
  const before = [f('full.ts', 'M', '.'), f('partly.ts', 'M', 'M'), f('unstaged.ts', '.', 'M'), f('new.ts', 'A', '.'), f('same.ts', 'M', '.'), f('gone.ts', 'M', '.'), f('kept', 'D', '.')]
  const after = [f('full.ts', 'M', 'M'), f('partly.ts', 'M', 'M'), f('unstaged.ts', '.', 'M'), f('new.ts', 'A', 'M'), f('same.ts', 'M', '.'), f('gone.ts', 'M', 'D'), f('other.ts', '.', 'M'), f('kept', 'D', '.')]
  expect(restage(before, after)).toEqual(['full.ts', 'new.ts'])
})
