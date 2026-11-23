import type { editor } from 'monaco-editor/editor/editor.api'
import type { Eol, FileContent } from '../../shared/api'
import { languageForPath } from '../../shared/languages'
import { monaco, setupMonaco } from '../monaco/setup'
import { renamed, SETTINGS_DOC } from './tabs'

type Model = editor.ITextModel
interface Doc {
  model: Model
  eol: Eol
  bom: boolean
  mtimeMs: number
  savedVersion: number
  conflicted: boolean
  saving: Promise<void>
}

const LF = 1 // monaco EndOfLinePreference.LF
const docs = new Map<string, Doc>()
const opening = new Map<string, Promise<Model | 'binary' | 'tooLarge'>>()
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((l) => l())

export function onDirtyChange(cb: () => void): () => void {
  listeners.add(cb)
  return () => void listeners.delete(cb)
}

const language = (key: string) => (key === SETTINGS_DOC ? 'json' : languageForPath(key))

async function read(key: string): Promise<FileContent> {
  if (key !== SETTINGS_DOC) return window.meicode.fs.read(key)
  return { kind: 'text', text: await window.meicode.settings.readRaw(), eol: '\n', bom: false, mtimeMs: 0 }
}

export function getModel(key: string): Promise<Model | 'binary' | 'tooLarge'> {
  const doc = docs.get(key)
  if (doc) return Promise.resolve(doc.model)
  let pending = opening.get(key)
  if (!pending) {
    pending = open(key).finally(() => opening.delete(key))
    opening.set(key, pending)
  }
  return pending
}

async function open(key: string): Promise<Model | 'binary' | 'tooLarge'> {
  await setupMonaco()
  const content = await read(key)
  if (content.kind !== 'text') return content.kind
  const model = monaco.editor.createModel(content.text, language(key))
  const { eol, bom, mtimeMs } = content
  docs.set(key, {
    model, eol, bom, mtimeMs,
    savedVersion: model.getAlternativeVersionId(),
    conflicted: false,
    saving: Promise.resolve()
  })
  model.onDidChangeContent(changed)
  return model
}

const dirty = (d: Doc) => d.model.getAlternativeVersionId() !== d.savedVersion
export const isDirty = (key: string): boolean => {
  const doc = docs.get(key)
  return !!doc && dirty(doc)
}
export const hasDirty = (): boolean => [...docs.values()].some(dirty)
export const dirtyKeys = (): string[] => [...docs].filter(([, d]) => dirty(d)).map(([key]) => key)
export const isConflicted = (key: string): boolean => !!docs.get(key)?.conflicted

export function save(key: string): Promise<void> {
  const doc = docs.get(key)
  if (!doc) return Promise.resolve()
  const run = async () => {
    // Taken before the write, so typing during it still counts as unsaved.
    const version = doc.model.getAlternativeVersionId()
    const text = doc.model.getValue(LF)
    if (key === SETTINGS_DOC) await window.meicode.settings.writeRaw(text)
    else doc.mtimeMs = (await window.meicode.fs.write(key, text, doc.eol, doc.bom)).mtimeMs
    doc.savedVersion = version
    doc.conflicted = false
    changed()
  }
  const result = doc.saving.then(run)
  doc.saving = result.catch(() => {})
  return result
}

export const reconcileDiskChange = (isDirtyNow: boolean): 'reload' | 'keep-and-warn' =>
  isDirtyNow ? 'keep-and-warn' : 'reload'

/** Call when the file changed on disk. Returns what was done, or null if nothing was needed. */
export async function diskChanged(key: string): Promise<'reload' | 'keep-and-warn' | null> {
  const doc = docs.get(key)
  if (!doc) return null
  await doc.saving
  const content = await read(key).catch(() => null)
  if (content?.kind !== 'text' || content.mtimeMs === doc.mtimeMs || docs.get(key) !== doc) return null
  doc.mtimeMs = content.mtimeMs
  const action = reconcileDiskChange(dirty(doc))
  if (action === 'keep-and-warn') {
    if (content.text === doc.model.getValue(LF)) {
      doc.savedVersion = doc.model.getAlternativeVersionId()
      changed()
      return null
    }
    doc.conflicted = true
    return action
  }
  doc.eol = content.eol
  doc.bom = content.bom
  if (content.text !== doc.model.getValue(LF)) {
    // Edit operations, unlike setValue, keep the undo history.
    doc.model.pushEditOperations([], [{ range: doc.model.getFullModelRange(), text: content.text }], () => null)
  }
  doc.savedVersion = doc.model.getAlternativeVersionId()
  changed()
  return action
}

export function release(key: string): void {
  const doc = docs.get(key)
  if (!doc) return
  docs.delete(key)
  doc.model.dispose()
  changed()
}

export function renameDocs(from: string, to: string): void {
  for (const [key, doc] of [...docs]) {
    const next = renamed(key, from, to)
    if (next === key) continue
    docs.delete(key)
    docs.set(next, doc)
    monaco.editor.setModelLanguage(doc.model, language(next))
  }
}
