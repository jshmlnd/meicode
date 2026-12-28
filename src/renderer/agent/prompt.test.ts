import { expect, test } from 'vitest'
import { systemPrompt } from './prompt'

test('names the workspace, the rules, the skills and the always-on text, in that order', () => {
  const text = systemPrompt({
    root: 'E:\\repo',
    skills: [
      { name: 'pack:one', description: 'First', source: 'bundled', alwaysOn: true, byDefault: true, tokens: 1, from: null },
      { name: 'two', description: 'Second', source: 'repo', alwaysOn: false, byDefault: false, tokens: 1, from: null }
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

test('in a dev container the commands are sh, and the folder has its name there', () => {
  const text = systemPrompt({ root: 'E:\\repo', container: '/workspaces/repo', skills: [], alwaysOn: [] })
  expect(text).toContain('run_command runs sh in the dev container of that folder, which is /workspaces/repo there, without')
  expect(text).not.toContain('PowerShell')
})
