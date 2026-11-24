import { type FormEvent, useEffect, useState } from 'react'
import { ThinScrollbar } from 'zjkm-ui/thin-scrollbar'
import { toast } from 'zjkm-ui/toaster'
import { provider, type ProviderId } from '../../shared/ai'
import { errorText } from '../errors'

export function Settings() {
  const [providers, setProviders] = useState<{ id: ProviderId; ready: boolean }[]>([])

  useEffect(() => {
    const load = () =>
      window.meicode.ai.providers().then(setProviders, (e: unknown) => void toast('Could not read the keys', { description: errorText(e) }))
    void load()
    return window.meicode.ai.onKeysChange(() => void load())
  }, [])

  return (
    <ThinScrollbar label="AI settings" className="fill">
      <div className="ai-settings">
        <h3>Keys</h3>
        {providers.filter(({ id }) => provider(id).keyHeader).map((p) => <Key key={p.id} {...p} />)}
        <p className="empty">Keys are encrypted on this computer. Ollama needs none; its address is in settings.json.</p>
      </div>
    </ThinScrollbar>
  )
}

function Key({ id, ready }: { id: ProviderId; ready: boolean }) {
  const { name } = provider(id)
  const [text, setText] = useState('')
  const save = (key: string | null) =>
    window.meicode.ai.setKey(id, key).then(
      () => setText(''),
      (e: unknown) => void toast(`Could not save the ${name} key`, { description: errorText(e) })
    )
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (text.trim()) void save(text)
  }
  return (
    <form className="ai-key" role="group" aria-label={name} onSubmit={onSubmit}>
      <span>{name}</span>
      <input
        type="password"
        aria-label={`${name} key`}
        placeholder={ready ? 'Saved' : 'Paste a key'}
        autoComplete="off"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <button className="primary">Save</button>
      {ready && (
        <>
          <small>Saved</small>
          <button type="button" className="link" onClick={() => void save(null)}>
            Remove
          </button>
        </>
      )}
    </form>
  )
}
