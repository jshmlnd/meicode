// @ts-nocheck: MeiUI is written without noUncheckedIndexedAccess.
// Changed for meicode: the message belongs to its owner, so what is typed while a commit runs stays, and a commit can be
// stopped or fail with a reason of its own. Conflicts have a list and are only staged once marked resolved. A file that is
// staged and changed again is two rows. The branch opens its owner's picker, a file can bring its icon, and long lists do
// not animate.
"use client";

import { Check, ChevronDown, ChevronRight, GitBranch, LoaderCircle, Minus, Plus, RefreshCw, Undo2 } from "lucide-react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { useId, useState } from "react";
import { cn } from "@/lib/utils";
import { accent, bouncy, button, card, focusRing, glass, iconButton, quiet, spring, still, thinScroll } from "@/components/app-look";
import { FileIcon } from "@/components/file-icon";
import { Fold } from "@/components/fold";
import { Goo } from "@/components/goo";
import { useReducedMotion } from "@/components/use-reduced-motion";
import { sized, tint, type Size } from "@/components/tint";

/**
 * default: rows that travel from one list to the other.
 * cards: every file is a card.
 * gooey: a commit button that a drop hangs from, with the number of files in it.
 * launch: the committed files fly up and away.
 * glass: a see-through card.
 */
export type SourceControlVariant = "default" | "cards" | "gooey" | "launch" | "glass";
export type SourceChange = {
  /** Such as src/app/page.tsx. */
  path: string;
  status: "modified" | "added" | "deleted" | "renamed" | "untracked" | "conflict";
  /** Goes into the next commit. */
  staged?: boolean;
  /** Instead of the icon its ending gives. */
  icon?: React.ReactNode;
};

export type SourceControlProps = {
  changes: SourceChange[];
  /** Files were added to the next commit, or taken out of it. */
  onStage: (paths: string[], staged: boolean) => void;
  /** The commit message. */
  message: string;
  onMessageChange: (message: string) => void;
  /** Return a promise of whether it worked. */
  onCommit: (message: string) => Promise<boolean>;
  /** What runs now, such as Push. Nothing can be committed meanwhile. */
  busy?: string | null;
  /** Stops what runs now. */
  onCancel?: () => void;
  /** A conflict was dealt with. */
  onResolve?: (path: string) => void;
  /** Shows a button that takes back what changed in a file. Ask first: it can't be undone. */
  onDiscard?: (path: string) => void;
  /** A file was pressed: show what changed in it. */
  onSelect?: (change: SourceChange) => void;
  branch: string;
  /** The branch was pressed. */
  onBranch?: () => void;
  /** Commits to push. */
  ahead?: number;
  /** Commits to pull. */
  behind?: number;
  /** Shows a button that pulls and pushes. Return a promise to keep it turning. */
  onSync?: () => unknown;
  /** Buttons at the right of the branch. */
  actions?: React.ReactNode;
  /** Shown above the message. */
  children?: React.ReactNode;
  /** What it is, read by screen readers. */
  label?: string;
  /** How big the rows, letters and buttons are. */
  size?: Size;
  variant?: SourceControlVariant;
  /** Any CSS color for the commit button. */
  color?: string;
  className?: string;
};

const marks: Record<SourceChange["status"], [string, string]> = {
  modified: ["M", "text-amber-700 dark:text-amber-300"],
  added: ["A", "text-emerald-700 dark:text-emerald-400"],
  deleted: ["D", "text-red-600 dark:text-red-400"],
  renamed: ["R", "text-sky-700 dark:text-sky-300"],
  untracked: ["U", "text-emerald-700 dark:text-emerald-400"],
  conflict: ["!", "text-red-600 dark:text-red-400"],
};

// Every row measures itself to travel, which is slow for thousands.
const MAX_ANIMATED = 200;

