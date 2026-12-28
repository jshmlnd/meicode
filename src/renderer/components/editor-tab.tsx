// @ts-nocheck: MeiUI is written without noUncheckedIndexedAccess.
// Changed for meicode: shows any content below the tabs instead of loading its own Monaco, and its owner keeps the text,
// the order and what is unsaved. Files take a label and a title, the strip takes actions, and
// something else can stand where no file is open.
"use client";

import { X } from "lucide-react";
import { AnimatePresence, Reorder, useAnimate } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { FileIcon } from "@/components/file-icon";
import { Glide } from "@/components/glide";
import { useReducedMotion } from "@/components/use-reduced-motion";
import { tint } from "@/components/tint";

/**
 * default: flat tabs with a line above the open one.
 * notch: the open tab is one piece with the editor.
 * pill: the open tab floats.
 * gooey: the open tab melts out of the editor.
 */
export type EditorTabVariant = "default" | "notch" | "pill" | "gooey";
export type EditorTabFile = {
  /** Differs for every file. Its ending sets the icon. */
  name: string;
  /** What the tab says. The last part of the name if left out. */
  label?: string;
  /** Shown while the pointer rests on the tab. */
  title?: string;
  unsaved?: boolean;
  icon?: React.ReactNode;
};

export type EditorTabProps = {
  files: EditorTabFile[];
  /** The open file's name. */
  value?: string;
  /** The first file if left out. */
  defaultValue?: string;
  onValueChange?: (name: string) => void;
  /** Shows the close buttons. Take the file out of `files` here. */
  onClose?: (name: string) => void;
  /** Gets the names in their new order after a tab was dragged, or moved with Alt and an arrow key. */
  onOrderChange?: (names: string[]) => void;
  /** Placed at the end of the tabs. */
  actions?: React.ReactNode;
  /** Shown while no file is open. */
  empty?: React.ReactNode;
  /** The open file. */
  children?: React.ReactNode;
  variant?: EditorTabVariant;
  /** Any CSS color for the line. */
  color?: string;
  /** Merged onto the whole. Set its height here. */
  className?: string;
};
const spring = { type: "spring" as const, stiffness: 420, damping: 34 };
const still = { duration: 0 };
const ears = "before:absolute before:right-full before:bottom-0 before:size-2.5 before:bg-[radial-gradient(circle_at_0_0,transparent_10px,var(--card)_10.5px)] after:absolute after:bottom-0 after:left-full after:size-2.5 after:bg-[radial-gradient(circle_at_100%_0,transparent_10px,var(--card)_10.5px)]";

