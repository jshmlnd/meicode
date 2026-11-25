import { toast } from 'zjkm-ui/toaster'
import type { RepoRef } from '../../shared/github'
import { errorText } from '../errors'
import { pick } from '../palette/Palette'
import { useGitHub } from './github'

async function run(typed: string): Promise<void> {
  if (useGitHub.getState().cloning) return void toast('Another clone is still running.')
  useGitHub.setState({ cloning: true })
  try {
    const result = await window.meicode.github.clone(typed)
    if (!result.ok && result.code !== 'cancelled') {
      toast('Clone failed', { description: `${result.output.split('\n').slice(-3).join('\n')} (details in Output)` })
    }
  } catch (e) {
    toast('Clone failed', { description: errorText(e) })
  }
  useGitHub.setState({ cloning: false })
}

export async function pickClone(): Promise<void> {
  const { github } = window.meicode
  let repos: RepoRef[] = []
  try {
    if ((await github.state()).signedIn) repos = await github.repos()
  } catch (e) {
    toast('Your repositories could not be listed', { description: errorText(e) })
  }
  pick(
    repos.length > 0 ? 'Clone a repository, or type an address' : 'Type owner/name or an address to clone',
    repos.map((r) => ({ label: r.fullName, detail: [r.private && 'private', r.description].filter(Boolean).join(' · '), run: () => void run(r.fullName) })),
    '',
    (typed) => ({ label: typed ? `Clone "${typed}"` : 'Type an address first', run: () => void (typed && run(typed)) })
  )
}

export const cancelClone = (): void => window.meicode.github.cancelClone()
