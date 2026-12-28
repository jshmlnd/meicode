import type { LibraryPrompt } from '@/components/prompt-library'

/** To start a chat with. {{…}} becomes a field. */
export const PROMPTS: LibraryPrompt[] = [
  { id: 'explain', title: 'Explain', text: 'Explain what {{file or folder}} does and how the rest uses it. Change nothing.' },
  { id: 'problems', title: 'Fix problems', text: 'Read the problems the editor reports and fix them.' },
  { id: 'cause', title: 'Find the cause', text: 'Find out why {{what goes wrong}}. Show me the cause before you change anything.' },
  { id: 'tests', title: 'Write tests', text: 'Write tests for {{file}}. Follow how the existing tests are written, then run them.' },
  { id: 'review', title: 'Review', text: 'Review my uncommitted changes. List what is wrong, the most serious first. Change nothing.' }
]
