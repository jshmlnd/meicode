import { ipcMain, net, safeStorage } from 'electron'
import { gitHubRepo, isRepo, type Issue, type Pull, type RepoName, type RepoRef, type Run, runState } from '../shared/github'
import { type Answer, download } from './download'
import { currentSettings, gitOf, handle } from './ipc'
import { store } from './notes'
import { allWindows, contextFor, send, type WindowContext } from './windows'

const MAX = 10_000_000
const MAX_TEXT = 300
const UNUSABLE = 'GitHub gave an answer that cannot be used.'
const SIGNED_OUT = 'GitHub signed you out. Sign in again.'
const EXPIRED = 'The code expired. Sign in again.'

const REFUSED: Record<string, string> = {
  device_flow_disabled: "Turn on Device Flow in your OAuth App's settings.",
  incorrect_client_credentials: 'GitHub does not know this Client ID.',
  expired_token: EXPIRED,
  token_expired: EXPIRED,
  incorrect_device_code: EXPIRED,
  access_denied: 'Sign-in was cancelled on GitHub.'
}

interface Device { device: string; code: string; url: string; interval: number; expires: number }

type Json = Record<string, unknown>
const object = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const text = (v: unknown): string => (typeof v === 'string' ? v.slice(0, MAX_TEXT) : '')
const positive = (v: unknown, otherwise: number) => (typeof v === 'number' && v > 0 ? v : otherwise)

function parse({ bytes }: Answer): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown
  } catch {
    return undefined
  }
}

function sleep(seconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const cancelled = () => {
      clearTimeout(timer)
      reject(new Error('Sign-in was cancelled.'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancelled)
      resolve()
    }, seconds * 1000)
    if (signal.aborted) cancelled()
    else signal.addEventListener('abort', cancelled, { once: true })
  })
}

/** What GitHub is asked. The token goes to its API only: redirects, which would take it along, are refused. */
export class GitHub {
  constructor(
    private o: { fetch: typeof fetch; token(): string | null; forget(): void; api: string; web: string; ms?: number }
  ) {}

  private get(url: string, init: RequestInit): Promise<Answer> {
    return download(this.o.fetch, 'GitHub', url, { ...init, redirect: 'error' }, MAX, this.o.ms ?? 30_000)
  }

  private form(path: string, fields: Record<string, string>, signal?: AbortSignal): Promise<Answer> {
    const headers = { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }
    return this.get(this.o.web + path, { method: 'POST', headers, body: String(new URLSearchParams(fields)), signal })
  }

  async startDevice(clientId: string): Promise<Device> {
    if (!clientId) throw new Error('Put the Client ID of your GitHub OAuth App in settings.json ("github.clientId").')
    const answer = await this.form('/login/device/code', { client_id: clientId, scope: 'repo' })
    if (answer.status === 404) throw new Error(REFUSED['incorrect_client_credentials'])
    const { error, device_code, user_code, verification_uri, interval, expires_in } = object(parse(answer))
    if (typeof error === 'string') throw new Error(REFUSED[error] ?? `GitHub refused the sign-in: ${text(error)}`)
    const url = typeof verification_uri === 'string' && verification_uri.startsWith(`${this.o.web}/`) ? verification_uri : null
    if (typeof device_code !== 'string' || typeof user_code !== 'string' || !/^[\w-]{4,20}$/.test(user_code) || !url) throw new Error(UNUSABLE)
    return { device: device_code, code: user_code, url, interval: positive(interval, 5), expires: positive(expires_in, 900) }
  }

  async waitForToken(clientId: string, device: Device, signal: AbortSignal): Promise<string> {
    const end = Date.now() + device.expires * 1000
    const fields = { client_id: clientId, device_code: device.device, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }
    let { interval } = device
    while (Date.now() < end) {
      await sleep(interval, signal)
      const answer = await this.form('/login/oauth/access_token', fields, signal).catch(() => null)
      signal.throwIfAborted()
      // No connection, or GitHub has trouble: maybe not for long.
      if (!answer || answer.status >= 500) continue
      const { error, error_description, access_token } = object(parse(answer))
      if (error === 'authorization_pending') continue
      if (error === 'slow_down') {
        interval += 5
        continue
      }
      if (typeof error === 'string') throw new Error(REFUSED[error] ?? `GitHub refused the sign-in: ${text(error_description) || text(error)}`)
      if (typeof access_token !== 'string' || !/^[\x21-\x7e]{1,500}$/.test(access_token)) throw new Error(UNUSABLE)
      return access_token
    }
    throw new Error(EXPIRED)
  }

