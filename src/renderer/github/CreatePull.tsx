import { useEffect, useState } from 'react'
import { AnimatedCheckbox } from '@/components/animated-checkbox'
import { Button } from '@/components/button'
import { Dropdown } from '@/components/dropdown'
import { MultiLineTextField } from '@/components/multi-line-text-field'
import { TextInput } from '@/components/text-input'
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
      className="flex flex-col gap-3 px-3 pb-4"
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
      {!draft && !error && <p className="text-muted-foreground">Loading…</p>}
      {draft && (
        <>
          <TextInput label="Title" value={draft.title} onValueChange={(title) => setDraft({ ...draft, title })} />
          <MultiLineTextField label="Text" minRows={4} maxRows={12} value={draft.body} onValueChange={(body) => setDraft({ ...draft, body })} />
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate" title={branch ?? undefined}>
              {branch} →
            </span>
            <Dropdown
              label="Into"
              className="h-8 max-w-40 min-w-0"
              options={draft.bases.map((b) => ({ value: b, label: b }))}
              value={draft.base}
              onValueChange={(base) => setDraft({ ...draft, base })}
            />
          </div>
          <AnimatedCheckbox className="text-sm" label="Draft" checked={isDraft} onCheckedChange={(on) => setIsDraft(on === true)} />
        </>
      )}
      <div className="flex gap-2">
        {draft && (
          <Button type="submit" size="sm" className="flex-1" disabled={!!busy || !draft.title.trim() || !draft.base}>
            {busy ? `${busy}…` : 'Create'}
          </Button>
        )}
        <Button size="sm" variant="outline" className={draft ? undefined : 'flex-1'} onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  )
}
