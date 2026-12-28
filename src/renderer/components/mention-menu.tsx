// @ts-nocheck: MeiUI is written without noUncheckedIndexedAccess.
// Changed for meicode: it mentions files. The owner searches, so thousands of them need not be handed over, a path has no
// spaces, and the menu opens upwards. It is the field of the Prompt Box, so it has no box of its own and scrolls when long.
"use client";

import { AnimatePresence, motion } from "motion/react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { bouncy, glass, spring, still, thinScroll } from "@/components/app-look";
import { Avatar } from "@/components/avatar";
import { Glide } from "@/components/glide";
import { Goo } from "@/components/goo";
import { useReducedMotion } from "@/components/use-reduced-motion";
import { sized, tint, type Size } from "@/components/tint";

/**
 * default: a list with pictures.
 * cards: people next to each other as cards.
 * compact: names only.
 * gooey: a liquid mark that flows from name to name.
 * glass: a see-through list.
 */
export type MentionMenuVariant = "default" | "cards" | "compact" | "gooey" | "glass";
export type Mentionable = {
  id: string;
  /** What is written behind the sign. */
  name: string;
  /** Such as a role. It is searched too. */
  detail?: string;
  src?: string;
  /** Shown in the menu instead of the name. */
  title?: string;
  /** Instead of a picture, such as for a team or a file. */
  icon?: React.ReactNode;
};

export type MentionMenuProps = {
  /** Finds what fits what was typed behind the sign, the best first. */
  search: (typed: string) => Mentionable[];
  value?: string;
  /** The text. Mentions are written out in it, such as "Ask @Ada Moreau". */
  defaultValue?: string;
  /** The text, and the ids of everyone in it, each once. */
  onValueChange?: (text: string, ids: string[]) => void;
  /** Ctrl or Cmd with Enter was pressed. */
  onSubmit?: (text: string, ids: string[]) => void;
  /** The sign that opens the menu. */
  sign?: string;
  placeholder?: string;
  /** How many lines are there at least. */
  rows?: number;
  /** The most people the menu shows at once. */
  max?: number;
  disabled?: boolean;
  readOnly?: boolean;
  /** What the field is, read by screen readers. */
  label?: string;
  /** How big the field, the menu and the letters are. */
  size?: Size;
  variant?: MentionMenuVariant;
  /** Any CSS color for the mentions and the picked name. */
  color?: string;
  className?: string;
};

type Found = { start: number; end: number; person: Mentionable };
/** Every mention in a text. The longest name wins, so "@Ada Moreau" is not "@Ada". */
export function mentionsIn(text: string, people: Mentionable[], sign = "@"): Found[] {
  const byLength = people.toSorted((a, b) => b.name.length - a.name.length);
  const found: Found[] = [];
  for (let at = text.indexOf(sign); at >= 0; at = text.indexOf(sign, at + 1)) {
    const rest = text.slice(at + sign.length);
    const person = byLength.find(({ name }) => rest.startsWith(name) && !/^[\p{L}\p{N}]/u.test(rest.slice(name.length)));
    // an address such as me@ada is none
    if (!person || /[\p{L}\p{N}]$/u.test(text.slice(0, at))) continue;
    found.push({ start: at, end: at + sign.length + person.name.length, person });
  }
  return found;
}
const idsOf = (found: Found[]) => [...new Set(found.map(({ person }) => person.id))];

