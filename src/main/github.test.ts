import { createHash } from 'node:crypto'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { provider } from '../shared/ai'
import { gitHubRepo, runState } from '../shared/github'
import { originId } from './git'
import { browserSignIn, GitHub } from './github'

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

/** Supabase and the browser: `answer` is what the page sends back, `token` what the code is worth. */
function signing(answer: Record<string, string> | null, token: Page = () => json({ access_token: 'session', provider_token: TOKEN }), ms?: number) {
  vi.useRealTimers()
  const cancel = new AbortController()
  const asked: { url: string; init: RequestInit }[] = []
  let opened: URL | undefined
  const o = {
    url: 'https://supabase.test', key: 'public', ms,
    fetch: (async (url: string, init: RequestInit) => (asked.push({ url, init }), token())) as never,
    open: async (url: string) => {
      opened = new URL(url)
      if (answer) await fetch(`${opened.searchParams.get('redirect_to')}?${new URLSearchParams(answer)}`)
    }
  }
  const result = browserSignIn(o, cancel.signal)
  result.catch(() => {})
  return { result, cancel, asked, opened: () => opened!, back: () => opened!.searchParams.get('redirect_to')! }
}

test('signing in through the browser', async () => {
  const { result, asked, opened, back } = signing({ code: 'c1' })
  expect(await result).toBe(TOKEN)
  expect(opened().href).toMatch(/^https:\/\/supabase\.test\/auth\/v1\/authorize\?/)
  expect(Object.fromEntries(opened().searchParams)).toMatchObject({ provider: 'github', scopes: 'repo', code_challenge_method: 's256' })
  expect(back()).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback\/[0-9a-f]{32}$/)
  expect(asked).toHaveLength(1)
  expect(asked[0]).toMatchObject({ url: 'https://supabase.test/auth/v1/token?grant_type=pkce', init: { method: 'POST', redirect: 'error', headers: { apikey: 'public' } } })
  const { auth_code, code_verifier } = JSON.parse(String(asked[0]!.init.body)) as Record<string, string>
  expect(auth_code).toBe('c1')
  expect(createHash('sha256').update(code_verifier!).digest('base64url')).toBe(opened().searchParams.get('code_challenge'))
  await expect(fetch(back())).rejects.toThrow()
})

test('a sign-in that ends without a token says why', async () => {
  const says = (...of: Parameters<typeof signing>) => expect(signing(...of).result).rejects
  await says({ error: 'access_denied' }).toThrow('Sign-in was cancelled on GitHub.')
  await says({ error: 'server_error', error_description: 'Nope.' }).toThrow('The sign-in failed. Nope.')
  await says({}).toThrow('The sign-in failed.')
  await says({ code: 'x' }, () => json({ msg: 'invalid flow state' }, 404)).toThrow('The sign-in failed. invalid flow state')
  await says({ code: 'x' }, () => new Response('<html>', { status: 500 })).toThrow('The sign-in failed. Supabase answered with error 500.')
  await says({ code: 'x' }, () => Promise.reject(new Error('net::ERR'))).toThrow('Could not reach Supabase. net::ERR')
  for (const token of ['a b', 'a\nb', '', 5, undefined, 'x'.repeat(600)]) await says({ code: 'x' }, () => json({ provider_token: token })).toThrow('Supabase gave an answer that cannot be used.')
  await says(null, undefined, 50).toThrow('The sign-in took too long. Try again.')
})

test('nobody else can answer, and cancelling stops listening', async () => {
  const s = signing(null)
  await vi.waitFor(() => expect(s.opened()).toBeDefined())
  const { origin } = new URL(s.back())
  for (const path of ['/', '/callback', '/callback/0?code=evil', '//?code=evil']) expect((await fetch(origin + path)).status, path).toBe(404)
  s.cancel.abort()
  await expect(s.result).rejects.toThrow('Sign-in was cancelled.')
  await expect(fetch(s.back())).rejects.toThrow()
  expect(s.asked).toEqual([])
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
