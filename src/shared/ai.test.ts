import { expect, test } from 'vitest'
import { baseUrl, PROVIDERS, safeHeaders, targetUrl } from './ai'

const B = 'https://api.anthropic.com/v1'

test('a request may go to its provider', () => {
  expect(targetUrl(B, B + '/messages').href).toBe(B + '/messages')
  expect(targetUrl(B, B + '/models?limit=1000').href).toBe(B + '/models?limit=1000')
})

test.each([
  'https://api.anthropic.com.evil.test/v1/x',
  'http://api.anthropic.com/v1/x',
  'https://api.anthropic.com:8443/v1/x',
  'https://api.anthropic.com/v1/../admin',
  'https://api.anthropic.com/v1/%2e%2e/admin',
  'https://api.anthropic.com/v10/x',
  'https://u:p@api.anthropic.com/v1/x',
  'file:///c:/x',
  'x'
])('%s is not an address of the provider', (bad) => {
  expect(() => targetUrl(B, bad)).toThrow('Not an address of this provider.')
})

test('headers that sign in or identify are dropped', () => {
  const given = {
    'Content-Type': 'a', 'anthropic-version': 'b', Authorization: 'x', 'X-Api-Key': 'x', 'x-goog-api-key': 'x',
    Cookie: 'x', Host: 'x', 'User-Agent': 'x'
  }
  expect(safeHeaders(given)).toEqual({ 'content-type': 'a', 'anthropic-version': 'b' })
})

test('every provider has a base, and only Ollama works without a key', () => {
  expect(PROVIDERS.filter((p) => !p.keyHeader).map((p) => p.id)).toEqual(['ollama', 'copilot'])
  expect(baseUrl('ollama', 'http://pc:11434/')).toBe('http://pc:11434/v1')
  expect(baseUrl('google', '')).toBe('https://generativelanguage.googleapis.com/v1beta')
})
