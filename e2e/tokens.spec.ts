import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launch, tempRepo } from './fixtures'

test.setTimeout(120_000)

const C = '// note\n/* two */\nint main(void) { char *s = "a\\n"; return (s[0] == 1.5) ? 0 : 2; }\n'
/** One file per language; the first line is what shows that it is open. */
const FILES: Record<string, string> = {
  'a.js': '// note\nimport x, { y as z } from "m"\nexport class A extends B { #p = 1; get q() { return `t${this.#p}` } }\nconst re = /a[b-c]+/gi, f = async (a = null) => await a?.b ?? 0x1f\n',
  'a.jsx': '// note\nexport const A = ({ x }) => <div className="c" onClick={() => x(1)}>{x} text <B.C {...x} /></div>\n',
  'a.ts': '// note\ninterface A<T extends object = {}> { readonly x?: T[]; [k: string]: unknown }\n@dec() export abstract class B<T> implements A<T> { private x: string | undefined; m<K>(this: B<K>): asserts k is K {} }\ntype F = (a: number, ...b: never[]) => typeof a\n',
  'a.tsx': '// note\nconst A: React.FC<{ a?: string }> = ({ a }) => <p title={a as string}>hi {a && <b>x</b>}</p>\n',
  'a.php': '<?php // note\nnamespace A\\B; use C\\D;\nclass X extends Y { private ?int $a = 1; public function f(string $s): array { return ["k" => "v $s", 2 => $this->a]; } }\n?>\n<p>html</p>\n',
  'a.rb': '# note\nclass A < B\n  attr_reader :x\n  def f(a, b: 1) = puts "v #{a} #{@x}"\n  %w[a b].each { |i| yield i if i =~ /x/ }\nend\n',
  'a.py': '# note\nfrom a import b as c\n@dec\nasync def f(x: int = 1, *a, **k) -> str:\n    """doc"""\n    return f"v {x!r:>10}" if x is not None else r"\\d" % (1e3, True)\n',
  'A.java': '// note\npackage a.b;\nimport java.util.*;\n@Ann(x = 1) public final class A<T> extends B implements C { private static final int X = 0x1F; /** doc */ void f(String... s) throws E { var a = new int[]{1}; } }\n',
  'a.cs': '// note\nusing System;\nnamespace A { [Attr] public record B(int X) { public string P { get; init; } = $"v {X}"; async Task<int> F() => await G() ?? default; } }\n',
  'a.go': '// note\npackage main\nimport "fmt"\ntype A struct { X int `json:"x"` }\nfunc (a *A) F(c chan<- string) (err error) { defer func() { c <- "v" }(); for i := range 10 { fmt.Println(i, \'r\') }; return nil }\n',
  'a.c': `${C}#include <stdio.h>\n#define X(a) ((a) + 1)\nstruct s { unsigned long a; };\n`,
  'a.cpp': `${C}template <typename T> class A : public B<T> { public: virtual ~A() = default; auto f() const -> decltype(x); };\nconstexpr auto l = [&](int x) noexcept { return R"(raw)"; };\n`,
  'a.rs': '// note\nuse std::fmt;\n#[derive(Debug)]\npub struct A<\'a, T: Clone> { x: &\'a mut T }\nimpl<T> A<\'_, T> { fn f(&self) -> Result<u8, ()> { println!("v {}", 1u8); match x { Some(n) if n > 0 => Ok(1), _ => Err(()) } } }\n',
  'a.swift': '// note\nimport Foundation\n@objc class A: B { let x: Int? = nil; func f<T>(_ a: T, b: String = "v \\(x)") throws -> [T] { guard let y = x else { return [] }; return [a] } }\n',
  'a.kt': '// note\npackage a\ndata class A(val x: Int = 1) : B() { suspend fun f(s: String?): List<Int> = when (s) { "v $x" -> listOf(1); else -> emptyList() } }\n',
  'a.dart': '// note\nimport "a.dart" as b;\nclass A extends B with C { final int? x; A(this.x); Future<String> f() async => await g(\'v $x ${x ?? 1}\'); }\n',
  'a.sql': '-- note\nSELECT a.id, COUNT(*) AS n FROM "t" a LEFT JOIN b ON a.id = b.id WHERE x = \'v\' AND y > 1.5 GROUP BY 1;\nCREATE TABLE t (id INTEGER PRIMARY KEY);\n',
  'a.r': '# note\nf <- function(x, ...) { if (is.null(x)) TRUE else x[["a"]] %in% c(1L, 2.5, "v") }\nlibrary(ggplot2)\n',
  'a.jl': '# note\nmodule A\nstruct B{T<:Real}; x::T; end\nf(x::Int=1; k...) = "v $x $(x+1)" |> println\n@macro [x^2 for x in 1:10 if x != 2]\nend\n',
  'a.html': '<!-- note -->\n<!doctype html>\n<html lang="en"><head><style>a { color: #fff }</style><script>const x = 1 // c\n</script></head><body class="x" data-y=1>&amp; text<br/></body></html>\n',
  'a.json': '{ "note": [1, -2.5e3, true, null, "v\\n"], "a": { "b": {} } }\n',
  'a.jsonc': '{ // note\n "a": [1, "v"] /* c */ }\n',
  'a.md': '# note\n\nSome **bold** _it_ `code` [link](http://x) ~~no~~\n\n- item\n\n> quote\n\n```js\nconst x = 1\n```\n',
  'a.css': '/* note */\n@media (min-width: 10px) { a.b > #c:hover::before { color: rgb(1 2 3 / 50%); margin: -1.5em !important; --x: var(--y, "v") } }\n',
  'a.lua': '-- note\nlocal t = { a = 1, ["b"] = [[v]] }\nfunction t:f(...) for k, v in pairs(self) do print(k .. "\\n", #t) end return nil end\n',
  'a.sh': '# note\nset -e\nfor f in "$@"; do if [[ -f $f && ${x:-1} -gt 2 ]]; then echo "v $(cat "$f" | wc -l)" > /dev/null 2>&1; fi; done\nf() { local a=\'x\'; }\n'
}

