import { createHash } from 'node:crypto'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export const TOKEN = 'gho_testtoken1234567890'

interface FakePull { number: number; title: string; head: string; base: string; draft?: boolean; author?: string; url?: string }

export interface FakeState {
  pulls: FakePull[]
  issues: { number: number; title: string; url?: string }[]
  runs: { name: string; title: string; branch: string; status: string; conclusion: string | null }[]
  repos: { full_name: string; private: boolean; description: string | null }[]
  /** Branches GitHub knows. */
  branches: string[]
  /** What the owner does on the sign-in page. */
  signIn: 'pending' | 'approve' | 'access_denied' | 'server_error'
}

/** Speaks like github.com and its API for one repository, o/r, and like Supabase for the sign-in. `answers` replaces what a path gives. */
export async function fakeGitHub(given: Partial<FakeState> = {}) {
  const state: FakeState = { pulls: [], issues: [], runs: [], repos: [], branches: ['main'], signIn: 'pending', ...given }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const requests: { method: string; path: string; auth: string | undefined; body: any }[] = []
  const answers: Record<string, (res: ServerResponse) => void> = {}
  let challenge: string | null = null
  const server = createServer((req, res) => {
    let text = ''
    req.on('data', (d: Buffer) => (text += d.toString()))
    req.on('end', () => {
      const { pathname, searchParams } = new URL(req.url!, 'http://x')
      const form = req.headers['content-type']?.includes('urlencoded')
      const body = form ? Object.fromEntries(new URLSearchParams(text)) : text ? JSON.parse(text) : null
      requests.push({ method: req.method!, path: req.url!, auth: req.headers.authorization, body })
      const own = answers[pathname]
      if (own) return own(res)
      const base = `http://${req.headers.host}`
      const json = (value: unknown, status = 200) => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
      const pull = (p: FakePull) => ({
        number: p.number, title: p.title, draft: !!p.draft, user: { login: p.author ?? 'me' },
        head: { ref: p.head }, base: { ref: p.base }, html_url: p.url ?? `${base}/o/r/pull/${p.number}`
      })
      if (pathname === '/auth/v1/authorize') {
        challenge = searchParams.get('code_challenge')
        if (state.signIn === 'pending') return void res.end('Allow?')
        const says: Record<string, string> = state.signIn === 'approve' ? { code: 'c1' } : { error: state.signIn, error_description: 'It broke.' }
        return void res.writeHead(302, { location: `${searchParams.get('redirect_to')}?${new URLSearchParams(says)}` }).end()
      }
      if (pathname === '/auth/v1/token') {
        const right = body.auth_code === 'c1' && createHash('sha256').update(body.code_verifier).digest('base64url') === challenge
        return right ? json({ access_token: 'session', provider_token: TOKEN }) : json({ msg: 'invalid flow state' }, 404)
      }
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return json({ message: 'Bad credentials' }, 401)
      if (pathname === '/user') return json({ login: 'octo' })
      if (pathname === '/user/repos') return json(state.repos)
      if (pathname === '/repos/o/r') return json({ default_branch: 'main' })
      if (pathname === '/repos/o/r/issues') {
        const issues = state.issues.map((i) => ({ number: i.number, title: i.title, user: { login: 'me' }, html_url: i.url ?? `${base}/o/r/issues/${i.number}` }))
        return json([...issues, ...state.pulls.map((p) => ({ ...pull(p), pull_request: {} }))])
      }
      if (pathname === '/repos/o/r/actions/runs') {
        return json({ workflow_runs: state.runs.map((r, i) => ({ name: r.name, display_title: r.title, head_branch: r.branch, status: r.status, conclusion: r.conclusion, html_url: `${base}/o/r/actions/runs/${i}`, created_at: '2026-11-25T10:00:00Z' })) })
      }
      if (pathname === '/repos/o/r/pulls' && req.method === 'GET') {
        const head = searchParams.get('head')
        return json(state.pulls.filter((p) => !head || head === `o:${p.head}`).map(pull))
      }
      if (pathname === '/repos/o/r/pulls') {
        if (!state.branches.includes(body.base)) return json({ message: 'Validation Failed', errors: [{ field: 'base', code: 'invalid' }] }, 422)
        const made = { number: 100 + state.pulls.length, title: body.title, head: body.head.replace('o:', ''), base: body.base, draft: body.draft }
        state.pulls.push(made)
        return json(pull(made), 201)
      }
      return json({ message: 'Not Found' }, 404)
    })
  })
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    url,
    env: { MEICODE_GITHUB: url },
    state,
    requests,
    answers,
    paths: () => requests.map((r) => `${r.method} ${r.path}`),
    close: () => {
      server.closeAllConnections()
      server.close()
    }
  }
}
