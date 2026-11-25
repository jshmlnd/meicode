import { when } from '../history/history'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'
import { baseName, close, docName, open, split, togglePreview } from './actions'
import { canPreview, docKey, type Group, noteDoc, type Tab, tabKey } from './tabs'

function title(t: Tab): string {
  if (t.kind === 'settings') return 'settings.json'
  if (t.kind === 'workflow') return 'Workflow'
  if (t.kind === 'note') return docName(noteDoc(t.id))
  if (t.kind === 'diff' && t.version) return `${baseName(t.path)} (${when(t.version.time)})`
  return t.kind === 'file' ? baseName(t.path) : `${baseName(t.path)} (${t.range ? 'Review' : t.checkpoint ? 'AI changes' : t.staged ? 'Index' : 'Working Tree'})`
}

export function TabBar({ group }: { group: Group }) {
  const dirty = useStore((s) => s.dirty)
  useStore((s) => s.notes) // a renamed note renames its tab
  return (
    <div className="tab-bar">
      <div className="tabs" role="tablist" aria-label="Open editors">
        {group.tabs.map((t) => {
          const key = tabKey(t)
          const doc = docKey(t)
          const unsaved = doc !== null && dirty.includes(doc)
          return (
            <div
              key={key}
              className="tab"
              title={'path' in t ? t.path : undefined}
              onAuxClick={(e) => e.button === 1 && void close(group.id, key)}
            >
              <button role="tab" aria-selected={key === group.active} onClick={() => open(t)}>
                {title(t)}
              </button>
              <button
                className={unsaved ? 'tab-close unsaved' : 'tab-close'}
                aria-label={`Close ${title(t)}${unsaved ? ' (unsaved)' : ''}`}
                onClick={() => void close(group.id, key)}
              >
                {unsaved ? '●' : <Icon name="close" />}
              </button>
            </div>
          )
        })}
      </div>
      {canPreview(group.tabs.find((t) => tabKey(t) === group.active)) && (
        <button
          title="Toggle Markdown Preview"
          aria-label="Toggle Markdown preview"
          aria-pressed={!!group.preview}
          onClick={togglePreview}
        >
          <Icon name="preview" />
        </button>
      )}
      {group.active && (
        <button title="Split Editor Right (Ctrl+\)" aria-label="Split editor right" onClick={split}>
          <Icon name="split" />
        </button>
      )}
    </div>
  )
}
