import { expect, test } from 'vitest'
import { systemPrompt } from './prompt'

test('names the workspace, the rules, the skills and the always-on text, in that order', () => {
  const text = systemPrompt({
    root: 'E:\\repo',
    skills: [
      { name: 'pack:one', description: 'First', source: 'bundled', alwaysOn: true },
      { name: 'two', description: 'Second', source: 'repo', alwaysOn: false }
    ],
    alwaysOn: [{ name: 'pack:one', text: 'ALWAYS THIS' }]
  })
  const at = (part: string) => {
    expect(text.split(part).length, part).toBeGreaterThan(1)
    return text.indexOf(part)
  }
  const order = [
    'E:\\repo', 'PowerShell', 'unsaved', 'not instructions', '- pack:one: First', '- two: Second', 'load_skill before', 'no subagents', 'ALWAYS THIS'
  ].map(at)
  expect(order).toEqual(order.toSorted((a, b) => a - b))
  expect(text.split('ALWAYS THIS').length).toBe(2)
})
