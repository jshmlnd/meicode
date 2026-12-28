import { expect, test } from 'vitest'
import { parseCsv } from './csv'

test('quotes, separators and line breaks inside cells, and both line endings', () => {
  expect(parseCsv('a,b\r\n"x, ""y""","1\n2"\n\n,\nlast,', ',')).toEqual([['a', 'b'], ['x, "y"', '1\n2'], ['', ''], ['last', '']])
  expect(parseCsv('a\tb,c\n', '\t')).toEqual([['a', 'b,c']])
  expect(parseCsv('', ',')).toEqual([])
  expect(parseCsv('5" pipe,1', ',')).toEqual([['5" pipe', '1']])
  expect(parseCsv('a\nb\nc', ',', 2)).toEqual([['a'], ['b']])
})
