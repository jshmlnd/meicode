import { CodeView } from './CodeView'
import { DiffView } from '../scm/DiffView'
import { focusGroup } from './actions'
import { TabBar } from './TabBar'
import { docKey, type Group, tabKey } from './tabs'

export function EditorGroup({ group }: { group: Group }) {
  const tab = group.tabs.find((t) => tabKey(t) === group.active)
  return (
    <section
      className="column"
      aria-label="Editor group"
      onFocusCapture={() => focusGroup(group.id)}
      onPointerDownCapture={() => focusGroup(group.id)}
    >
      <TabBar group={group} />
      {tab?.kind === 'diff' && <DiffView key={tabKey(tab)} path={tab.path} staged={tab.staged} />}
      {tab && tab.kind !== 'diff' && (
        <CodeView groupId={group.id} doc={docKey(tab)!} />
      )}
    </section>
  )
}
