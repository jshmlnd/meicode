export interface Command {
  id: string
  title: string
  keybinding?: string
  /** A key the editor or the system handles by itself; it is only shown. */
  hint?: string
  /** The terminal's shell keeps this key when it has focus. */
  notInTerminal?: boolean
  /** When this is false, its shortcut is left to others. */
  enabled?: () => boolean
  run: () => void
}

const commands = new Map<string, Command>()
let custom: Record<string, string | null> = {}

export function registerCommand(c: Command): () => void {
  if (commands.has(c.id)) throw new Error(`Command ${c.id} is already registered`)
  commands.set(c.id, c)
  return () => void commands.delete(c.id)
}

export const allCommands = (): Command[] => [...commands.values()]
export const runCommand = (id: string): void => commands.get(id)?.run()

/** The user's own shortcuts, by command id. null takes a command's shortcut away. */
export const setKeybindings = (keys: Record<string, string | null>): void => void (custom = keys)
/** The shortcut a command has now. */
export function keyOf(c: Command): string | undefined {
  const own = Object.hasOwn(custom, c.id) ? custom[c.id] : undefined
  if (own === undefined) return c.keybinding
  return own === null ? undefined : (parseKey(own) ?? c.keybinding)
}

const NAMES: Record<string, string> = {
  esc: 'Escape', del: 'Delete', ins: 'Insert', return: 'Enter', space: 'Space',
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight'
}
const KEYS = ['Escape', 'Delete', 'Insert', 'Enter', 'Tab', 'Backspace', 'Home', 'End', 'PageUp', 'PageDown', ...Object.values(NAMES)]
const MODIFIERS = ['Ctrl', 'Shift', 'Alt', 'Meta']

/** 'shift + ctrl + k' becomes 'Ctrl+Shift+K'; null if it is no shortcut. Without Ctrl, Alt or an F key it would block typing. */
export function parseKey(text: string): string | null {
  const parts = text.replace(/\s+/g, '').split(/\+(?!$)/)
  const last = parts.pop()!
  const key = NAMES[last.toLowerCase()] ?? KEYS.find((k) => k.toLowerCase() === last.toLowerCase()) ?? last.toUpperCase()
  const modifiers = parts.map((p) => MODIFIERS.find((m) => m.toLowerCase() === p.toLowerCase()))
  if (modifiers.includes(undefined) || new Set(modifiers).size < modifiers.length) return null
  const isF = /^F([1-9]|1\d|2[0-4])$/.test(key)
  if (!isF && !KEYS.includes(key) && [...key].length !== 1) return null
  if (!isF && !modifiers.includes('Ctrl') && !modifiers.includes('Alt')) return null
  return [...MODIFIERS.filter((m) => modifiers.includes(m)), key].join('+')
}

export function matchKeybinding(e: KeyboardEvent): Command | undefined {
  const held = [e.ctrlKey && 'CTRL', e.shiftKey && 'SHIFT', e.altKey && 'ALT', e.metaKey && 'META'].filter(Boolean)
  const keys = [e.key === ' ' ? 'SPACE' : e.key.toUpperCase()]
  // With Shift these keys type another character.
  if (/^Digit\d$/.test(e.code ?? '')) keys.push(e.code.slice(5))
  if (e.code === 'Backquote') keys.push('`')
  const pressed = keys.map((key) => [...held, key].join('+'))
  const found = allCommands().filter((c) => (c.enabled?.() ?? true) && pressed.includes(keyOf(c)?.toUpperCase() ?? ''))
  // One the user chose wins over one that came with meicode.
  return found.find((c) => Object.hasOwn(custom, c.id)) ?? found[0]
}