/** Tabs of files over the one that is open. */
export function EditorTab({ files, value, defaultValue, onValueChange, onClose, onOrderChange, actions, empty = "No file is open", children, variant = "default", color, className }: EditorTabProps) {
  const reduce = useReducedMotion();
  const id = useId().replace(/[^a-z\d]/gi, "");
  const tabs = useRef<HTMLDivElement>(null);
  const [code, slide] = useAnimate<HTMLDivElement>();
  const [own, setOwn] = useState(defaultValue);
  const [dragged, setDragged] = useState<string>();
  const [place, setPlace] = useState(0);
  const sorted = files.map((file) => file.name);
  const asked = value ?? own;
  // once the open file is closed, the one that moves into its place opens
  const open = asked && sorted.includes(asked) ? asked : sorted[Math.min(place, sorted.length - 1)];
  const at = sorted.indexOf(open);
  if (at >= 0 && at !== place) setPlace(at);
  const file = files.find((f) => f.name === open);

  // the open tab stays in sight, also when the strip gets narrower
  useEffect(() => {
    const strip = tabs.current!.parentElement!;
    const observer = new ResizeObserver(() => {
      const tab = tabs.current?.querySelector("[aria-selected=true]")?.parentElement;
      if (tab) strip.scrollLeft = Math.max(Math.min(strip.scrollLeft, tab.offsetLeft), tab.offsetLeft + tab.offsetWidth - strip.clientWidth);
    });
    observer.observe(strip);
    return () => observer.disconnect();
  }, [open]);

  const show = (name: string) => {
    if (name === open) return;
    const by = Math.sign(sorted.indexOf(name) - at);
    setOwn(name);
    onValueChange?.(name);
    if (!reduce && code.current) slide(code.current, { x: [by * 28, 0], opacity: [0.2, 1] }, { type: "spring", stiffness: 380, damping: 34 });
  };
  const keys = (e: React.KeyboardEvent, name: string) => {
    const i = sorted.indexOf(name);
    const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? sorted.length - 1 : -1;
    if (e.key === "Delete" && onClose) onClose(name);
    else if (to < 0 || !sorted[to] || to === i) return;
    else if (e.altKey) onOrderChange?.(sorted.with(i, sorted[to]).with(to, name));
    else {
      show(sorted[to]);
      tabs.current?.querySelectorAll<HTMLElement>("[role=tab]")[to]?.focus();
    }
    e.preventDefault();
  };
  /** Names can have spaces, which an id cannot. */
  const tabId = (name: string) => `${id}-${encodeURIComponent(name)}`;

  const flat = variant === "default";
  const pill = variant === "pill";
  const gooey = variant === "gooey";
  return (
    <div
      style={tint(color)}
      className={cn("flex h-80 w-full min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-muted text-sm text-foreground", className)}
    >
      {/* the tabs scroll as one with what they melt into, which goes on below the actions */}
      <div className={cn("relative flex shrink-0 items-center", gooey && "after:absolute after:inset-x-0 after:bottom-0 after:h-1 after:bg-card")}>
      <div className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none]">
      <Reorder.Group
        ref={tabs}
        as="div"
        axis="x"
        values={sorted}
        onReorder={(next) => onOrderChange?.(next)}
        role="tablist"
        aria-label="Open files"
        className={cn("relative flex w-max min-w-full overflow-clip", flat ? "h-9" : "h-11 gap-1 px-5.5 pt-1.5", pill && "px-1.5 pb-1.5")}
      >
        <Glide
          on={dragged ? null : open}
          gooey={gooey && !reduce}
          watch={files.map((f) => `${f.name}\t${f.label}`).join("\n")}
          className={cn(
            "bg-card",
            flat && "border-x border-border before:absolute before:inset-x-0 before:top-0 before:h-0.5 before:bg-(--tint,var(--foreground))",
            variant === "notch" && ["top-1.5 rounded-t-xl", ears],
            pill && "inset-y-1.5 rounded-xl shadow-md shadow-black/20",
            gooey && "top-1.5 -bottom-1 rounded-xl",
          )}
        >
          {gooey && <span className="absolute inset-x-0 -bottom-3 h-3.5 bg-card" />}
        </Glide>
        <AnimatePresence initial={false} mode="popLayout">
          {sorted.map((name) => {
            const f = files.find((other) => other.name === name)!;
            const on = name === open;
            const { unsaved: changed, label = name.split("/").pop() } = f;
            return (
              <Reorder.Item
                key={name}
                as="div"
                value={name}
                role="presentation"
                title={f.title}
                data-glide={name}
                initial={reduce ? false : { opacity: 0, y: 14, scale: 0.9 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, scale: reduce ? 1 : 0.8, transition: { duration: reduce ? 0 : 0.14 } }}
                transition={reduce ? still : spring}
                whileDrag={{ zIndex: 10 }}
                onDragStart={() => {
                  setDragged(name);
                  show(name);
                }}
                onDragEnd={() => setDragged(undefined)}
                onAuxClick={(e) => e.button === 1 && onClose?.(name)}
                className={cn("group/tab relative flex shrink-0 items-center rounded-lg transition-colors", on ? "text-card-foreground" : "text-muted-foreground hover:text-foreground", dragged === name && "bg-card shadow-lg shadow-black/30")}
              >
                <button
                  type="button"
                  role="tab"
                  id={tabId(name)}
                  aria-selected={on}
                  aria-controls={`${id}-code`}
                  aria-label={changed ? `${label}, unsaved` : label}
                  tabIndex={on ? 0 : -1}
                  onClick={() => show(name)}
                  onKeyDown={(e) => keys(e, name)}
                  className={cn("flex h-full cursor-pointer items-center gap-2 rounded-lg pl-3 whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&_svg]:size-4", onClose ? "pr-1" : "pr-3")}
                >
                  {f.icon ?? <FileIcon name={name} />}
                  {label}
                  {!onClose && changed && <span aria-hidden className="size-2 rounded-full bg-current" />}
                </button>
                {onClose && (
                  <button type="button" tabIndex={-1} aria-label={`Close ${label}`} onClick={() => onClose(name)} className="mr-1.5 grid size-6 cursor-pointer place-items-center rounded-md outline-none hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring">
                    {/* the dot of an unsaved file turns into the cross under the pointer */}
                    <span aria-hidden className={cn("col-start-1 row-start-1 size-2 rounded-full bg-current transition-transform duration-200 group-hover/tab:scale-0 motion-reduce:transition-none", !changed && "scale-0")} />
                    <X aria-hidden className={cn("col-start-1 row-start-1 size-3.5 transition duration-200 group-hover/tab:scale-100 group-hover/tab:rotate-0 group-hover/tab:opacity-100 motion-reduce:transition-none", changed ? "scale-0 -rotate-90" : on ? "opacity-70" : "opacity-0 pointer-coarse:opacity-70")} />
                  </button>
                )}
              </Reorder.Item>
            );
          })}
        </AnimatePresence>
      </Reorder.Group>
      </div>
      {actions}
      </div>
      <div
        id={`${id}-code`}
        role="tabpanel"
        aria-labelledby={file && tabId(file.name)}
        className={cn("relative min-h-0 flex-1 overflow-hidden bg-card", variant === "notch" && "rounded-t-xl", pill && "mx-1.5 mb-1.5 rounded-xl")}
      >
        {file ? (
          <div ref={code} className="absolute inset-0">{children}</div>
        ) : (
          <div className="grid h-full place-items-center text-muted-foreground">{empty}</div>
        )}
      </div>
    </div>
  );
}
