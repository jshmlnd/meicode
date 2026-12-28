import type { editor } from 'monaco-editor/editor/editor.api'
import { useEffect, useRef, useState } from 'react'
import { toast } from '../ui/toast'
import { languageForPath } from '../../shared/languages'
import { watchFocus } from '../editor/focus'
import { editorOptions } from '../editor/CodeView'
import type { DiffRange, DiffVersion } from '../editor/tabs'
import { isHere } from '../review/open'
import { useReview } from '../review/state'
import { useFindings } from '../review/useFindings'
import { minimalEdits } from '../editor/minimalEdits'
import { getModel } from '../editor/models'
import { errorText } from '../errors'
import { useShareCursors } from '../liveshare/share'
import { monaco, setupMonaco } from '../monaco/setup'
import { useStore } from '../store'
import { attempt } from './git'
import { type Hunk, hunkAtLine, hunksBetween, revertHunk, stageHunk } from './hunks'

const LF = 1 // monaco EndOfLinePreference.LF

function setText(model: editor.ITextModel, text: string): void {
  const before = model.getValue(LF)
  if (before !== text) model.pushEditOperations([], minimalEdits(before, text), () => null)
}

const problem = (text: string) =>
  text === 'outside workspace' ? 'This file is outside the opened folder. Open the whole repository to see its changes.' : text

/**
 * Unstaged: the staged version against the live, editable file.
 * Staged: the last commit against the staged version, read-only.
 * With a checkpoint: the file as it was then against the live file.
 * With a version: the file as Local History has it against the live file.
 * With a range: the file in two commits, read-only.
 */
export function DiffView(props: { path: string; staged: boolean; checkpoint?: string; version?: DiffVersion; range?: DiffRange }) {
  const { path, staged, checkpoint, version, range } = props
  const host = useRef<HTMLDivElement>(null)
  const [message, setMessage] = useState<string>()
  const [modified, setModified] = useState<editor.ICodeEditor>()
  const reviewed = useReview((s) => (range ? s.head === range.head : !staged && isHere(s, useStore.getState().git?.branch)))
  useFindings(modified, reviewed ? path : undefined)
  const [refresh, setRefresh] = useState<() => Promise<void>>()
  const gitVersion = useStore((s) => s.gitVersion)

  useEffect(() => {
    let gone = false
    let cleanup = () => {}
    const watch = watchFocus()
    const build = async () => {
      await setupMonaco()
      const { git } = window.meicode
      const language = languageForPath(path)
      // A renamed file is compared with its old name.
      const before = () =>
        useStore.getState().git?.files.find((f) => f.path === path && f.origPath)?.origPath ?? path
      const readBase = async () => {
        if (range) return window.meicode.review.show(range.base, range.oldPath ?? path)
        if (!checkpoint && !version) return staged ? git.show('HEAD', before()) : git.show('INDEX', path)
        const content = version ? await window.meicode.history.content(path, version.id) : await window.meicode.agent.original(checkpoint!, path)
        if (content && content.kind !== 'text') throw new Error('This file is not text, so its changes cannot be shown.')
        return content?.text ?? null
      }

      const base = monaco.editor.createModel((await readBase()) ?? '', language)
      cleanup = () => base.dispose()
      let current: editor.ITextModel
      let ownCurrent = true
      if (staged) {
        const text = range ? window.meicode.review.show(range.head, path) : git.show('INDEX', path)
        current = monaco.editor.createModel((await text) ?? '', language)
      } else {
        const deleted = checkpoint || version || useStore.getState().git?.files.some((f) => f.path === path && f.worktree === 'D')
        const model = deleted ? await getModel(path).catch(() => null) : await getModel(path)
        if (typeof model === 'string') throw new Error('This file is not text, so its changes cannot be shown.')
        // A deleted file is compared with nothing.
        current = model ?? monaco.editor.createModel('', language)
        ownCurrent = model === null
      }
      const diff = gone
        ? undefined
        : monaco.editor.createDiffEditor(host.current!, {
            ...editorOptions(),
            readOnly: staged || ownCurrent,
            originalEditable: false
          })
      cleanup = () => {
        setModified(undefined)
        diff?.dispose()
        base.dispose()
        if (ownCurrent) current.dispose()
      }
      if (!diff) return cleanup()
      diff.setModel({ original: base, modified: current })
      if (!watch.movedOn()) diff.getModifiedEditor().focus()
      watch.stop()
      setModified(diff.getModifiedEditor())

      const atCursor = (run: (h: Hunk, baseText: string, text: string) => Promise<unknown>) => () => {
        const [baseText, text] = [base.getValue(LF), current.getValue(LF)]
        const line = diff.getModifiedEditor().getPosition()?.lineNumber ?? 1
        const hunks = hunksBetween(baseText, text)
        if (!hunks) return void toast('This file changed too much to split', { description: 'Stage or unstage the whole file instead.' })
        const hunk = hunkAtLine(hunks, line)
        return hunk ? run(hunk, baseText, text) : undefined
      }
      const add = (id: string, label: string, run: () => unknown) =>
        diff.getModifiedEditor().addAction({
          id,
          label,
          contextMenuGroupId: '0_scm',
          run: async () => void (await run())
        })

      if (checkpoint || version || range) {
        // Hunks are staged and reverted against git's index, which this is not.
      } else if (staged) {
        add(
          'unstage-hunk',
          'Unstage Hunk',
          atCursor((h, headText, text) =>
            attempt('Unstage hunk', async () => {
              // A newly added file has no earlier version to go back to.
              if ((await readBase()) === null) return git.unstage([path])
              return git.writeIndex(path, text, revertHunk(headText, text, h))
            })
          )
        )
      } else if (!ownCurrent) {
        add(
          'stage-hunk',
          'Stage Hunk',
          atCursor((h, indexText, text) =>
            attempt('Stage hunk', async () => {
              // An untracked file has no staged version to add to.
              if ((await readBase()) === null) return git.stage([path])
              return git.writeIndex(path, indexText, stageHunk(indexText, text, h))
            })
          )
        )
        add(
          'revert-hunk',
          'Revert Hunk',
          atCursor(async (h, indexText, text) => setText(current, revertHunk(indexText, text, h)))
        )
      }

      // Versions and commits do not change.
      if (version || range) return
      setRefresh(() => async () => {
        const [newBase, newCurrent] = await Promise.all([readBase(), staged ? git.show('INDEX', path) : null])
        if (base.isDisposed()) return
        setText(base, newBase ?? '')
        if (staged) setText(current, newCurrent ?? '')
      })
    }
    build().catch((e: unknown) => !gone && setMessage(problem(errorText(e))))
    return () => {
      gone = true
      cleanup()
    }
  }, [path, staged, checkpoint, version?.id])

  useShareCursors(modified, staged || range ? undefined : path)

  useEffect(() => void refresh?.(), [refresh, gitVersion])

  const reveal = useStore((s) => s.revealDiff)
  useEffect(() => {
    if (!modified || !range || reveal?.path !== path) return
    modified.setPosition({ lineNumber: reveal.line, column: 1 })
    modified.revealLineInCenter(reveal.line)
    useStore.setState({ revealDiff: null })
  }, [modified, reveal])

  return (
    <div className="code-view">
      <div ref={host} className="code-host" hidden={!!message} />
      {message && <p className="empty centered">{message}</p>}
    </div>
  )
}
