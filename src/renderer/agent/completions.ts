import type { languages } from 'monaco-editor/editor/editor.api'
import { errorText } from '../errors'
import { useStore } from '../store'
import { completable } from './completable'
import type { CopilotItem } from './copilot'
import { languageModel, useChoice } from './models'
import { useAgent } from './state'

const ACCEPTED = 0 // monaco InlineCompletionEndOfLifeReasonKind.Accepted
const BEFORE = 4000
const AFTER = 1000

export function around(text: string, offset: number): { before: string; after: string } {
  const low = (at: number) => /[\uDC00-\uDFFF]/.test(text[at] ?? '')
  let start = Math.max(0, offset - BEFORE)
  let end = Math.min(text.length, offset + AFTER)
  // Not in the middle of a letter that takes two places.
  if (low(start)) start++
  if (low(end)) end--
  return { before: text.slice(start, offset), after: text.slice(offset, end) }
}

/** Models often wrap the answer, or repeat the line they continue. */
export function cleanCompletion(raw: string, before: string): string {
  const text = (/^\s*```[^\n]*\n(.*?)\n?```\s*$/s.exec(raw)?.[1] ?? raw).trimEnd()
  const line = before.slice(before.lastIndexOf('\n') + 1).trimStart()
  return line && text.startsWith(line) ? text.slice(line.length) : text
}

export function toggleCompletions(): void {
  const { completions, completionsOn } = useChoice.getState()
  if (completionsOn || completions) return void useChoice.setState({ completionsOn: !completionsOn })
  useStore.getState().showRight('agent')
  useAgent.setState({ page: 'settings' })
}

const SYSTEM = `You complete code while the user types it. You get a file with <CURSOR> at the place of the cursor.
Reply with only the text to insert there: no explanation, no code fence, nothing that is already in the file. Keep it short: the rest of the line, or a few lines. If nothing useful fits, reply with nothing.`

function report(e: unknown): void {
  const { output, appendOutput } = useStore.getState()
  const line = `Completion failed: ${errorText(e)}`
  // The same failure after every key says nothing new.
  if (output['AI']?.at(-1) !== line) appendOutput('AI', line)
}

export function registerCompletions(api: typeof languages): void {
  api.registerInlineCompletionsProvider('*', {
    debounceDelayMs: 300,
    async provideInlineCompletions(model, position, _context, token) {
      const { completions, completionsOn } = useChoice.getState()
      if (!completionsOn || !completions) return { items: [] }
      if (completions.provider === 'copilot') {
        const [{ docFor }, { copilotCompletions }] = await Promise.all([import('../editor/models'), import('./copilot')])
        const doc = docFor(model.uri)
        if (!doc || !completable(doc)) return { items: [] }
        try {
          return { items: await copilotCompletions(doc, model, position, token) }
        } catch (e) {
          report(e)
          return { items: [] }
        }
      }
      const [{ docFor }, { generateText }, chosen] = await Promise.all([
        import('../editor/models'), import('ai'), languageModel(completions)
      ])
      const doc = docFor(model.uri)
      if (!completable(doc) || model.isDisposed() || token.isCancellationRequested) return { items: [] }
      const { before, after } = around(model.getValue(), model.getOffsetAt(position))
      const stop = new AbortController()
      const listening = token.onCancellationRequested(() => stop.abort())
      try {
        const { text } = await generateText({
          model: chosen,
          system: SYSTEM,
          prompt: `File: ${doc}\n\n${before}<CURSOR>${after}`,
          maxOutputTokens: 256,
          maxRetries: 0,
          abortSignal: stop.signal
        })
        const insertText = cleanCompletion(text, before)
        const { lineNumber, column } = position
        const range = { startLineNumber: lineNumber, startColumn: column, endLineNumber: lineNumber, endColumn: column }
        return { items: insertText.trim() ? [{ insertText, range }] : [] }
      } catch (e) {
        if (!stop.signal.aborted) report(e)
        return { items: [] }
      } finally {
        listening.dispose()
      }
    },
    handleItemDidShow: (_all, item) => 'accepted' in item && void import('./copilot').then((c) => c.shown(item as CopilotItem)),
    handleEndOfLifetime: (_all, item, reason) => 'accepted' in item && reason.kind === ACCEPTED && void import('./copilot').then((c) => c.taken(item as CopilotItem)),
    disposeInlineCompletions() {}
  })
}
