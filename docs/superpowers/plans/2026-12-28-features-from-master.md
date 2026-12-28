# Features from `master`: Design and Plan

**Goal:** This version (branch `fix/test-temp-leak`) gets the features that exist only on `master`, in the MeiUI look. Then `master` becomes this version.

**Decided by the owner on 2026-12-28:** this version wins wherever the two differ: its design, its extensions, its debugger, its installer. `master`'s own redesign is dropped. Its commits stay in the history.

**Architecture:** The two split at `51292a1` (2026-11-24). A plain merge clashes in 54 files, nearly all of them the interface. So each feature is taken by itself: its files that do not exist here come over as they are, its lines in shared files are added by hand, and its views are made again with MeiUI components. Every feature is finished, tested and committed before the next one starts.

**Sources:** `origin/master` at `49fe472`, with its plans `m5-languages`, `m7-github-review`, `m8-local-history`, `m10-liveshare` and `m11-dev-containers`. Their behavior and their "decisions" stay valid; only what they say about looks does not.

## Global constraints

- MeiUI components only, never Gooey. A missing one is listed and reported, not made (see `2026-12-25-meiui-redesign.md`).
- Every test of a feature on `master` comes along. A window test may change how it finds something, not what it checks.
- Every later fix on `master` to a feature comes with it. `git log origin/master -- <files>` lists them.
- No copy of something this version has already: `download.ts`, `spawn.ts`, `debug.ts`, `extensions.ts`, `jsonc.ts` and `languages.ts` are extended, not replaced.

## Approaches considered

1. **Feature by feature (chosen).** Every step works and can be released. Costs the most care in shared files.
2. Merge `master`, and solve 54 clashes at once. Nothing works until all of it does, and mistakes hide.
3. Start from `master`, and put this design on it. This would redo the larger half.

## Steps

| # | Feature | From `master` | Needs | Where it shows here |
|---|---|---|---|---|
| 1 | Languages: completions, go to, rename, fixes, problems, outline, formatting | `main/lsp.ts`, `main/formatters.ts`, `renderer/lsp/`, `renderer/outline/`, `editor/format.ts`, `shared/servers.ts` | | Problems panel, side bar, Settings, status bar |
| 2 | Local history: every save keeps a version | `main/history.ts`, `renderer/history/` | | Version History (it has the checkpoints now), Timeline |
| 3 | GitHub: sign in, clone, pull requests, issues, Actions | `main/github.ts`, `main/clone.ts`, `renderer/github/` | | A view in the activity bar, Finish |
| 4 | AI review of changes, with comments on lines and Fix | `main/review.ts`, `renderer/review/`, `shared/diff.ts` | 3 for pull requests | Source Control, the editor |
| 5 | ~~LiveShare~~ Dropped by the owner on 2026-12-28. It was built in `16f361f`, and taken out again | | | |
| 6 | Dev containers | `main/container.ts`, `renderer/container/`, `spawn.ts` | 1 | Title bar, status bar |
| 7 | `master` becomes this version, and a beta is published | | 1 to 4, and 6 | |

Notes for single steps:

- **1** also brings `ada4b1b`: the agent asks before it changes files that language tools run, such as `package.json` or `eslint.config.js`. Without it, step 1 would open a new gap, so both go in one commit.
- **2** changes the database (`store.ts`). A database made by this version must open in it, and the notes and TODOs in it must stay.
- **6** debugs Python in the container through `master`'s debugger. This has to be written for the debugger here.
- **7** is a merge that keeps this version's files (`git merge -s ours origin/master`), so LiveShare stays out, nothing is lost from the history and no push has to be forced. It is shown to the owner before it is pushed.

## What only the owner can do

- **3:** signing in goes through Supabase, as the owner decided on 2026-12-28. It needs a Supabase project, and a GitHub OAuth App whose Client ID and secret are entered there. Both are there since the same day. In Supabase, the redirect URL `http://127.0.0.1:*/callback/*` has to stay allowed.

This does not hold up the work: the tests use a stand-in.

## Done means, for every step

- `npx tsc --noEmit`, all unit tests and all window tests pass, and the packaged app passes the tests of the feature.
- Its views were looked at in pictures, at a normal and a narrow window.
- The documentation page and the release notes in `src/renderer/help/` say what it does.

## Review focus

What `master`'s tests do not cover, because it was built for another interface:

- A language server that is not installed: the app says how to get it, once, and does not nag.
- A window opened on a database from before step 2: notes, TODOs and allowed commands are all there.
- Signing out of GitHub, or an expired sign-in, while a list is open.
- Autosave (new here) together with local history: it must not make a version for every pause in typing.
