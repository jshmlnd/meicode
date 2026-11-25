// @vitest-environment jsdom
import { expect, test } from 'vitest'
import { parsePlist } from './plist'

const plist = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple Computer//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">${body}</plist>`

test('values of every kind', () => {
  expect(
    parsePlist(plist(`
      <!-- note -->
      <dict>
        <key>name</key><string>A &lt;b&gt; &amp; &quot;c&quot; &#x41;</string>
        <key>list</key><array><string>x</string><integer>3</integer><real>1.5</real><true/><false/><string/></array>
        <key>empty</key><dict/>
        <key>__proto__</key><string>p</string>
      </dict>`))
  ).toEqual(Object.assign(Object.create(null), { name: 'A <b> & "c" A', list: ['x', 3, 1.5, true, false, ''], empty: {}, ['__proto__']: 'p' }))
  expect(parsePlist('\uFEFF' + plist('<array/>'))).toEqual([])
})

test('what is none is refused', () => {
  const bad = ['', 'x', '{}', '<a/>', '<plist/>', plist(''), plist('<dict><string>x</string></dict>'), plist('<dict><key>a</key></dict>'), plist('<date>1</date>'), plist('<dict>')]
  for (const text of bad) expect(() => parsePlist(text), text).toThrow('Not a property list.')
})

test('entities of its own do not grow, and nothing is read from outside', () => {
  const bomb = `<?xml version="1.0"?><!DOCTYPE plist [<!ENTITY a "${'x'.repeat(1000)}">${Array.from({ length: 8 }, (_, i) => `<!ENTITY ${'bcdefghi'[i]} "${`&${'abcdefgh'[i]};`.repeat(10)}">`).join('')}]><plist><string>&i;</string></plist>`
  expect(() => parsePlist(bomb)).toThrow('Not a property list.')
  expect(() => parsePlist('<!DOCTYPE plist [<!ENTITY a SYSTEM "file:///c:/windows/win.ini">]><plist><string>&a;</string></plist>')).toThrow('Not a property list.')
})

test('deep nesting does not end the page', () => {
  expect(() => parsePlist(plist('<array>'.repeat(5000) + '</array>'.repeat(5000)))).toThrow('Not a property list.')
})
