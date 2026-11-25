export interface RepoName { owner: string; name: string }
export interface Pull { number: number; title: string; author: string; head: string; base: string; draft: boolean; url: string }
export interface Issue { number: number; title: string; author: string; url: string }
export interface Run { name: string; title: string; branch: string; state: 'running' | 'ok' | 'failed' | 'other'; url: string; time: string }
export interface NewPull { title: string; body: string; base: string; draft: boolean }
/** What a new pull request of the current branch could say. */
export interface PullDraft { title: string; body: string; base: string; bases: string[] }
export interface RepoRef { fullName: string; description: string; private: boolean }

const isName = (text: string) => /^[\w.-]{1,100}$/.test(text) && text !== '.' && text !== '..'

export const isRepo = ({ owner, name }: RepoName): boolean => isName(owner) && isName(name)

/** The repository on github.com that a remote is; `originId` as git.ts writes it. */
export function gitHubRepo(originId: string | null): RepoName | null {
  const [host, owner, name, ...rest] = (originId ?? '').split('/')
  const repo = { owner: owner ?? '', name: name ?? '' }
  return host === 'github.com' && rest.length === 0 && isRepo(repo) ? repo : null
}

export function runState(status: unknown, conclusion: unknown): Run['state'] {
  if (status !== 'completed') return typeof status === 'string' ? 'running' : 'other'
  if (conclusion === 'success') return 'ok'
  return conclusion === 'failure' || conclusion === 'timed_out' || conclusion === 'startup_failure' ? 'failed' : 'other'
}
