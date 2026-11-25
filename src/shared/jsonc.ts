const GAP = /\s+|\/\/.*|\/\*[^]*?\*\//y

/** After spaces and comments. */
function skip(text: string, at: number): number {
  for (GAP.lastIndex = at; GAP.test(text); ) at = GAP.lastIndex
  return at
}

function endOfString(text: string, at: number): number {
  for (at++; at < text.length && text[at] !== '"'; at++) if (text[at] === '\\') at++
  return at + 1
}

/** JSON with comments and trailing commas, as VS Code's files have it. Throws like JSON.parse. */
export function parseJsonc(text: string): unknown {
  const kept: string[] = []
  const next = /["/,]/g
  let from = text.startsWith('﻿') ? 1 : 0
  const drop = (at: number, end: number) => {
    kept.push(text.slice(from, at))
    from = next.lastIndex = end
  }
  for (let found = next.exec(text); found; found = next.exec(text)) {
    const at = found.index
    if (found[0] === '"') {
      next.lastIndex = endOfString(text, at)
    } else if (found[0] === '/') {
      const end = skip(text, at)
      // A lone slash, or a comment without end: the rest cannot be right.
      if (end === at) break
      drop(at, end)
    } else if (/[}\]]/.test(text[skip(text, at + 1)] ?? '')) {
      drop(at, at + 1)
    }
  }
  kept.push(text.slice(from))
  return JSON.parse(kept.join('')) as unknown
}
