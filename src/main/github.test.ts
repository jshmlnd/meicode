import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { provider } from '../shared/ai'
import { gitHubRepo, runState } from '../shared/github'
import { originId } from './git'
import { GitHub } from './github'

const API = 'https://api.test'
const WEB = 'https://web.test'
const TOKEN = 'gho_secret123'
const R = { owner: 'o', name: 'r' }
const json = (value: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers })
type Page = () => Response | Promise<Response>

function setup(pages: Record<string, Page | Page[]> = {}, ms?: number) {
  const asked: { method: string; url: string; headers: Headers; body: string; redirect?: string; credentials?: string; cache?: string }[] = []
  let token: string | null = TOKEN
  const forget = vi.fn(() => void (token = null))
  const fetch = async (url: string, init: RequestInit = {}) => {
    asked.push({ method: init.method ?? 'GET', url, headers: new Headers(init.headers), body: String(init.body ?? ''), redirect: init.redirect, credentials: init.credentials, cache: init.cache })
    const page = pages[new URL(url).pathname]
    const next = Array.isArray(page) ? (page.length > 1 ? page.shift()! : page[0]!) : page
    const abort = new Promise<never>((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
    return Promise.race([Promise.resolve(next ? next() : json({ message: 'Not Found' }, 404)), abort])
  }
  return { gh: new GitHub({ fetch: fetch as never, token: () => token, forget, api: API, web: WEB, ms }), asked, forget, setToken: (t: string) => (token = t) }
}

const DEVICE = { device_code: 'dev', user_code: 'ABCD-1234', verification_uri: `${WEB}/login/device`, expires_in: 900, interval: 5 }
const device = { device: 'dev', code: 'ABCD-1234', url: `${WEB}/login/device`, interval: 5, expires: 900 }
const POLL = '/login/oauth/access_token'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

test('which repository an origin is', () => {
  const of = (url: string) => gitHubRepo(originId(url))
  for (const url of ['https://github.com/O/R.git', 'https://github.com/o/r', 'git@github.com:o/r.git', 'ssh://git@github.com/o/r', 'https://me:pw@github.com/o/r/']) {
    expect(of(url), url).toEqual({ owner: 'o', name: 'r' })
  }
  expect(of('https://github.com/a-b/c.d_e')).toEqual({ owner: 'a-b', name: 'c.d_e' })
  for (const url of [
    'https://gitlab.com/o/r', 'https://github.com.evil/o/r', 'https://evil/github.com/o/r', 'https://github.com/o', 'https://github.com/o/r/x',
    'https://github.com/../r', 'https://github.com/o/..', 'https://github.com/o/r?x', 'https://github.com/o/r#x', 'https://github.com/o/a b', 'https://github.com/o/%2e', ''
  ]) expect(of(url), url).toBeNull()
  expect(gitHubRepo(null)).toBeNull()
})

test('starting a sign-in', async () => {
  const { gh, asked } = setup({ '/login/device/code': () => json(DEVICE) })
  expect(await gh.startDevice('Iv1.abc')).toEqual(device)
  expect(asked).toHaveLength(1)
  expect(asked[0]).toMatchObject({ method: 'POST', url: `${WEB}/login/device/code`, body: 'client_id=Iv1.abc&scope=repo', redirect: 'error', credentials: 'omit' })
  expect(asked[0]!.headers.get('accept')).toBe('application/json')
  expect(asked[0]!.headers.get('authorization')).toBeNull()
})

test('a sign-in that cannot start says why', async () => {
  const start = (page: Page, id = 'x') => expect(setup({ '/login/device/code': page }).gh.startDevice(id)).rejects
  await start(() => json({}), '').toThrow('Put the Client ID of your GitHub OAuth App in settings.json ("github.clientId").')
  await start(() => json({ error: 'device_flow_disabled' })).toThrow("Turn on Device Flow in your OAuth App's settings.")
  await start(() => json({ error: 'incorrect_client_credentials' })).toThrow('GitHub does not know this Client ID.')
  await start(() => json({ error: 'Not Found' }, 404)).toThrow('GitHub does not know this Client ID.')
  await start(() => new Response('<html>')).toThrow('GitHub gave an answer that cannot be used.')
  for (const bad of [{ user_code: '<b>' }, { user_code: 5 }, { verification_uri: 'https://evil.test/login/device' }, { verification_uri: `${WEB}.evil/x` }, { device_code: null }]) {
    await start(() => json({ ...DEVICE, ...bad })).toThrow('GitHub gave an answer that cannot be used.')
  }
  await start(() => Promise.reject(new Error('net::ERR_INTERNET_DISCONNECTED'))).toThrow('Could not reach GitHub. net::ERR_INTERNET_DISCONNECTED')
})

async function poll(pages: Page[], signal = new AbortController().signal) {
  const s = setup({ [POLL]: pages })
  let outcome: string | Error | undefined
  s.gh.waitForToken('Iv1.abc', device, signal).then((t) => (outcome = t), (e: Error) => (outcome = e))
  return { ...s, after: async (seconds: number) => (await vi.advanceTimersByTimeAsync(seconds * 1000), outcome), polls: () => s.asked.length }
}
const pending: Page = () => json({ error: 'authorization_pending' })

test('waiting for the owner', async () => {
  const p = await poll([pending, () => json({ error: 'slow_down' }), pending, () => json({ access_token: TOKEN, token_type: 'bearer', scope: 'repo' })])
  expect(await p.after(4)).toBeUndefined()
  expect(p.polls()).toBe(0)
  await p.after(1)
  await p.after(5)
  expect(p.polls()).toBe(2)
  await p.after(9)
  expect(p.polls()).toBe(2)
  await p.after(1)
  expect(p.polls()).toBe(3)
  expect(await p.after(10)).toBe(TOKEN)
  expect(p.asked[0]).toMatchObject({ method: 'POST', url: WEB + POLL, redirect: 'error' })
  expect(Object.fromEntries(new URLSearchParams(p.asked[0]!.body))).toEqual({ client_id: 'Iv1.abc', device_code: 'dev', grant_type: 'urn:ietf:params:oauth:grant-type:device_code' })
})

test('a sign-in that ends without a token says why', async () => {
  const end = async (page: Page) => (await (await poll([page])).after(5)) as Error
  expect((await end(() => json({ error: 'expired_token' }))).message).toBe('The code expired. Sign in again.')
  expect((await end(() => json({ error: 'token_expired' }))).message).toBe('The code expired. Sign in again.')
  expect((await end(() => json({ error: 'incorrect_device_code' }))).message).toBe('The code expired. Sign in again.')
  expect((await end(() => json({ error: 'access_denied' }))).message).toBe('Sign-in was cancelled on GitHub.')
  expect((await end(() => json({ error: 'something_new', error_description: 'Nope.' }))).message).toBe('GitHub refused the sign-in: Nope.')
  for (const token of ['a b', 'a\nb', '', 5, 'x'.repeat(600)]) expect((await end(() => json({ access_token: token }))).message).toBe('GitHub gave an answer that cannot be used.')
})

test('no connection for a moment does not end it; the end of the code does', async () => {
  const p = await poll([() => Promise.reject(new Error('net::ERR')), () => new Response('', { status: 502 }), pending])
  expect(await p.after(30)).toBeUndefined()
  expect(((await p.after(900)) as Error).message).toBe('The code expired. Sign in again.')
})

test('cancelling ends it at once', async () => {
  const c = new AbortController()
  const p = await poll([pending], c.signal)
  await p.after(7)
  c.abort()
  expect(((await p.after(0)) as Error).message).toBe('Sign-in was cancelled.')
  const before = p.polls()
  await p.after(60)
  expect(p.polls()).toBe(before)
})

const PULL = { number: 3, title: 'Fix it', user: { login: 'me' }, head: { ref: 'feat' }, base: { ref: 'main' }, draft: true, html_url: `${WEB}/o/r/pull/3` }

test('lists, and what is asked', async () => {
  const { gh, asked } = setup({
    '/user': () => json({ login: 'me' }),
    '/repos/o/r/pulls': () => json([PULL, { ...PULL, html_url: 'https://evil.test/x' }, { ...PULL, title: 5 }, null, { ...PULL, title: 'x'.repeat(900), user: null }]),
    '/repos/o/r/issues': () => json([{ number: 1, title: 'Bug', user: { login: 'a' }, html_url: `${WEB}/o/r/issues/1` }, { ...PULL, pull_request: {} }]),
    '/repos/o/r/actions/runs': () => json({ workflow_runs: [{ name: 'CI', display_title: 'Fix', head_branch: 'feat', status: 'completed', conclusion: 'success', html_url: `${WEB}/o/r/actions/runs/1`, created_at: '2026-11-25T10:00:00Z' }, { name: 5 }] }),
    '/user/repos': () => json([{ full_name: 'o/r', description: null, private: true }, { full_name: '../x' }, { full_name: 'a/b/c' }]),
    '/repos/o/r': () => json({ default_branch: 'main' })
  })
  expect(await gh.user()).toBe('me')
  const pulls = await gh.pulls(R, 'feat/x&y')
  expect(pulls).toEqual([
    { number: 3, title: 'Fix it', author: 'me', head: 'feat', base: 'main', draft: true, url: `${WEB}/o/r/pull/3` },
    { number: 3, title: 'x'.repeat(300), author: '', head: 'feat', base: 'main', draft: true, url: `${WEB}/o/r/pull/3` }
  ])
  expect(await gh.issues(R)).toEqual([{ number: 1, title: 'Bug', author: 'a', url: `${WEB}/o/r/issues/1` }])
  expect(await gh.runs(R)).toEqual([{ name: 'CI', title: 'Fix', branch: 'feat', state: 'ok', url: `${WEB}/o/r/actions/runs/1`, time: '2026-11-25T10:00:00Z' }])
  expect(await gh.repos()).toEqual([{ fullName: 'o/r', description: '', private: true }])
  expect(await gh.defaultBranch(R)).toBe('main')
  expect(asked.map((a) => a.url.slice(API.length))).toEqual([
    '/user', '/repos/o/r/pulls?state=open&per_page=50&head=o%3Afeat%2Fx%26y', '/repos/o/r/issues?state=open&per_page=50', '/repos/o/r/actions/runs?per_page=20',
    '/user/repos?sort=pushed&per_page=100', '/repos/o/r'
  ])
  for (const a of asked) {
    expect(a.url.startsWith(`${API}/`)).toBe(true)
    expect(a.headers.get('authorization')).toBe(`Bearer ${TOKEN}`)
    expect(a.headers.get('x-github-api-version')).toBe('2026-03-10')
    expect([a.redirect, a.credentials, a.cache]).toEqual(['error', 'omit', 'no-store'])
  }
})

test('a repository with issues turned off has none', async () => {
  expect(await setup({ '/repos/o/r/issues': () => json({ message: 'Issues are disabled' }, 410) }).gh.issues(R)).toEqual([])
})

test('creating a pull request', async () => {
  const { gh, asked } = setup({ '/repos/o/r/pulls': () => json(PULL, 201) })
  const p = { title: 'T', body: 'B "x"', head: 'feat', base: 'main', draft: false }
  expect(await gh.createPull(R, p)).toMatchObject({ number: 3, url: `${WEB}/o/r/pull/3` })
  expect(asked[0]).toMatchObject({ method: 'POST', url: `${API}/repos/o/r/pulls` })
  expect(JSON.parse(asked[0]!.body)).toEqual({ ...p, head: 'o:feat' })
})

test('a name that would change the address is not asked for', async () => {
  for (const r of [{ owner: '..', name: 'r' }, { owner: 'o', name: '..' }, { owner: 'o/x', name: 'r' }, { owner: 'o', name: 'r?x=' }, { owner: '', name: 'r' }]) {
    const { gh, asked } = setup()
    await expect(gh.pulls(r)).rejects.toThrow()
    expect(asked).toEqual([])
  }
})

test('what goes wrong is said, without the token', async () => {
  const fails = async (page: Page) => {
    const { gh, forget } = setup({ '/repos/o/r/pulls': page })
    const e = await gh.pulls(R).catch((x: Error) => x)
    expect((e as Error).message).not.toContain(TOKEN)
    return [(e as Error).message, forget.mock.calls.length]
  }
  expect(await fails(() => json({ message: 'Bad credentials' }, 401))).toEqual(['GitHub signed you out. Sign in again.', 1])
  expect(await fails(() => json({}, 403, { 'x-github-sso': 'required; url=https://x' }))).toEqual(['Your organization wants you to authorize meicode on GitHub first.', 0])
  const reset = Math.floor(new Date(2026, 10, 25, 14, 5).getTime() / 1000)
  expect(await fails(() => json({}, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }))).toEqual(["GitHub's limit is reached. Try again at 14:05.", 0])
  vi.setSystemTime(new Date(2026, 10, 25, 14, 0))
  expect(await fails(() => json({}, 429, { 'retry-after': '120' }))).toEqual(["GitHub's limit is reached. Try again at 14:02.", 0])
  expect((await fails(() => json({ message: 'Resource protected by organization SAML' }, 403)))[0]).toBe('GitHub refused: Resource protected by organization SAML')
  expect((await fails(() => json({}, 404)))[0]).toBe('GitHub does not show this repository to you.')
  expect((await fails(() => json({ message: 'Validation Failed', errors: [{ message: 'No commits between main and feat' }] }, 422)))[0]).toBe('No commits between main and feat')
  expect((await fails(() => json({ message: 'Validation Failed', errors: [{ field: 'base', code: 'invalid' }] }, 422)))[0]).toBe('Validation Failed: base is invalid')
  expect((await fails(() => json({ message: 'x'.repeat(900) }, 422)))[0]).toHaveLength(300)
  expect((await fails(() => new Response('x', { status: 503 })))[0]).toBe('GitHub answered with error 503.')
  expect((await fails(() => new Response('<html>')))[0]).toBe('GitHub gave an answer that cannot be used.')
  expect((await fails(() => json({})))[0]).toBe('GitHub gave an answer that cannot be used.')
  expect((await fails(() => Promise.reject(new Error("Attempted to redirect, but redirect policy was 'error'"))))[0]).toBe('This repository was renamed or moved on GitHub. Update the address of origin.')
  expect((await fails(() => Promise.reject(new Error('net::ERR_NAME_NOT_RESOLVED'))))[0]).toBe('Could not reach GitHub. net::ERR_NAME_NOT_RESOLVED')
})

test('a refusal of an old token does not end a newer sign-in', async () => {
  const s = setup({ '/user': () => (s.setToken('gho_new'), json({}, 401)) })
  await expect(s.gh.user()).rejects.toThrow('Sign in again')
  expect(s.forget).not.toHaveBeenCalled()
})

test('without a token nothing is asked', async () => {
  const { gh, asked, forget } = setup({})
  forget()
  await expect(gh.user()).rejects.toThrow('Sign in to GitHub first.')
  expect(asked).toEqual([])
})

test('a body that stops, or has no end', async () => {
  vi.useRealTimers()
  const hangs = () => new Response(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array(5)) }))
  await expect(setup({ '/user': hangs }, 50).gh.user()).rejects.toThrow('GitHub did not answer in time.')
  let sent = 0
  const endless = () => new Response(new ReadableStream({ pull: (c) => void (c.enqueue(new Uint8Array(1_000_000)), sent++) }))
  await expect(setup({ '/user': endless }).gh.user()).rejects.toThrow('The answer of GitHub is too large.')
  expect(sent).toBeLessThan(30)
})

test('how a run stands', () => {
  const state = (status: unknown, conclusion: unknown) => runState(status, conclusion)
  for (const s of ['queued', 'in_progress', 'requested', 'waiting', 'pending']) expect(state(s, null)).toBe('running')
  expect(state('completed', 'success')).toBe('ok')
  for (const c of ['failure', 'timed_out', 'startup_failure']) expect(state('completed', c)).toBe('failed')
  for (const c of ['cancelled', 'skipped', 'neutral', 'stale', 'action_required', null, 5]) expect(state('completed', c)).toBe('other')
  expect(state(5, null)).toBe('other')
})

test('the AI requests cannot use the GitHub token', () => {
  expect(() => provider('github')).toThrow('Unknown provider.')
})
