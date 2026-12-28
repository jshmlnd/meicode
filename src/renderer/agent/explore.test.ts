import type { ToolUIPart } from 'ai'
import { expect, test } from 'vitest'
import { explored, grouped } from './explore'

let id = 0
const call = (name: string, input: unknown = {}, state = 'output-available') => ({ type: `tool-${name}`, toolCallId: String(id++), state, input }) as ToolUIPart

test('looking around in a row is one group, and what changes something is not in it', () => {
  const calls = ['list_files', 'read_file', 'search', 'edit_file', 'edit_file', 'read_file', 'run_command', 'read_file', 'read_file'].map((n) => call(n))
  expect(grouped(calls).map((g) => g.map((c) => c.type.slice(5)))).toEqual([
    ['list_files', 'read_file', 'search'], ['edit_file'], ['edit_file'], ['read_file'], ['run_command'], ['read_file', 'read_file']
  ])
})

test('it says what was looked at, each file once', () => {
  expect(explored([
    call('list_files'), call('read_file', { path: 'a.ts' }), call('read_file', { path: 'a.ts', start: 200 }),
    call('read_file', { path: 'b.ts' }), call('search', { query: 'x' }), call('read_file', { path: 'gone.ts' }, 'output-error')
  ])).toBe('3 files, 1 file list, 1 search, 1 failed')
})