const recording = join(import.meta.dirname, 'tokens.json')

test('every built-in language keeps its colors', async () => {
  const { app, page } = await launch(tempRepo(FILES))
  const seen: Record<string, string[]> = {}
  for (const [name, text] of Object.entries(FILES)) {
    await page.getByRole('treeitem', { name, exact: true }).click()
    await expect(page.getByRole('tab', { name, exact: true, selected: true })).toBeVisible()
    const lines = page.locator('.code-view:not([hidden]) .view-lines').first()
    await expect(lines).toContainText(text.split('\n')[0]!.replaceAll(' ', ' ').slice(0, 20))
    const read = () =>
      lines.evaluate((el) =>
        [...el.querySelectorAll<HTMLElement>('.view-line')]
          .sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top))
          .flatMap((line) => [...line.querySelectorAll<HTMLElement>(':scope > span > span:not(.blame-note)')])
          .map((s) => {
            const { color, fontWeight, fontStyle, textDecorationLine } = getComputedStyle(s)
            return [s.textContent!.replaceAll(' ', ' '), color, fontWeight, fontStyle, textDecorationLine].join('|')
          })
      )
    // Colors come after the text.
    await expect.poll(async () => new Set((await read()).map((t) => t.split('|').at(-4))).size, name).toBeGreaterThan(1)
    let last = ''
    await expect.poll(async () => {
      const now = JSON.stringify(await read())
      const same = now === last
      last = now
      return same
    }, { intervals: [300] }).toBe(true)
    seen[name] = JSON.parse(last) as string[]
  }
  await app.close()
  if (!existsSync(recording)) return writeFileSync(recording, JSON.stringify(seen, null, 1) + '\n')
  expect(seen).toEqual(JSON.parse(readFileSync(recording, 'utf8')))
})
