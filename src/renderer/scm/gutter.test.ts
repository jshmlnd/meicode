import { expect, test } from 'vitest'
import { lineChanges } from './gutter'

test.each([
  ['changed and added', 'a\nb\nc\n', 'a\nB\nc\nd\n', { added: [4], modified: [2], deletedAfter: [] }],
  ['deleted', 'a\nb\nc\n', 'a\nc\n', { added: [], modified: [], deletedAfter: [1] }],
  ['deleted at the top', 'a\nb\n', 'b\n', { added: [], modified: [], deletedAfter: [0] }],
  ['same', 'a\n', 'a\n', { added: [], modified: [], deletedAfter: [] }],
  ['new file', '', 'a\nb\n', { added: [1, 2], modified: [], deletedAfter: [] }]
])('%s', (_name, base, current, expected) => expect(lineChanges(base, current)).toEqual(expected))
