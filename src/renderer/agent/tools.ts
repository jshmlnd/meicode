import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import { runsCode } from '../../shared/servers'
import { HIDDEN } from '../../shared/workflow'
import { errorText } from '../errors'
import { useStore } from '../store'

export type Asked =
  | { kind: 'command'; command: string }
  | { kind: 'change'; path: string; detail: string }
  | { kind: 'question'; question: string; options: string[] }
export type Ask = (callId: string, asked: Asked, signal: AbortSignal) => Promise<string>

const MAX_LINES = 2000
const MAX_TEXT = 100_000

/** The way open documents are named. */
function docOf(path: string): string {
  const parts: string[] = []
  for (const part of path.replaceAll('\\', '/').split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/').toLowerCase()
}

const isUnsaved = (path: string) => useStore.getState().dirty.some((doc) => doc.toLowerCase() === docOf(path))

/** Writing would set the owner's typing against a file that changed under it. */
function requireSaved(path: string): void {
  if (isUnsaved(path)) throw new Error(`${path} has unsaved edits in the editor. Ask the user to save it first.`)
}

async function readFile(path: string, offset = 1, limit = MAX_LINES): Promise<string> {
  const content = await window.meicode.agent.read(path)
  if (content.kind !== 'text') throw new Error(`${path} is not a text file, or it is too large.`)
  const lines = content.text.split('\n')
  if (offset > lines.length) return `The file has ${lines.length} lines.`
  const shown: string[] = []
  let size = 0
  for (let at = offset; at <= lines.length && shown.length < limit && (size < MAX_TEXT || at === offset); at++) {
    const line = `${at}\t${lines[at - 1]!}`.slice(0, MAX_TEXT)
    shown.push(line)
    size += line.length
  }
  const next = offset + shown.length
  const left = lines.length - next + 1
  if (left > 0) shown.push(`[${left} more line${left === 1 ? '' : 's'}. Read on from line ${next}.]`)
  return (isUnsaved(path) ? 'The editor holds unsaved edits of this file; this is the saved version.\n' : '') + shown.join('\n')
}

function limited(lines: string[], max: number, none: string): string {
  if (lines.length === 0) return none
  return lines.length > max ? [...lines.slice(0, max), `[${lines.length - max} more]`].join('\n') : lines.join('\n')
}

const SEVERITY = ['error', 'error', 'warning', 'info', 'hint']

async function problems(): Promise<string> {
  const { allProblems } = await import('../lsp/problems')
  const lines = allProblems().map(({ path, diagnostic: d }) => {
    const from = [d.source, d.code].filter((x) => x !== undefined).join(' ')
    const message = typeof d.message === 'string' ? d.message : d.message.value
    return `${path}:${d.range.start.line + 1}:${d.range.start.character + 1}: ${SEVERITY[d.severity ?? 1]}: ${message}${from && ` (${from})`}`
  })
  return limited(lines, 200, 'No problems.')
}

/** Everything the agent can do in one run. `ask` shows something in the panel and waits for the owner. */
export function agentTools(checkpoint: string, ask: Ask): ToolSet {
  const { agent, search, skills } = window.meicode
  let queue: Promise<unknown> = Promise.resolve()

  type Options = { toolCallId: string; abortSignal?: AbortSignal }
  /** What goes wrong is told to the model; it can often do better. */
  const safe =
    <I,>(run: (input: I, o: Options) => Promise<string>) =>
    (input: I, o: Options): Promise<string> =>
      run(input, o).catch((e: unknown) => `Error: ${errorText(e)}`)
  /** Models call several tools at once; changes are made one after another. */
  const inOrder = <I,>(run: (input: I, o: Options) => Promise<string>) =>
    safe<I>((input, o) => {
      const result = queue.then(() => {
        o.abortSignal?.throwIfAborted()
        return run(input, o)
      })
      queue = result.catch(() => {})
      return result
    })
  const never = new AbortController().signal

  async function runCommand(input: { command: string; timeout_seconds?: number }, o: Options): Promise<string> {
    const { command, timeout_seconds: seconds = 120 } = input
    if ((await agent.command(command)) === 'ask') {
      const reply = await ask(o.toolCallId, { kind: 'command', command }, o.abortSignal ?? never)
      if (reply === 'always') await agent.allow(command)
      else if (reply !== 'run') return 'The user did not allow this command.'
    }
    o.abortSignal?.throwIfAborted()
    const stop = () => agent.stop()
    o.abortSignal?.addEventListener('abort', stop)
    try {
      const { code, output } = await agent.run(command, seconds * 1000)
      return `${code === null ? `It was ended after ${seconds} seconds.` : `Exit code ${code}`}\n${output}`
    } finally {
      o.abortSignal?.removeEventListener('abort', stop)
    }
  }

  const lf = (text: string) => text.replaceAll('\r\n', '\n')
  /** Spells out what could hide in a text. */
  const visible = (text: string) =>
    lf(text).replace(HIDDEN, (c) => (c === '\n' || c === '\t' ? c : `<U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`))
  const signed = (sign: string, text: string) => visible(text).split('\n').map((l) => `${sign} ${l}`).join('\n')

  /** Language tools read some files as code; changing one is running it, which needs the owner's yes. */
  async function mayChange(path: string, text: () => Promise<string>, detail: string, o: Options): Promise<boolean> {
    const real = await agent.resolve(path)
    // The text matters only where one could load code.
    if (!runsCode(real, '') && !(runsCode(real, '@plugin') && runsCode(real, await text()))) return true
    return (await ask(o.toolCallId, { kind: 'change', path: real, detail }, o.abortSignal ?? never)) === 'run'
  }
  const REFUSED = 'The user did not allow this change.'

  const path = z.string().describe('Relative to the workspace folder')
  return {
    read_file: tool({
      description: 'Read a text file, with line numbers.',
      inputSchema: z.object({ path, offset: z.number().int().min(1).optional(), limit: z.number().int().min(1).optional() }),
      execute: safe(({ path, offset, limit }) => readFile(path, offset, limit))
    }),
    list_files: tool({
      description: 'List the files of the workspace that are not ignored by git.',
      inputSchema: z.object({ contains: z.string().optional().describe('Only paths that contain this text') }),
      execute: safe(async ({ contains = '' }) => {
        const files = await search.files()
        return limited(files.filter((f) => f.toLowerCase().includes(contains.toLowerCase())), 1000, 'No files.')
      })
    }),
    search: tool({
      description: 'Search the text of the workspace.',
      inputSchema: z.object({ query: z.string().min(1), regex: z.boolean().optional() }),
      execute: safe(async ({ query, regex = false }) => {
        const found = await search.text(query, { regex, caseSensitive: false })
        return limited(found.map((m) => `${m.path}:${m.line}: ${m.preview}`), 200, 'Nothing found.')
      })
    }),
    edit_file: tool({
      description: 'Replace one piece of text that occurs exactly once in a file.',
      inputSchema: z.object({ path, find: z.string(), replace: z.string() }),
      execute: inOrder(async ({ path, find, replace }, o) => {
        requireSaved(path)
        const after = async () => {
          const old = await agent.read(path)
          return old.kind === 'text' ? lf(old.text).replace(lf(find), () => lf(replace)) : ''
        }
        if (!(await mayChange(path, after, `${signed('-', find)}\n${signed('+', replace)}`, o))) return REFUSED
        return `Edited ${await agent.edit(checkpoint, path, find, replace)}.`
      })
    }),
    write_file: tool({
      description: 'Create a file, or replace all of its text.',
      inputSchema: z.object({ path, content: z.string() }),
      execute: inOrder(async ({ path, content }, o) => {
        requireSaved(path)
        if (!(await mayChange(path, async () => content, visible(content), o))) return REFUSED
        return `Wrote ${await agent.write(checkpoint, path, content)}.`
      })
    }),
    delete_file: tool({
      description: 'Delete a file.',
      inputSchema: z.object({ path }),
      execute: inOrder(async ({ path }, o) => {
        requireSaved(path)
        if (!(await mayChange(path, async () => '', 'Delete the file.', o))) return REFUSED
        return `Deleted ${await agent.remove(checkpoint, path)}.`
      })
    }),
    run_command: tool({
      description: 'Run a PowerShell command in the workspace folder. The user may be asked first.',
      inputSchema: z.object({ command: z.string(), timeout_seconds: z.number().int().min(1).max(600).optional() }),
      execute: inOrder(runCommand)
    }),
    read_problems: tool({
      description: "Read the errors and warnings of the editor's Problems panel.",
      inputSchema: z.object({}),
      execute: safe(problems)
    }),
    todo: tool({
      description: 'Show the user your list of tasks. Send the whole list every time.',
      inputSchema: z.object({ items: z.array(z.object({ text: z.string(), status: z.enum(['pending', 'in_progress', 'done']) })) }),
      execute: async () => 'Shown.'
    }),
    ask_user: tool({
      description: 'Ask the user a question and wait for the answer.',
      inputSchema: z.object({ question: z.string(), options: z.array(z.string()).optional() }),
      execute: safe(({ question, options = [] }, o) => ask(o.toolCallId, { kind: 'question', question, options }, o.abortSignal ?? never))
    }),
    load_skill: tool({
      description: 'Load a skill.',
      inputSchema: z.object({ name: z.string() }),
      execute: safe(async ({ name }) => {
        const { text, dir, files } = await skills.load(name)
        return `Base folder: ${dir}\nOther files: ${files.join(', ') || 'none'}\n\n${text}`
      })
    }),
    read_skill_file: tool({
      description: 'Read another file of a skill.',
      inputSchema: z.object({ name: z.string(), path: z.string().describe("Relative to the skill's folder") }),
      execute: safe(({ name, path }) => skills.file(name, path))
    })
  }
}