  async user(): Promise<string> {
    return text(object(await this.ask('/user'))['login'])
  }

  async pulls(r: RepoName, head?: string): Promise<Pull[]> {
    const only = head === undefined ? '' : `&head=${encodeURIComponent(`${r.owner}:${head}`)}`
    return this.list(await this.ask(`${this.path(r)}/pulls?state=open&per_page=50${only}`), (p) => this.pull(p))
  }

  async issues(r: RepoName): Promise<Issue[]> {
    const answer = await this.ask(`${this.path(r)}/issues?state=open&per_page=50`, undefined, 410)
    return this.list(answer ?? [], (i) => {
      const url = this.link(i['html_url'])
      if (i['pull_request'] || typeof i['number'] !== 'number' || !text(i['title']) || !url) return null
      return { number: i['number'], title: text(i['title']), author: text(object(i['user'])['login']), url }
    })
  }

  async runs(r: RepoName): Promise<Run[]> {
    const answer = object(await this.ask(`${this.path(r)}/actions/runs?per_page=20`))
    return this.list(answer['workflow_runs'], (w) => {
      const url = this.link(w['html_url'])
      if (!text(w['name']) || !url) return null
      const state = runState(w['status'], w['conclusion'])
      return { name: text(w['name']), title: text(w['display_title']), branch: text(w['head_branch']), state, url, time: text(w['created_at']) }
    })
  }

  async repos(): Promise<RepoRef[]> {
    return this.list(await this.ask('/user/repos?sort=pushed&per_page=100'), (r) => {
      const [owner, name, ...rest] = text(r['full_name']).split('/')
      if (rest.length || !isRepo({ owner: owner ?? '', name: name ?? '' })) return null
      return { fullName: `${owner}/${name}`, description: text(r['description']), private: r['private'] === true }
    })
  }

  async defaultBranch(r: RepoName): Promise<string> {
    return text(object(await this.ask(this.path(r)))['default_branch'])
  }

  async createPull(r: RepoName, p: { title: string; body: string; head: string; base: string; draft: boolean }): Promise<Pull> {
    const pull = this.pull(object(await this.ask(`${this.path(r)}/pulls`, { ...p, head: `${r.owner}:${p.head}` })))
    if (!pull) throw new Error(UNUSABLE)
    return pull
  }

  private pull(p: Json): Pull | null {
    const url = this.link(p['html_url'])
    if (typeof p['number'] !== 'number' || !text(p['title']) || !url) return null
    const branch = (end: string) => text(object(p[end])['ref'])
    return {
      number: p['number'], title: text(p['title']), author: text(object(p['user'])['login']),
      head: branch('head'), base: branch('base'), draft: p['draft'] === true, url
    }
  }

  private link(v: unknown): string | null {
    return typeof v === 'string' && v.startsWith(`${this.o.web}/`) ? v : null
  }

  private list<T>(v: unknown, read: (entry: Json) => T | null): T[] {
    if (!Array.isArray(v)) throw new Error(UNUSABLE)
    return v.map((entry) => read(object(entry))).filter((entry) => entry !== null)
  }

  private path(r: RepoName): string {
    if (!isRepo(r)) throw new Error('This is not a repository on GitHub.')
    return `/repos/${r.owner}/${r.name}`
  }

  /** `none`: a status that means there is nothing. */
  private async ask(path: string, body?: object, none?: number): Promise<unknown> {
    const token = this.o.token()
    if (!token) throw new Error('Sign in to GitHub first.')
    const headers = {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2026-03-10',
      ...(body ? { 'content-type': 'application/json' } : {})
    }
    const init = body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers }
    const answer = await this.get(this.o.api + path, init).catch((e: Error) => {
      throw /redirect/i.test(e.message) ? new Error('This repository was renamed or moved on GitHub. Update the address of origin.') : e
    })
    if (answer.status === none) return null
    if (answer.status >= 400) {
      // Another sign-in may have happened meanwhile.
      if (answer.status === 401 && this.o.token() === token) this.o.forget()
      throw new Error(refusal(answer))
    }
    const value = parse(answer)
    if (value === undefined) throw new Error(UNUSABLE)
    return value
  }
}

