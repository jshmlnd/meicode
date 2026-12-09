# Product

<!-- impeccable:product-schema 1 -->

<!-- Inferred from the redesign brief and the repository, not from an interview; the owner was not available to answer. -->

## Platform

web

## Users
The owner, one developer, who built meicode as their own code editor and uses it every day on Windows. Long sessions, mostly keyboard, a folder open, an AI agent working beside them. No team, no marketplace audience.

## Product Purpose
A personal Windows code editor (Electron, React, Monaco) that covers the daily loop in one window: files, search, git, terminals, debugging, language servers, VS Code themes and extensions, an AI agent that edits and can be reviewed and reverted, inline AI completions, GitHub, LiveShare, notes and TODO, and a workflow canvas. Success is that the owner never has to leave it.

## Positioning
Built milestone by milestone for one person: every feature exists because the owner wanted it, and the AI agent, review and revert, notes and workflow canvas sit in the same window as the editor.

## Operating Context
Windows desktop window, resizable, panels in a resizable grid (activity bar, side bar, editors, bottom panel, right bar, status bar). Extension themes recolor the whole window through CSS variables (`--bg`, `--bg-side`, `--bg-raised`, `--bg-hover`, `--bg-active`, `--border`, `--fg`, `--fg-muted`, `--fg-strong`, `--accent`, `--accent-hover`, `--on-accent`, `--accent-text`, `--added`, `--modified`, `--deleted`); those names and the light/dark switch are an interface other code depends on.

## Capabilities and Constraints
Every existing feature and behaviour stays. The renderer is `src/renderer`, one `styles.css`, a Tailwind layer for the AI panel (zjkm-ui), Monaco and xterm themed from the same variables. Tests: typecheck, vitest, Playwright e2e.

## Brand Commitments
Accent #ff2990 and background #1e1c1e, chosen by the owner. Keep unless a redesign states a reason.

## Evidence on Hand
Real app, real features. No logo, no marketing assets, no user research.

## Product Principles
The editor text is the product; chrome recedes. Every control keeps its function and its keyboard path. Extension themes must keep working. Density over decoration.
