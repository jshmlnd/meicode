import { type FormEvent, useRef, useState } from 'react'
import { AlertDialog } from 'zjkm-ui/alert-dialog'
import { ThinScrollbar } from 'zjkm-ui/thin-scrollbar'
import { toast } from 'zjkm-ui/toaster'
import type { Found, Installed } from '../../shared/api'
import type { Manifest } from '../../shared/manifest'
import { errorText } from '../errors'
import { useStore } from '../store'

const publisher = (id: string) => id.split('.')[0]
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export async function installFile(): Promise<void> {
  useStore.getState().showSideView('extensions')
  await window.meicode.extensions.installFile().catch((e) => toast('Could not install it', { description: errorText(e) }))
}

function Contents({ of }: { of: Manifest }) {
  const part = (title: string, lines: string[]) =>
    lines.length > 0 && (
      <>
        <h3>{title}</h3>
        <ul>
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </>
    )
  return (
    <>
      {part('Loaded', of.loaded)}
      {of.loaded.length === 0 && <p>meicode can use nothing of it.</p>}
      {part('Ignored', of.ignored)}
    </>
  )
}

export function ExtensionsView() {
  const api = window.meicode.extensions
  const installed = useStore((s) => s.extensions)
  const problem = useStore((s) => s.extensionsError)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<Found[]>()
  const [details, setDetails] = useState<Record<string, Manifest | string>>({})
  const [updates, setUpdates] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<readonly string[]>([])
  const [message, setMessage] = useState<string>()
  const [removing, setRemoving] = useState<Installed>()
  const latest = useRef(0)

  const search = async (e: FormEvent) => {
    e.preventDefault()
    const id = ++latest.current
    setFound(undefined)
    setDetails({})
    if (!query.trim()) return setMessage(undefined)
    setMessage('Searching…')
    try {
      const list = await api.search(query.trim())
      if (id !== latest.current) return
      setFound(list)
      setMessage(list.length === 0 ? 'No results' : undefined)
    } catch (err) {
      if (id === latest.current) setMessage(errorText(err))
    }
  }
  const look = async (id: string) => {
    if (details[id] && typeof details[id] !== 'string') return
    const asked = latest.current
    const answer = await api.detail(id).then((d) => d.manifest, errorText)
    if (asked === latest.current) setDetails((all) => ({ ...all, [id]: answer }))
  }
  const check = async () => {
    const id = ++latest.current
    setMessage('Checking…')
    try {
      const newer = await api.updates()
      setUpdates(newer)
      const n = Object.keys(newer).length
      if (id === latest.current) setMessage(n === 0 ? 'Everything is up to date.' : n === 1 ? '1 update' : `${n} updates`)
    } catch (err) {
      if (id === latest.current) setMessage(errorText(err))
    }
  }
  const run = async (id: string, what: string, action: Promise<void>) => {
    setBusy((all) => [...all, id])
    await action.catch((e) => toast(`Could not ${what}`, { description: errorText(e) }))
    setBusy((all) => all.filter((other) => other !== id))
  }
  const install = (id: string, name: string) => void run(id, `install ${name}`, api.install(id))

  return (
    <div className="column">
      <form className="search-form" onSubmit={(e) => void search(e)}>
        <input
          aria-label="Search Open VSX"
          placeholder="Search Open VSX (Enter)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </form>
      <div className="extension-tools">
        <button onClick={() => void installFile()}>Install from VSIX…</button>
        <button onClick={() => void check()}>Check for Updates</button>
      </div>
      <p className="search-message" role="status">
        {message}
      </p>
      <ThinScrollbar label="Extensions" className="fill">
        {found && found.length > 0 && (
          <section aria-label="Open VSX">
            <h2>Open VSX</h2>
            {found.map((f) => {
              const detail = details[f.id]
              const here = installed.some((m) => same(m.id, f.id))
              return (
                <details key={f.id} className="extension" onToggle={(e) => e.currentTarget.open && void look(f.id)}>
                  <summary>
                    <strong>{f.name}</strong> <small>{here ? 'Installed' : f.version}</small>
                    <small>
                      {publisher(f.id)} · {f.downloads.toLocaleString('en')} downloads
                    </small>
                    <span>{f.description}</span>
                  </summary>
                  {detail === undefined && <p>Loading…</p>}
                  {typeof detail === 'string' && <p>{detail}</p>}
                  {typeof detail === 'object' && (
                    <>
                      <Contents of={detail} />
                      {!here && detail.loaded.length > 0 && (
                        <button className="primary" disabled={busy.includes(f.id)} onClick={() => install(f.id, f.name)}>
                          {busy.includes(f.id) ? 'Installing…' : 'Install'}
                        </button>
                      )}
                    </>
                  )}
                </details>
              )
            })}
          </section>
        )}
        <section aria-label="Installed">
          <h2>Installed</h2>
          {problem ? <p className="empty">{problem}</p> : installed.length === 0 && <p className="empty">No extensions</p>}
          {installed.map((m) => {
            const update = updates[m.id]
            const wait = busy.includes(m.id)
            return (
              <details key={m.id} className="extension">
                <summary>
                  <strong>{m.name}</strong> <small>{m.enabled ? m.version : `${m.version} · Off`}</small>
                  <small>{m.version && publisher(m.id)}</small>
                  <span>{m.description}</span>
                </summary>
                <Contents of={m} />
                <div className="extension-actions">
                  {update && update !== m.version && (
                    <button className="primary" disabled={wait} onClick={() => install(m.id, m.name)}>
                      Update to {update}
                    </button>
                  )}
                  {m.version && (
                    <button disabled={wait} onClick={() => void run(m.id, 'change it', api.setEnabled(m.id, !m.enabled))}>
                      {m.enabled ? 'Disable' : 'Enable'}
                    </button>
                  )}
                  <button disabled={wait} onClick={() => setRemoving(m)}>
                    Uninstall
                  </button>
                </div>
              </details>
            )
          })}
        </section>
      </ThinScrollbar>
      <AlertDialog
        open={removing !== undefined}
        title={`Uninstall "${removing?.name ?? ''}"?`}
        description="Its files are deleted from this computer."
        confirmLabel="Uninstall"
        tone="danger"
        onConfirm={() => {
          const { id, name } = removing!
          setRemoving(undefined)
          void run(id, `uninstall ${name}`, api.uninstall(id))
        }}
        onCancel={() => setRemoving(undefined)}
      />
    </div>
  )
}
