// @vitest-environment jsdom
import { expect, test, vi } from 'vitest'

vi.mock('../editor/actions', () => ({}))
vi.mock('../editor/models', () => ({}))
vi.mock('../palette/Palette', () => ({}))
const { when } = await import('./history')

test('when a version was made', () => {
  const now = new Date(2026, 10, 25, 14, 5, 9).getTime()
  const clock = /\d{1,2}:05:09/
  expect(when(now, now)).toMatch(clock)
  expect(when(now, now)).not.toContain('25')
  const yesterday = when(new Date(2026, 10, 24, 14, 5, 9).getTime(), now)
  expect(yesterday).toMatch(clock)
  expect(yesterday).toContain('24')
  expect(yesterday).not.toContain('2026')
  expect(when(new Date(2025, 10, 25, 14, 5, 9).getTime(), now)).toContain('2025')
})
