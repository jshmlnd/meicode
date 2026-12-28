import { expect, test, vi } from 'vitest'
import { isNewer } from './updates'

vi.mock('electron', () => ({ app: {}, net: {} }))

test.each([
  ['v0.2.0', '0.1.0', true],
  ['0.1.10', '0.1.9', true],
  ['1.0', '1.0.0', false],
  ['0.1.0', '0.1.0', false],
  ['0.1.0', '0.2.0', false],
  ['v0.2.0', '0.2.0-beta.1', true],
  ['v0.2.0-beta.1', '0.2.0', false],
  ['v0.1.0', '0.2.0-beta.1', false],
  ['nightly', '0.1.0', false]
])('%s after %s: %s', (a, b, newer) => expect(isNewer(a, b)).toBe(newer))
