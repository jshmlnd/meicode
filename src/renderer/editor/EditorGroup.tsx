import { CodeView } from './CodeView'
import { focusGroup } from './actions'
import { TabBar } from './TabBar'
import { type Group, SETTINGS_DOC, tabKey } from './tabs'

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
      {tab && tab.kind !== 'diff' && (
        <CodeView groupId={group.id} doc={tab.kind === 'settings' ? SETTINGS_DOC : tab.path} />
      )}
    </section>
  )
}