function refusal(answer: Answer): string {
  const { status, headers } = answer
  if (status === 401) return SIGNED_OUT
  if (status === 404) return 'GitHub does not show this repository to you.'
  const said = object(parse(answer))
  if (status === 403 || status === 429) {
    if (headers.has('x-github-sso')) return 'Your organization wants you to authorize meicode on GitHub first.'
    const after = Number(headers.get('retry-after'))
    const reset = headers.get('x-ratelimit-remaining') === '0' ? Number(headers.get('x-ratelimit-reset')) * 1000 : 0
    const at = after ? Date.now() + after * 1000 : reset
    if (at) return `GitHub's limit is reached. Try again at ${new Date(at).toTimeString().slice(0, 5)}.`
    if (text(said['message'])) return `GitHub refused: ${text(said['message'])}`
  }
  if (status === 422) {
    const errors = Array.isArray(said['errors']) ? said['errors'].map(object) : []
    const told = errors.map((e) => text(e['message'])).filter(Boolean).join(' ')
    const fields = errors.flatMap((e) => (text(e['field']) ? [`${text(e['field'])} is ${text(e['code'])}`] : [])).join(', ')
    const message = told || [text(said['message']), fields].filter(Boolean).join(': ')
    if (message) return message.slice(0, MAX_TEXT)
  }
  return `GitHub answered with error ${status}.`
}

const KEY = 'github'

function token(): string | null {
  const secret = store().key(KEY)
  try {
    return secret && safeStorage.decryptString(Buffer.from(secret))
  } catch {
    // For example a profile copied from another computer.
    return null
  }
}

/** Only tests have their own. */
const own = process.env['MEICODE_E2E'] ? process.env['MEICODE_GITHUB'] : undefined

const changed = (why: string | null) => allWindows().forEach((w) => send(w, 'github:change', why))
function forget(why: string | null): void {
  store().setKey(KEY, null)
  changed(why)
}

export const github = new GitHub({
  fetch: (url, init) => net.fetch(url as string, init),
  token,
  forget: () => forget(SIGNED_OUT),
  api: own ?? 'https://api.github.com',
  web: own ?? 'https://github.com'
})

/** The window's repository on GitHub. */
export async function repoOn(ctx: WindowContext): Promise<RepoName | null> {
  return ctx.root ? gitHubRepo((await gitOf(ctx).identity()).originId) : null
}

export async function requireRepo(ctx: WindowContext): Promise<RepoName> {
  const repo = await repoOn(ctx)
  if (!repo) throw new Error('The remote origin is not on github.com.')
  return repo
}

export const signedIn = (): boolean => token() !== null

/** One at a time; a new one takes the place of the one before. */
let signing: { ctx: WindowContext; controller: AbortController } | undefined

async function signIn(ctx: WindowContext): Promise<{ code: string; url: string }> {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('The sign-in cannot be encrypted on this computer.')
  const clientId = currentSettings()['github.clientId'] ?? ''
  signing?.controller.abort()
  if (signing && signing.ctx !== ctx) send(signing.ctx, 'github:change', 'Sign-in was started in another window.')
  const mine = new AbortController()
  signing = { ctx, controller: mine }
  const abort = () => mine.abort()
  const device = await github.startDevice(clientId)
  if (mine.signal.aborted) throw new Error('Sign-in was cancelled.')
  ctx.disposers.push(abort)
  github
    .waitForToken(clientId, device, mine.signal)
    .then((secret) => {
      store().setKey(KEY, safeStorage.encryptString(secret))
      changed(null)
    })
    .catch((e: Error) => {
      if (!mine.signal.aborted) send(ctx, 'github:change', e.message)
    })
    .finally(() => {
      ctx.disposers = ctx.disposers.filter((d) => d !== abort)
      if (signing?.controller === mine) signing = undefined
    })
  return { code: device.code, url: device.url }
}

export function registerGitHubIpc(): void {
  handle('github:state', async (ctx) => ({
    signedIn: signedIn(),
    repo: await repoOn(ctx),
    configured: !!currentSettings()['github.clientId']
  }))
  handle('github:signIn', signIn)
  ipcMain.on('github:cancelSignIn', (e) => {
    if (signing?.ctx === contextFor(e.sender)) signing.controller.abort()
  })
  handle('github:signOut', () => forget(null))
  handle('github:overview', async (ctx) => {
    const repo = await requireRepo(ctx)
    const [login, pulls, issues, runs] = await Promise.all([github.user(), github.pulls(repo), github.issues(repo), github.runs(repo)])
    return { login, pulls, issues, runs }
  })
  handle('github:repos', () => github.repos())
}
