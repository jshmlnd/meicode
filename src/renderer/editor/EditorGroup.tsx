import logo from '../../../resources/meicode-logo-kit/svg/meicode-stacked-color-on-dark.svg'
import { Button } from '@/components/button'
import { EditorTab, type EditorTabFile } from '@/components/editor-tab'
import { Tooltip } from '@/components/tooltip'
import { useExtensions } from '../extensions/state'
import { fileIcon, iconUrl } from '../explorer/icons'
import { HELP, HelpView } from '../help/HelpView'
import { Board } from '../notes/Board'
import { MarkdownPreview } from '../notes/MarkdownPreview'
import { when } from '../history/history'
import { DiffView } from '../scm/DiffView'
import { HistoryView } from '../scm/HistoryView'
import { SettingsView } from '../settings/SettingsView'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'
import { WorkflowView } from '../workflow/WorkflowView'
import { baseName, close, docName, focusGroup, open, order, split, togglePreview } from './actions'
import { CodeView } from './CodeView'
import { Crumbs } from './Crumbs'
import { JsonPreview, TablePreview } from './DataPreview'
import { MediaView } from './MediaView'
import { docKey, type Group, isMedia, noteDoc, previewOf, type Tab, tabKey, untitledDoc } from './tabs'

function label(t: Tab): string {
  if (t.kind === 'settings') return 'settings.json'
  if (t.kind === 'preferences') return 'Settings'
  if (t.kind === 'help') return HELP[t.page].title
  if (t.kind === 'board') return 'TODO Board'
  if (t.kind === 'history') return 'Commit History'
  if (t.kind === 'untitled') return docName(untitledDoc(t.id))
  if (t.kind === 'workflow') return 'Workflow'
  if (t.kind === 'note') return docName(noteDoc(t.id))
  return t.kind === 'file' ? baseName(t.path) : `${baseName(t.path)} (${t.version ? when(t.version.time) : t.range ? 'Review' : t.checkpoint ? 'AI changes' : t.staged ? 'Index' : 'Working Tree'})`
}

function icon(t: Tab) {
  if (t.kind === 'workflow') return <Icon name="workflow" />
  if (t.kind === 'preferences') return <Icon name="settings" />
  if (t.kind === 'board') return <Icon name="todo" />
  if (t.kind === 'history') return <Icon name="branch" />
  // The same as in the file tree.
  const name = 'path' in t ? baseName(t.path) : t.kind === 'note' || t.kind === 'help' ? 'note.md' : t.kind === 'untitled' ? 'untitled.txt' : 'settings.json'
  return <img src={iconUrl(fileIcon(name))} alt="" draggable={false} className="size-4" />
}

export function EditorGroup({ group }: { group: Group }) {
  const dirty = useStore((s) => s.dirty)
  useStore((s) => s.notes) // a renamed note renames its tab
  useExtensions((s) => s.icons)
  const tab = group.tabs.find((t) => tabKey(t) === group.active)
  const previewable = previewOf(tab)
  const preview = group.preview ? previewable : null
  const media = !!tab && isMedia(tab)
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
        variant="notch"
        // The open tab melts into what is below it, so it has the color of the editor.
        className="h-full rounded-none border-0 [--card:var(--bg)]"
        files={files}
        value={group.active ?? undefined}
        onValueChange={(key) => open(group.tabs.find((t) => tabKey(t) === key)!)}
        onClose={(key) => void close(group.id, key)}
        onOrderChange={(keys) => order(group.id, keys)}
        empty={
          <div className="flex flex-col items-center gap-10">
            <img src={logo} alt="Meicode" draggable={false} className="w-40" />
            No file is open
          </div>
        }
        actions={
          <div className="flex shrink-0 gap-1 px-2">
            {previewable && (
              <Button variant={group.preview ? 'primary' : 'ghost'} size="sm" className="gap-1.5 px-2.5" aria-pressed={!!group.preview} onClick={togglePreview}>
                <Icon name="preview" />
                Preview
              </Button>
            )}
            {tab && (
              <Tooltip side="bottom" label="Split editor right (Ctrl+\)">
                <Button variant="ghost" size="sm" className="w-8 px-0" aria-label="Split editor right" onClick={split}>
                  <Icon name="split" />
                </Button>
              </Tooltip>
            )}
          </div>
        }
      >
        <div className="column [--card:var(--bg-raised)]">
          {(tab?.kind === 'file' || tab?.kind === 'diff') && <Crumbs path={tab.path} />}
          {tab?.kind === 'diff' && <DiffView key={tabKey(tab)} path={tab.path} staged={tab.staged} checkpoint={tab.checkpoint} version={tab.version} range={tab.range} />}
          {tab?.kind === 'workflow' && <WorkflowView path={tab.path} />}
          {tab?.kind === 'preferences' && <SettingsView />}
          {tab?.kind === 'help' && <HelpView key={tab.page} page={tab.page} />}
          {tab && tab.kind !== 'diff' && tab.kind !== 'workflow' && docKey(tab) && (
            // Hidden, not unmounted, so cursors and scroll positions survive the preview.
            <CodeView groupId={group.id} doc={media ? null : docKey(tab)!} hidden={media || preview !== null} />
          )}
          {tab && preview === 'markdown' && <MarkdownPreview key={tabKey(tab)} doc={docKey(tab)!} />}
          {tab?.kind === 'file' && (media || preview === 'image') && <MediaView key={tabKey(tab)} path={tab.path} />}
          {tab && preview === 'json' && <JsonPreview key={tabKey(tab)} doc={docKey(tab)!} />}
          {tab && preview === 'table' && <TablePreview key={tabKey(tab)} doc={docKey(tab)!} />}
          {tab?.kind === 'board' && <Board />}
          {tab?.kind === 'history' && <HistoryView />}
        </div>
      </EditorTab>
    </section>
  )
}
