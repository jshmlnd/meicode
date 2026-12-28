import type { editor } from 'monaco-editor/editor/editor.api'
import type { Eol, FileContent, FsEvent } from '../../shared/api'
import { languageForPath } from '../../shared/languages'
import { monaco, setupMonaco } from '../monaco/setup'
import { workspaceFs } from '../workspaceFs'
import { minimalEdits } from './minimalEdits'
import { isUntitled, noteId, renamed, SETTINGS_DOC } from './tabs'

type Model = editor.ITextModel
interface Doc {
  model: Model
  eol: Eol
  bom: boolean
  stamp: string
  savedVersion: number
  conflicted: boolean
  saving: Promise<void>
}

const LF = 1 // monaco EndOfLinePreference.LF
const docs = new Map<string, Doc>()
const opening = new Map<string, Promise<Model | 'binary' | 'tooLarge'>>()
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((l) => l())

export interface DocEvent {
  type: 'open' | 'change' | 'save' | 'close'
  doc: string
  model: Model
  changes?: editor.IModelContentChange[]
}
const docListeners = new Set<(e: DocEvent) => void>()
const tell = (e: DocEvent) => docListeners.forEach((l) => l(e))

/** What happens to documents; a rename is a close and an open. */
export function onDocEvent(cb: (e: DocEvent) => void): () => void {
  docListeners.add(cb)
  return () => void docListeners.delete(cb)
}
export const openDocs = (): { doc: string; model: Model }[] => [...docs].map(([doc, { model }]) => ({ doc, model }))

export function onDirtyChange(cb: () => void): () => void {
  listeners.add(cb)
  return () => void listeners.delete(cb)
}

function language(key: string): string {
  if (key === SETTINGS_DOC) return 'json'
  if (isUntitled(key)) return 'plaintext'
  return noteId(key) === null ? languageForPath(key) : 'markdown'
}

async function read(key: string): Promise<FileContent> {
  const note = noteId(key)
  if (note !== null) return window.meicode.notes.read(note)
  if (isUntitled(key)) return { kind: 'text', text: '', eol: '\r\n', bom: false, stamp: '' }
  if (key !== SETTINGS_DOC) return workspaceFs.read(key)
  const text = await window.meicode.settings.readRaw()
  return { kind: 'text', text, eol: '\n', bom: false, stamp: text }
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
  const { eol, bom, stamp } = content
  const doc: Doc = {
    model, eol, bom, stamp,
    savedVersion: model.getAlternativeVersionId(),
    conflicted: false,
    saving: Promise.resolve()
  }
  docs.set(key, doc)
  model.onDidChangeContent(({ changes }) => {
    changed()
    const name = nameOf(doc)
    if (name !== undefined) tell({ type: 'change', doc: name, model, changes })
  })
  tell({ type: 'open', doc: key, model })
  return model
}

const nameOf = (doc: Doc) => [...docs].find(([, d]) => d === doc)?.[0]
const dirty = (d: Doc) => d.model.getAlternativeVersionId() !== d.savedVersion
export const isDirty = (key: string): boolean => {
  const doc = docs.get(key)
  return !!doc && dirty(doc)
}
/** Changes when the document is saved or reloaded. */
export const savedVersion = (key: string): number | undefined => docs.get(key)?.savedVersion
export const hasDirty = (): boolean => [...docs.values()].some(dirty)
export const dirtyKeys = (): string[] => [...docs].filter(([, d]) => dirty(d)).map(([key]) => key)
export const isConflicted = (key: string): boolean => !!docs.get(key)?.conflicted

/** Open documents that a file event may concern. */
export const affectedBy = ({ type, path }: FsEvent): string[] =>
  [...docs.keys()].filter(
    (key) =>
      key === path ||
      (path === '' && key !== SETTINGS_DOC && !isUntitled(key)) ||
      // Windows reports a renamed folder once, without its files.
      (type !== 'change' && key.startsWith(path + '/'))
  )

