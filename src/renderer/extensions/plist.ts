const MAX_DEPTH = 100

function fail(): never {
  throw new Error('Not a property list.')
}

function value(el: Element | undefined, depth: number): unknown {
  if (!el || depth > MAX_DEPTH) fail()
  const children = [...el.children]
  switch (el.tagName) {
    case 'string':
      return el.textContent
    case 'integer':
    case 'real':
      return Number(el.textContent)
    case 'true':
    case 'false':
      return el.tagName === 'true'
    case 'array':
      return children.map((child) => value(child, depth + 1))
    case 'dict': {
      const dict = Object.create(null) as Record<string, unknown>
      for (let i = 0; i < children.length; i += 2) {
        if (children[i]!.tagName !== 'key') fail()
        dict[children[i]!.textContent] = value(children[i + 1], depth + 1)
      }
      return dict
    }
  }
  return fail()
}

/** The XML form of TextMate's grammars and themes. */
export function parsePlist(xml: string): unknown {
  // Entities of its own could grow without end.
  if (/<!ENTITY/i.test(xml)) fail()
  const doc = new DOMParser().parseFromString(xml.replace(/^﻿/, ''), 'application/xml')
  const root = doc.documentElement
  return root.tagName === 'plist' && !doc.querySelector('parsererror') ? value(root.children[0], 0) : fail()
}
