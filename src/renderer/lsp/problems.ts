import type { editor } from 'monaco-editor/editor/editor.api'
import type { Diagnostic } from 'vscode-languageserver-protocol'
import { create } from 'zustand'
import type { ServerId } from '../../shared/servers'
import { openDocs } from '../editor/models'
import { monaco } from '../monaco/setup'
import { toMarker } from './convert'

/** What each server found, by file. */
export const useProblems = create<Partial<Record<ServerId, Record<string, Diagnostic[]>>>>()(() => ({}))

const owner = (id: ServerId) => `lsp-${id}`

export function showMarkers(id: ServerId, model: editor.ITextModel, diagnostics: Diagnostic[]): void {
  monaco.editor.setModelMarkers(model, owner(id), diagnostics.map(toMarker))
}

export function setProblems(id: ServerId, path: string, diagnostics: Diagnostic[]): void {
  const { [path]: _, ...rest } = useProblems.getState()[id] ?? {}
  useProblems.setState({ [id]: diagnostics.length > 0 ? { ...rest, [path]: diagnostics } : rest })
  const open = openDocs().find((d) => d.doc === path)
  if (open) showMarkers(id, open.model, diagnostics)
}

export function clearProblems(id: ServerId): void {
  const { [id]: _, ...rest } = useProblems.getState()
  useProblems.setState(rest, true)
  for (const { model } of openDocs()) showMarkers(id, model, [])
}

/** How many errors and warnings there are. */
export function countProblems(problems = useProblems.getState()): { errors: number; warnings: number } {
  const severities = allProblems(problems).map((p) => p.diagnostic.severity ?? 1)
  return { errors: severities.filter((s) => s === 1).length, warnings: severities.filter((s) => s === 2).length }
}

export function allProblems(problems = useProblems.getState()): { path: string; diagnostic: Diagnostic }[] {
  return Object.values(problems)
    .flatMap((files) => Object.entries(files).flatMap(([path, list]) => list.map((diagnostic) => ({ path, diagnostic }))))
    .sort((a, b) => a.path.localeCompare(b.path) || a.diagnostic.range.start.line - b.diagnostic.range.start.line)
}