/** 'conflict' means the file changed on disk and was not written; pass `overwrite` to write anyway. `auto`: by Autosave. */
export function save(key: string, overwrite = false, auto = false): Promise<'saved' | 'conflict'> {
  const doc = docs.get(key)
  if (!doc) return Promise.resolve('saved')
  const run = async (): Promise<'saved' | 'conflict'> => {
    if (doc.conflicted && !overwrite) return 'conflict'
    // Taken before the write, so typing during it still counts as unsaved.
    const version = doc.model.getAlternativeVersionId()
    const text = doc.model.getValue(LF)
    const note = noteId(key)
    const expected = overwrite ? undefined : doc.stamp
    if (key === SETTINGS_DOC) {
      await window.meicode.settings.writeRaw(text)
      doc.stamp = text
    } else {
      // The path may have changed while this save waited in line.
      const path = nameOf(doc) ?? key
      const result =
        note === null
          ? await workspaceFs.write(path, text, doc.eol, doc.bom, expected, auto)
          : await window.meicode.notes.write(note, text, expected)
      if ('conflict' in result) {
        doc.conflicted = true
        return 'conflict'
      }
      doc.stamp = result.stamp
    }
    doc.savedVersion = version
    doc.conflicted = false
    changed()
    tell({ type: 'save', doc: nameOf(doc) ?? key, model: doc.model })
    return 'saved'
  }
  const result = doc.saving.then(run)
  doc.saving = result.then(
    () => {},
    () => {}
  )
  return result
}

/** What Save as writes, and how to tell that this version of it is safe on disk. */
export function snapshot(key: string): { text: string; eol: Eol; bom: boolean; saved: () => void } | null {
  const doc = docs.get(key)
  if (!doc) return null
  const version = doc.model.getAlternativeVersionId()
  const saved = () => {
    doc.savedVersion = version
    changed()
  }
  return { text: doc.model.getValue(LF), eol: doc.eol, bom: doc.bom, saved }
}

export const reconcileDiskChange = (isDirtyNow: boolean): 'reload' | 'keep-and-warn' =>
  isDirtyNow ? 'keep-and-warn' : 'reload'

/** Call when the file changed on disk. Returns what was done, or null if nothing was needed. */
export async function diskChanged(key: string): Promise<'reload' | 'keep-and-warn' | null> {
  const doc = docs.get(key)
  if (!doc) return null
  await doc.saving
  const content = await read(key).catch(() => null)
  if (content?.kind !== 'text' || content.stamp === doc.stamp || docs.get(key) !== doc) return null
  doc.stamp = content.stamp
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
  const before = doc.model.getValue(LF)
  // Edit operations, unlike setValue, keep the undo history; and only those lines, what is tied to the others.
  if (content.text !== before) doc.model.pushEditOperations([], minimalEdits(before, content.text), () => null)
  doc.savedVersion = doc.model.getAlternativeVersionId()
  changed()
  tell({ type: 'save', doc: key, model: doc.model })
  return action
}

/** The document Monaco shows under this address, if it is one of the editor's. */
export const docFor = (uri: Model['uri']): string | undefined =>
  [...docs].find(([, d]) => d.model.uri.toString() === uri.toString())?.[0]

const held = new Set<string>()
/** Documents the editor must not let go of while LiveShare guests are editing them. */
export const hold = (key: string): void => void held.add(key)
export const unhold = (key: string): void => void held.delete(key)

/** The document is as it is on disk, whatever was done to the model to get it there. */
export function markSaved(key: string): void {
  const doc = docs.get(key)
  if (!doc) return
  doc.savedVersion = doc.model.getAlternativeVersionId()
  changed()
}

export function release(key: string): void {
  const doc = docs.get(key)
  if (!doc || held.has(key)) return
  tell({ type: 'close', doc: key, model: doc.model })
  docs.delete(key)
  doc.model.dispose()
  changed()
}

/** Call when the known languages changed. */
export function refreshLanguages(): void {
  for (const [key, doc] of docs) if (doc.model.getLanguageId() !== language(key)) monaco.editor.setModelLanguage(doc.model, language(key))
}

export function renameDocs(from: string, to: string): void {
  for (const [key, doc] of [...docs]) {
    const next = renamed(key, from, to)
    if (next === key) continue
    tell({ type: 'close', doc: key, model: doc.model })
    docs.delete(key)
    docs.set(next, doc)
    monaco.editor.setModelLanguage(doc.model, language(next))
    tell({ type: 'open', doc: next, model: doc.model })
  }
}
