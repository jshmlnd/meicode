import type { MouseEvent } from 'react'
import { Markdown } from '@/components/markdown'
import { Scrollbar } from '@/components/scrollbar'
import { version } from '../../../package.json'
import type { HelpPage } from '../editor/tabs'
import about from './about.md?raw'
import documentation from './documentation.md?raw'
import license from './license.md?raw'
import privacy from './privacy.md?raw'
import notes from './release-notes.md?raw'

export const HELP: Record<HelpPage, { title: string; text: string }> = {
  documentation: { title: 'Documentation', text: documentation },
  'release-notes': { title: 'Release Notes', text: notes },
  license: { title: 'License', text: license },
  privacy: { title: 'Privacy Policy', text: privacy },
  about: { title: 'About', text: about }
}

export function HelpView({ page }: { page: HelpPage }) {
  const onClick = (e: MouseEvent) => {
    const link = (e.target as Element).closest('a')
    if (!link) return
    e.preventDefault()
    window.open(link.href)
  }
  return (
    <Scrollbar variant="gooey" autoHide label={HELP[page].title} className="fill">
      <div className="markdown-preview" onClick={onClick}>
        <Markdown text={HELP[page].text.replaceAll('{version}', version)} topLevel={1} />
      </div>
    </Scrollbar>
  )
}