/** A text field that finds people while you write their name behind an @. */
export function MentionMenu({ search, value, defaultValue = "", onValueChange, onSubmit, sign = "@", placeholder, rows = 3, max = 6, disabled, readOnly, label = "Message", variant = "default", size, color, className }: MentionMenuProps) {
  const id = useId();
  const reduce = useReducedMotion();
  const field = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const goal = useRef<number | null>(null);
  const [own, setOwn] = useState(defaultValue);
  const [people, setPeople] = useState<Mentionable[]>([]);
  const [spot, setSpot] = useState<number | null>(null);
  const [near, setNear] = useState(0);
  const text = value ?? own;
  const move = reduce ? still : spring;
  const cards = variant === "cards";
  const gooey = variant === "gooey";
  const found = mentionsIn(text, people, sign);

  // the sign before the caret, unless a finished mention or a new line is between them
  const from = spot === null ? -1 : text.lastIndexOf(sign, spot - 1);
  const typed = from < 0 ? null : text.slice(from + sign.length, spot!);
  const asks = typed !== null && !/\s/.test(typed) && typed.length < 200 && !/[\p{L}\p{N}]$/u.test(text.slice(0, from)) && !found.some(({ start, end }) => start === from && spot! >= end);
  const options = asks ? search(typed).slice(0, max) : [];
  const open = options.length > 0;
  const lit = Math.min(near, options.length - 1);

  useLayoutEffect(() => {
    if (goal.current !== null) {
      field.current?.setSelectionRange(goal.current, goal.current);
      goal.current = null;
    }
    const [mark, box] = [caret.current, menu.current];
    if (!mark || !box) return;
    const room = (box.offsetParent as HTMLElement | null)?.clientWidth ?? 0;
    box.style.left = `${Math.max(0, Math.min(mark.offsetLeft - 12, room - box.offsetWidth))}px`;
    const scrolled = field.current?.parentElement?.parentElement?.scrollTop ?? 0;
    box.style.bottom = `${(box.offsetParent as HTMLElement).clientHeight - mark.offsetTop + scrolled + 6}px`;
  });

  const write = (next: string, at?: number, known = people) => {
    if (at !== undefined) goal.current = at;
    setOwn(next);
    onValueChange?.(next, idsOf(mentionsIn(next, known, sign)));
  };
  const pick = (person: Mentionable) => {
    const known = [...people.filter((one) => one.id !== person.id), person];
    setPeople(known);
    const before = `${text.slice(0, from)}${sign}${person.name}`;
    const rest = text.slice(spot!);
    const gap = /^\s/.test(rest) ? "" : " ";
    write(before + gap + rest, before.length + 1, known);
    setSpot(null);
    setNear(0);
    field.current?.focus();
  };
  const look = () => setSpot(field.current && field.current.selectionStart === field.current.selectionEnd ? field.current.selectionStart : null);
  const parts: React.ReactNode[] = [];
  let at = 0;
  const cut = (end: number) => {
    // the place of the sign is marked, so the menu can stand below it
    if (open && from >= at && from <= end) parts.push(text.slice(at, from), <span key="caret" ref={caret} />, text.slice(from, end));
    else parts.push(text.slice(at, end));
    at = end;
  };
  found.forEach(({ start, end, person }, i) => {
    cut(start);
    parts.push(<motion.span key={`${person.id} ${i}`} initial={reduce ? false : { backgroundSize: "0% 100%" }} animate={{ backgroundSize: "100% 100%" }} transition={{ duration: reduce ? 0 : 0.35, ease: "easeOut" }} style={{ backgroundImage: "linear-gradient(color-mix(in oklab, var(--tint, #2563EB) 20%, transparent), color-mix(in oklab, var(--tint, #2563EB) 20%, transparent))", backgroundRepeat: "no-repeat" }} className="rounded-md ring-2 ring-[color-mix(in_oklab,var(--tint,#2563EB)_20%,transparent)]">{text.slice(start, end)}</motion.span>);
    at = end;
  });
  cut(text.length);
  const letters = "w-full px-2.5 py-2 text-sm leading-6 break-words whitespace-pre-wrap";

  return (
    <div style={{ ...tint(color), ...sized(size) }} className={cn("relative w-full min-w-0 text-sm", className)}>
      {gooey && !reduce && <Goo id={id} blur={6} />}
      <div className={cn("max-h-44 overflow-y-auto", thinScroll, disabled && "opacity-50")}>
        <div className="relative">
        {/* the same words, which hold the room and carry the mentions */}
        <div aria-hidden className={cn(letters, "overflow-hidden")} style={{ minHeight: `calc(${rows} * 1.5rem + var(--spacing) * 4)` }}>{!text && <span className="text-muted-foreground">{placeholder ?? `Write ${sign} to mention somebody`}</span>}{parts}{"​"}</div>
        <textarea
          ref={field}
          aria-label={label}
          role="combobox"
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? `${id}list` : undefined}
          aria-activedescendant={open ? `${id}${options[lit].id}` : undefined}
          disabled={disabled}
          readOnly={readOnly}
          value={text}
          onChange={(e) => { write(e.target.value); setSpot(e.target.selectionStart); setNear(0); }}
          onSelect={look}
          onBlur={() => setSpot(null)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (onSubmit && e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); return onSubmit?.(text, idsOf(found)); }
            const step = { ArrowDown: 1, ArrowUp: -1, ...(cards && { ArrowRight: 1, ArrowLeft: -1 }) }[e.key];
            if (open) {
              if (step) { e.preventDefault(); return setNear((lit + step + options.length) % options.length); }
              if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); return pick(options[lit]); }
              if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); return setSpot(null); }
            }
            // one Backspace takes a whole mention away
            const { selectionStart, selectionEnd } = e.currentTarget;
            const last = selectionStart === selectionEnd && found.find(({ end }) => end === selectionStart);
            if (e.key === "Backspace" && last) { e.preventDefault(); write(text.slice(0, last.start) + text.slice(last.end), last.start); setSpot(null); }
          }}
          className={cn(letters, "absolute inset-0 h-full resize-none overflow-hidden bg-transparent text-transparent caret-foreground outline-none selection:bg-foreground/20 disabled:cursor-not-allowed")}
        />
        </div>
      </div>
      <AnimatePresence>
        {open && (
          <motion.div
            key="menu"
            ref={menu}
            id={`${id}list`}
            role="listbox"
            aria-label="Mentions"
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.85, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: reduce ? 1 : 0.94, transition: { duration: reduce ? 0 : 0.1 } }}
            transition={gooey && !reduce ? bouncy : move}
            className={cn("absolute z-30 max-w-full origin-bottom-left overflow-auto rounded-2xl p-1.5 text-popover-foreground", cards ? "w-max" : "w-64", variant === "compact" && "w-48", variant === "glass" ? cn(glass, "bg-popover/70") : "border border-border bg-popover shadow-2xl shadow-black/40", thinScroll)}
          >
            <div className={cn("relative", cards && "flex gap-1")}>
              <Glide on={options[lit].id} axis={cards ? "x" : "y"} gooey={gooey && !reduce} watch={options.map((one) => one.id).join()} className={cards ? "rounded-xl" : "rounded-lg"} />
              {options.map((person, i) => (
                <div key={person.id} id={`${id}${person.id}`} role="option" aria-selected={i === lit} data-glide={person.id} onPointerEnter={() => setNear(i)} onPointerDown={(e) => { e.preventDefault(); pick(person); }} className={cn("relative flex min-w-0 cursor-pointer items-center transition-colors", cards ? "w-24 flex-col gap-1.5 rounded-xl px-2 py-3 text-center" : "gap-2.5 rounded-lg px-2 py-1.5", i === lit && "text-(--tint-ink,var(--foreground))")}>
                  {variant !== "compact" && (person.icon ?? <Avatar name={person.name} src={person.src} className={cards ? "size-10" : "size-7"} />)}
                  <span className="w-full min-w-0"><span className="block truncate font-medium">{person.title ?? person.name}</span>{person.detail && variant !== "compact" && <span className="block truncate text-xs opacity-65">{person.detail}</span>}</span>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <span role="status" className="sr-only">{open ? `${options.length} found` : ""}</span>
    </div>
  );
}
