import { Button } from '@/components/button'
import { EditorTab, type EditorTabFile } from '@/components/editor-tab'
import { Tooltip } from '@/components/tooltip'
import { useExtensions } from '../extensions/state'
import { fileIcon, iconUrl } from '../explorer/icons'
import { HELP, HelpView } from '../help/HelpView'
import { MarkdownPreview } from '../notes/MarkdownPreview'
import { DiffView } from '../scm/DiffView'
import { SettingsView } from '../settings/SettingsView'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'
import { WorkflowView } from '../workflow/WorkflowView'
import { baseName, close, docName, focusGroup, open, order, split, togglePreview } from './actions'
import { CodeView } from './CodeView'
import { canPreview, docKey, type Group, noteDoc, type Tab, tabKey, untitledDoc } from './tabs'

function label(t: Tab): string {
  if (t.kind === 'settings') return 'settings.json'
  if (t.kind === 'preferences') return 'Settings'
  if (t.kind === 'help') return HELP[t.page].title
  if (t.kind === 'untitled') return docName(untitledDoc(t.id))
  if (t.kind === 'workflow') return 'Workflow'
  if (t.kind === 'note') return docName(noteDoc(t.id))
  return t.kind === 'file' ? baseName(t.path) : `${baseName(t.path)} (${t.checkpoint ? 'AI changes' : t.staged ? 'Index' : 'Working Tree'})`
}

function icon(t: Tab) {
  if (t.kind === 'workflow') return <Icon name="workflow" />
  if (t.kind === 'preferences') return <Icon name="settings" />
  // The same as in the file tree.
  const name = 'path' in t ? baseName(t.path) : t.kind === 'note' || t.kind === 'help' ? 'note.md' : t.kind === 'untitled' ? 'untitled.txt' : 'settings.json'
  return <img src={iconUrl(fileIcon(name))} alt="" draggable={false} className="size-4" />
}

export function EditorGroup({ group }: { group: Group }) {
  const dirty = useStore((s) => s.dirty)
  useStore((s) => s.notes) // a renamed note renames its tab
  useExtensions((s) => s.icons)
  const tab = group.tabs.find((t) => tabKey(t) === group.active)
  const previewable = canPreview(tab)
  const preview = previewable && !!group.preview
  const files = group.tabs.map((t): EditorTabFile => {
    const doc = docKey(t)
    return {
      name: tabKey(t),
      label: label(t),
      title: 'path' in t ? t.path : undefined,
      icon: icon(t),
      unsaved: doc !== null && dirty.includes(doc)
    }
  })
  return (
    <section
      className="column"
      aria-label="Editor group"
      onFocusCapture={() => focusGroup(group.id)}
      onPointerDownCapture={() => focusGroup(group.id)}
    >
      <EditorTab
        variant="gooey"
        // The open tab melts into what is below it, so it has the color of the editor.
        className="h-full rounded-none border-0 [--card:var(--bg)]"
        files={files}
        value={group.active ?? undefined}
        onValueChange={(key) => open(group.tabs.find((t) => tabKey(t) === key)!)}
        onClose={(key) => void close(group.id, key)}
        onOrderChange={(keys) => order(group.id, keys)}
        actions={
          <div className="flex shrink-0 gap-1 px-2">
            {previewable && (
              <Tooltip variant="gooey" side="bottom" label="Toggle Markdown preview">
                <Button
                  variant={group.preview ? 'primary' : 'ghost'}
                  size="sm"
                  className="w-8 px-0"
                  aria-label="Toggle Markdown preview"
                  aria-pressed={!!group.preview}
                  onClick={togglePreview}
                >
                  <Icon name="preview" />
                </Button>
              </Tooltip>
            )}
            {tab && (
              <Tooltip variant="gooey" side="bottom" label="Split editor right (Ctrl+\)">
                <Button variant="ghost" size="sm" className="w-8 px-0" aria-label="Split editor right" onClick={split}>
                  <Icon name="split" />
                </Button>
              </Tooltip>
            )}
          </div>
        }
      >
        <div className="column [--card:var(--bg-raised)]">
          {tab?.kind === 'diff' && <DiffView key={tabKey(tab)} path={tab.path} staged={tab.staged} checkpoint={tab.checkpoint} />}
          {tab?.kind === 'workflow' && <WorkflowView path={tab.path} />}
          {tab?.kind === 'preferences' && <SettingsView />}
          {tab?.kind === 'help' && <HelpView key={tab.page} page={tab.page} />}
          {tab && tab.kind !== 'diff' && tab.kind !== 'workflow' && docKey(tab) && (
            // Hidden, not unmounted, so cursors and scroll positions survive the preview.
            <CodeView groupId={group.id} doc={docKey(tab)!} hidden={preview} />
          )}
          {tab && preview && <MarkdownPreview key={tabKey(tab)} doc={docKey(tab)!} />}
        </div>
      </EditorTab>
    </section>
  )
}
