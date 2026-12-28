import { posix } from 'node:path'
import type { BlameLine, Commit, GitFileStatus, GitStatus, StatusCode } from '../shared/api'

/** Parses `git status --porcelain=v2 -z --branch`. `prefix` is the opened folder inside the repo, like `app/`. */
export function parseStatusV2(z: string, prefix = ''): GitStatus {
  const status: GitStatus = { head: null, branch: null, upstream: null, ahead: 0, behind: 0, files: [] }
  const local = (path: string) => (prefix ? posix.relative(prefix, path) : path)
  const records = z.split('\0')
  for (let i = 0; i < records.length; i++) {
    const record = records[i]!
    const fields = record.split(' ')
    // A path may contain spaces, so it is everything after the fixed number of fields.
    const path = (fieldsBefore: number) => local(fields.slice(fieldsBefore).join(' '))
    const [index, worktree] = (fields[1] ?? '') as unknown as [StatusCode, StatusCode]
    switch (fields[0]) {
      case '#':
        if (fields[1] === 'branch.oid' && fields[2] !== '(initial)') status.head = fields[2]!
        if (fields[1] === 'branch.head' && fields[2] !== '(detached)') status.branch = fields[2]!
        if (fields[1] === 'branch.upstream') status.upstream = fields[2]!
        if (fields[1] === 'branch.ab') [status.ahead, status.behind] = [Number(fields[2]), -Number(fields[3])]
        break
      case '1':
        status.files.push({ path: path(8), index, worktree })
        break
      case '2':
        status.files.push({ path: path(9), index, worktree, origPath: local(records[++i]!) })
        break
      case 'u':
        status.files.push({ path: path(10), index: 'U', worktree: 'U' } satisfies GitFileStatus)
        break
      case '?':
        status.files.push({ path: path(1), index: '?', worktree: '?' })
        break
    }
  }
  return status
}

export function parseBlamePorcelain(out: string): BlameLine[] {
  const commits = new Map<string, Omit<BlameLine, 'line'>>()
  const lines: BlameLine[] = []
  let commit: Omit<BlameLine, 'line'> | undefined
  let line = 0
  for (const row of out.split('\n')) {
    // Content rows start with a tab, so a line of code can never look like a header.
    if (row.startsWith('\t')) {
      if (commit) lines.push({ line, ...commit })
      continue
    }
    const header = /^([0-9a-f]{40,64}) \d+ (\d+)/.exec(row)
    if (header) {
      const sha = header[1]!
      line = Number(header[2])
      commit = commits.get(sha)
      if (!commit) commits.set(sha, (commit = { sha, author: '', authorTime: 0, summary: '' }))
    } else if (commit) {
      const value = row.slice(row.indexOf(' ') + 1)
      if (row.startsWith('author ')) commit.author = value
      if (row.startsWith('author-time ')) commit.authorTime = Number(value)
      if (row.startsWith('summary ')) commit.summary = value
    }
  }
  return lines
}

/** Of `git log -z` with the fields sha, author, time, subject and body. */
export function parseLog(out: string): Commit[] {
  const fields = out.split('\0')
  const commits: Commit[] = []
  for (let i = 0; i + 5 <= fields.length; i += 5) {
    const [sha, author, time, subject, body] = fields.slice(i, i + 5) as [string, string, string, string, string]
    commits.push({ sha, author, time: Number(time), subject, body: body.trim() })
  }
  return commits
}
