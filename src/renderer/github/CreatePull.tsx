import { useEffect, useState } from 'react'
import type { PullDraft } from '../../shared/github'
import { errorText } from '../errors'
import { report } from '../scm/git'
import { useStore } from '../store'
import { refreshGitHub } from './github'

export function CreatePull({ onDone }: { onDone: () => void }) {
  const branch = useStore((s) => s.git?.branch)
  const busy = useStore((s) => s.gitBusy)
  const [draft, setDraft] = useState<PullDraft>()
  const [isDraft, setIsDraft] = useState(false)
  const [error, setError] = useState<string>()
  useEffect(() => {
    window.meicode.github.draftPull().then(setDraft, (e) => setError(errorText(e)))
  }, [])
  const create = async () => {
    const { title, body, base } = draft!
    if (!(await report('Open Pull Request', () => window.meicode.github.createPull({ title, body, base, draft: isDraft })))) return
    onDone()
    void refreshGitHub()
  }
  return (
    <form
      className="commit-box"
      aria-label="New pull request"
      onSubmit={(e) => {
        e.preventDefault()
        void create()
      }}
    >
      {error && (
        <p className="agent-error" role="alert">
          {error}
        </p>
      )}
      {!draft && !error && <p className="agent-status">Loading…</p>}
      {draft && (
        <>
          <input aria-label="Title" placeholder="Title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          <textarea aria-label="Text" placeholder="Text" rows={5} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
          <label className="github-into">
            {branch} →
            <select aria-label="Into" value={draft.base} onChange={(e) => setDraft({ ...draft, base: e.target.value })}>
              {draft.bases.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
          </label>
          <label className="github-into">
            <input type="checkbox" checked={isDraft} onChange={(e) => setIsDraft(e.target.checked)} /> Draft
          </label>
          <button type="submit" className="primary" disabled={!!busy || !draft.title.trim() || !draft.base}>
            {busy ? `${busy}…` : 'Create'}
          </button>
        </>
      )}
      <button type="button" onClick={onDone}>
        Cancel
      </button>
    </form>
  )
}
