import { getToolName, type ToolUIPart } from 'ai'

/** Calls that only look, and what each of them looked at. */
const LOOKS: Record<string, [one: string, more: string]> = {
  read_file: ['file', 'files'], list_files: ['file list', 'file lists'], search: ['search', 'searches']
}

/** Puts calls in a row that only look together. The others stay on their own. */
export function grouped(calls: ToolUIPart[]): ToolUIPart[][] {
  const groups: ToolUIPart[][] = []
  for (const call of calls) {
    const last = groups.at(-1)
    if (last && getToolName(call) in LOOKS && getToolName(last[0]!) in LOOKS) last.push(call)
    else groups.push([call])
  }
  return groups
}

export const busy = (call: ToolUIPart): boolean => call.state !== 'output-available' && call.state !== 'output-error'

/** Such as "18 files, 1 file list". A file that was read twice counts once. */
export function explored(calls: ToolUIPart[]): string {
  const kinds = Object.entries(LOOKS).flatMap(([name, [one, more]]) => {
    const n = new Set(calls.filter((c) => getToolName(c) === name).map((c) => JSON.stringify(name === 'read_file' ? (c.input as { path?: string })?.path : c.input))).size
    return n > 0 ? [`${n} ${n === 1 ? one : more}`] : []
  })
  const failed = calls.filter((c) => c.state === 'output-error').length
  return [...kinds, ...(failed > 0 ? [`${failed} failed`] : [])].join(', ')
}
