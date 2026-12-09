import { CodeView } from './CodeView'
import { MarkdownPreview } from '../notes/MarkdownPreview'
import { DiffView } from '../scm/DiffView'
import { WorkflowView } from '../workflow/WorkflowView'
import { focusGroup } from './actions'
import { TabBar } from './TabBar'
import { canPreview, docKey, type Group, tabKey } from './tabs'

export function EditorGroup({ group }: { group: Group }) {
  const tab = group.tabs.find((t) => tabKey(t) === group.active)
  const preview = canPreview(tab) && !!group.preview
  return (
    <section
      className="column"
      aria-label="Editor group"
      onFocusCapture={() => focusGroup(group.id)}
      onPointerDownCapture={() => focusGroup(group.id)}
    >
      <TabBar group={group} />
      {!tab && (
        <p className="editor-empty">
          <strong>Nothing open</strong>
          <span>Ctrl+P opens a file, Ctrl+Shift+P runs a command.</span>
        </p>
      )}
      {tab?.kind === 'diff' && <DiffView key={tabKey(tab)} path={tab.path} staged={tab.staged} checkpoint={tab.checkpoint} range={tab.range} version={tab.version} />}
      {tab?.kind === 'workflow' && <WorkflowView path={tab.path} />}
      {tab && tab.kind !== 'diff' && tab.kind !== 'workflow' && (
        // Hidden, not unmounted, so cursors and scroll positions survive the preview.
        <CodeView groupId={group.id} doc={docKey(tab)!} hidden={preview} />
      )}
      {tab && preview && <MarkdownPreview key={tabKey(tab)} doc={docKey(tab)!} />}
    </section>
  )
}