/** The files that changed, the message for them, and the branch they go on. */
export function SourceControl({ changes, onStage, message, onMessageChange, onCommit, busy, onCancel, onResolve, onDiscard, onSelect, branch, onBranch, actions, children, ahead = 0, behind = 0, onSync, label = "Source control", variant = "default", size, color, className }: SourceControlProps) {
  const id = useId();
  const calm = useReducedMotion();
  const reduce = calm || changes.length > MAX_ANIMATED;
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState("");
  const [closed, setClosed] = useState<string[]>([]);
  const cards = variant === "cards";
  const launch = variant === "launch" && !reduce;
  const gooey = variant === "gooey";
  const move = reduce ? still : spring;
  const staged = changes.filter((change) => change.staged);
  const conflicts = changes.filter(({ status }) => status === "conflict");
  const twice = new Set(staged.map(({ path }) => path));
  const working = state === "busy" || !!busy;
  const ready = !!message.trim() && staged.length > 0 && !working;

  const commit = async () => {
    if (!ready) return;
    setError("");
    setState("busy");
    try {
      if (!(await onCommit(message))) return setState("idle");
      setState("done");
      setTimeout(() => setState((now) => (now === "done" ? "idle" : now)), 1400);
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? reason.message : "The commit did not work. Try again.");
      setState("idle");
    }
  };
  const sync = async () => {
    if (syncing) return;
    setError("");
    setSyncing(true);
    try {
      await onSync?.();
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? reason.message : "The sync did not work. Try again.");
    }
    setSyncing(false);
  };

  const row = (change: SourceChange, i: number) => {
    const name = change.path.split(/[\\/]/).at(-1)!;
    const [mark, ink] = marks[change.status];
    // The staged part keeps the plain name, so a file that is only in one list travels to the other.
    const key = !change.staged && twice.has(change.path) ? `${change.path}:changed` : change.path;
    return (
      <motion.li
        key={key}
        layout={!reduce}
        layoutId={reduce ? undefined : `${id}-${key}`}
        initial={false}
        exit={reduce ? { opacity: 0, transition: still } : launch && change.staged ? { opacity: 0, y: -160, scale: 0.7, transition: { delay: i * 0.05, duration: 0.45, ease: [0.5, -0.3, 0.8, 0.4] } } : { opacity: 0, transition: { duration: 0.12 } }}
        transition={move}
        style={{ borderRadius: 10 }}
        className={cn("group/file relative flex h-8 items-center gap-1 pr-2 hover:bg-foreground/6 focus-within:bg-foreground/6", cards && "h-9 border border-border bg-background/70")}
      >
        <button type="button" title={change.path} aria-label={change.path} onClick={() => onSelect?.(change)} className={cn("flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg pl-2.5 text-left [&_svg]:size-4 [&_svg]:shrink-0", focusRing, "focus-visible:ring-inset")}>
          {change.icon ?? <FileIcon name={name} />}
          <span className={cn("min-w-0 truncate", change.status === "deleted" && "line-through opacity-60")}>{name}</span>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{change.path.slice(0, -name.length - 1)}</span>
        </button>
        {change.status === "conflict" ? <button type="button" onClick={() => onResolve?.(change.path)} className={cn(button, quiet, "h-6 rounded-lg px-2 text-xs")}>Mark Resolved</button> : <span className="flex opacity-0 transition-opacity group-focus-within/file:opacity-100 group-hover/file:opacity-100 pointer-coarse:opacity-100">
          {onDiscard && !change.staged && <button type="button" aria-label={`Discard changes in ${name}`} onClick={() => onDiscard(change.path)} className={cn(iconButton, "size-6")}><Undo2 /></button>}
          <button type="button" title={change.staged ? "Unstage" : "Stage"} aria-label={change.staged ? `Unstage ${change.path}` : `Stage ${change.path}`} onClick={() => onStage([change.path], !change.staged)} className={cn(iconButton, "size-6")}>{change.staged ? <Minus /> : <Plus />}</button>
        </span>}
        <span title={change.status} className={cn("w-4 shrink-0 text-center font-mono text-xs font-semibold", ink)}><span aria-hidden>{mark}</span><span className="sr-only">{change.status}</span></span>
      </motion.li>
    );
  };
  const list = (title: string, files: SourceChange[], on?: boolean) => {
    const open = !closed.includes(title);
    return (
      <motion.div role="region" aria-label={title} layout={reduce ? false : "position"} transition={move}>
        <div className="flex h-8 items-center gap-1 pr-2">
          <button type="button" aria-expanded={open} onClick={() => setClosed(open ? [...closed, title] : closed.filter((one) => one !== title))} className={cn("flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-lg px-1.5 text-xs font-medium text-muted-foreground hover:text-foreground [&_svg]:size-3.5", focusRing, "focus-visible:ring-inset")}>
            <motion.span aria-hidden initial={false} animate={{ rotate: open ? 90 : 0 }} transition={move} className="flex"><ChevronRight /></motion.span>
            {title}
            <span className="rounded-full bg-foreground/8 px-1.5 leading-4.5 tabular-nums">{files.length}</span>
          </button>
          {files.length > 0 && on !== undefined && <button type="button" title={on ? "Unstage all" : "Stage all"} aria-label={on ? "Unstage all" : "Stage all"} onClick={() => onStage(files.map(({ path }) => path), !on)} className={cn(iconButton, "size-6")}>{on ? <Minus /> : <Plus />}</button>}
        </div>
        {open && (
          <ul className={cn("relative min-h-1", cards && "space-y-1 px-1 pb-1")}>
            <AnimatePresence initial={false} mode="popLayout">{files.map(row)}</AnimatePresence>
          </ul>
        )}
      </motion.div>
    );
  };

  return (
    <section aria-label={label} style={{ ...tint(color), ...sized(size) }} className={cn("flex w-full min-w-0 flex-col overflow-hidden rounded-2xl text-sm", variant === "glass" ? glass : card, className)}>
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-2">
          <button type="button" onClick={onBranch} disabled={!onBranch} aria-label={`Branch: ${branch}`} className={cn("flex h-8 min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 font-medium transition-colors enabled:hover:bg-foreground/8 disabled:cursor-default [&_svg]:size-4 [&_svg]:shrink-0", focusRing)}>
            <GitBranch aria-hidden />
            <span className="relative flex min-w-0 overflow-hidden">
              <AnimatePresence initial={false} mode="popLayout"><motion.span key={branch} initial={reduce ? false : { y: 14, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: reduce ? 0 : -14, opacity: 0, transition: { duration: reduce ? 0 : 0.12 } }} transition={move} className="truncate">{branch}</motion.span></AnimatePresence>
            </span>
            {onBranch && <ChevronDown aria-hidden className="text-muted-foreground" />}
          </button>
        {onSync && (
          <button type="button" aria-label={`Sync: ${behind} to pull, ${ahead} to push`} aria-busy={syncing} onClick={sync} className={cn("ml-auto flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-xs text-muted-foreground tabular-nums transition-colors hover:bg-foreground/8 hover:text-foreground [&_svg]:size-3.5", focusRing)}>
            <RefreshCw aria-hidden className={cn(syncing && "animate-spin motion-reduce:animate-none")} />
            {behind > 0 && <span>{behind}↓</span>}
            {ahead > 0 && <span>{ahead}↑</span>}
          </button>
        )}
        {actions && <span className="ml-auto flex shrink-0">{actions}</span>}
      </header>
      <form onSubmit={(e) => { e.preventDefault(); commit(); }} className="shrink-0 space-y-2 p-3 pb-2">
        {children}
        <textarea value={message} onChange={(e) => onMessageChange(e.target.value)} onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && commit()} aria-label="Commit message" placeholder="Message (Ctrl+Enter to commit)" rows={2} className={cn("block w-full resize-none rounded-xl border border-border bg-foreground/4 px-3 py-2 placeholder:text-muted-foreground max-sm:text-base", focusRing)} />
        <div className="relative">
          {gooey && !reduce && (
            <span aria-hidden className={cn("absolute inset-0 transition-opacity", !ready && state === "idle" && "opacity-45")} style={{ filter: `url(#${id})` }}>
              <Goo id={id} blur={5} />
              <span className="absolute inset-0 rounded-xl bg-(--tint,var(--foreground))" />
              <motion.span initial={false} animate={{ y: staged.length ? "45%" : "0%", scale: staged.length ? 1 : 0.4 }} transition={bouncy} className="absolute right-3 bottom-0 size-7 rounded-full bg-(--tint,var(--foreground))" />
            </span>
          )}
          <button type="submit" disabled={!ready && state !== "done"} aria-busy={working} className={cn(button, "relative w-full overflow-hidden", gooey && !reduce ? "text-(--tint-ink,var(--background)) disabled:opacity-60" : accent)}>
            <AnimatePresence initial={false} mode="popLayout">
              <motion.span key={busy ?? state} initial={reduce ? false : { y: 16, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: reduce ? 0 : -16, opacity: 0, transition: { duration: reduce ? 0 : 0.12 } }} transition={move} className="flex items-center gap-2">
                {working ? <><LoaderCircle aria-hidden className="animate-spin" /> {busy ?? "Commit"}…</> : state === "done" ? <><Check aria-hidden /> Committed</> : `Commit ${staged.length === 1 ? "1 file" : `${staged.length} files`}`}
              </motion.span>
            </AnimatePresence>
          </button>
          {gooey && staged.length > 0 && !reduce && <span aria-hidden className={cn("pointer-events-none absolute right-3 bottom-0 grid size-7 translate-y-[45%] place-items-center text-xs font-semibold text-(--tint-ink,var(--background)) tabular-nums", !ready && state === "idle" && "opacity-60")}>{staged.length}</span>}
        </div>
        {busy && onCancel && <button type="button" onClick={onCancel} className={cn(button, quiet, "w-full")}>Cancel {busy}</button>}
        <Fold open={!!error}><p role="alert" className="pt-1 text-destructive">{error}</p></Fold>
      </form>
      <div className={cn("min-h-0 flex-1 space-y-1 overflow-y-auto px-1.5 pb-2", gooey && "pt-1.5", thinScroll)}>
        {changes.length ? (
          <LayoutGroup id={id}>
            {conflicts.length > 0 && list("Merge Conflicts", conflicts)}
            {staged.length > 0 && list("Staged Changes", staged, true)}
            {list("Changes", changes.filter((change) => !change.staged && change.status !== "conflict"), false)}
          </LayoutGroup>
        ) : (
          <motion.p initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: reduce ? 0 : 0.3 }} className="py-8 text-center text-muted-foreground">No changes</motion.p>
        )}
      </div>
    </section>
  );
}
