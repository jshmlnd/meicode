// @ts-nocheck: MeiUI is written without noUncheckedIndexedAccess.
// Changed for meicode: its owner opens the folders, so they can load late. Rows can be dragged into folders, take
// something else in place of their name, such as an input, report other keys and right clicks, and work inside a Peek. A row only draws again
// when it changes, and a long tree does not animate.
"use client";

import { ChevronRight, Folder, FolderOpen } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { memo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { FileIcon } from "@/components/file-icon";
import { Glide, litFill, litInk } from "@/components/glide";
import { useReducedMotion } from "@/components/use-reduced-motion";
import { tint } from "@/components/tint";

/**
 * default: folders unfold and the mark stretches over to the next row.
 * lines: lines draw themselves from a folder to what is in it.
 * cascade: rows tumble down one after the other.
 * gooey: a liquid mark that leaves a drop behind.
 */
export type FileTreeVariant = "default" | "lines" | "cascade" | "gooey";
export type FileTreeStatus = "added" | "modified" | "deleted";
export type FileTreeNode = {
  /** Differs for every node, such as its path. */
  id: string;
  name: string;
  /** Makes it a folder, also when empty. */
  children?: FileTreeNode[];
  /** Instead of the one for its file type. */
  icon?: React.ReactNode;
  /** Colors the name and shows its letter: A, M or D. */
  status?: FileTreeStatus;
  /** Shown in place of the name, such as an input to change it. */
  content?: React.ReactNode;
};

export type FileTreeProps = {
  nodes: FileTreeNode[];
  /** What the tree holds, read by screen readers. */
  label?: string;
  /** The selected node's id. */
  value?: string;
  defaultValue?: string;
  /** Gets the node that was clicked, or chosen with Enter. */
  onValueChange?: (id: string, node: FileTreeNode) => void;
  /** Ids of the open folders. */
  open: ReadonlySet<string>;
  onOpenChange: (id: string, open: boolean) => void;
  /** Gets the keys the tree has no use for. */
  onKey?: (node: FileTreeNode, e: React.KeyboardEvent) => void;
  onContextMenu?: (node: FileTreeNode) => void;
  /** Makes the rows draggable. Gets the id of the dragged one and the node it was dropped on. */
  onDropInto?: (dragged: string, node: FileTreeNode) => void;
  variant?: FileTreeVariant;
  /** Any CSS color for the selected row. Its text turns black or white to suit. */
  color?: string;
  className?: string;
};
type Row = { node: FileTreeNode; parent?: string; level: number; place: number; of: number };

const DRAGGED = "text/x-tree-id";
const ROW = 30;
const STEP = 16;
/** With more rows than this, moving them all at once stutters. */
const MANY = 200;
const spring = { type: "spring" as const, stiffness: 420, damping: 34 };
const still = { duration: 0 };
const statuses = { added: ["A", "text-emerald-600 dark:text-emerald-400"], modified: ["M", "text-amber-600 dark:text-amber-400"], deleted: ["D", "text-destructive line-through"] };

type RowProps = Row & {
  isOpen: boolean;
  on: boolean;
  /** Takes the Tab key. */
  stop: boolean;
  variant: FileTreeVariant;
  color?: string;
  still: boolean;
  draggable: boolean;
  /** What the tree does now. Stays the same object, so it draws no row again. */
  act: React.RefObject<Pick<FileTreeProps, "onContextMenu" | "onDropInto"> & { focus: (id: string) => void; choose: (node: FileTreeNode) => void }>;
};

const TreeRow = memo(function TreeRow({ node, parent, level, place, of, isOpen, on, stop, variant, color, still: reduce, draggable, act }: RowProps) {
  const folder = !!node.children;
  const [letter, ink] = node.status ? statuses[node.status] : [];
  const cascade = variant === "cascade" && !reduce;
  return (
    <motion.div
      role="treeitem"
      data-glide={node.id}
      data-peek={node.id}
      aria-level={level}
      aria-posinset={place}
      aria-setsize={of}
      aria-selected={on}
      aria-expanded={folder ? isOpen : undefined}
      aria-label={node.status ? `${node.name}, ${node.status}` : node.name}
      tabIndex={stop ? 0 : -1}
      onFocus={() => act.current.focus(node.id)}
      onContextMenu={(e) => {
        e.currentTarget.focus();
        act.current.onContextMenu?.(node);
      }}
      draggable={draggable}
      onDragStart={(e) => e.dataTransfer.setData(DRAGGED, node.id)}
      onDragOver={(e) => draggable && e.dataTransfer.types.includes(DRAGGED) && e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        act.current.onDropInto?.(e.dataTransfer.getData(DRAGGED), node);
      }}
      onClick={(e) => {
        e.currentTarget.focus();
        act.current.choose(node);
      }}
      initial={!reduce && { height: 0, opacity: 0, ...(cascade && { rotateX: -80 }) }}
      animate={{ height: ROW, opacity: 1, ...(cascade && { rotateX: 0 }) }}
      exit={{ height: 0, opacity: 0, transition: reduce ? still : { duration: 0.16 } }}
      transition={reduce ? still : { ...spring, ...(cascade && { rotateX: { type: "spring", stiffness: 260, damping: 16, delay: place * 0.045 }, opacity: { delay: place * 0.045 } }) }}
      style={{ paddingLeft: 8 + (level - 1) * STEP, ...(cascade && { transformOrigin: "50% 0%", transformPerspective: 500 }) }}
      className={cn("group/row relative flex w-full cursor-pointer items-center gap-1.5 overflow-hidden rounded-lg pr-2.5 whitespace-nowrap outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset", on ? ["focus-visible:ring-(--tint-ink,var(--ring))", litInk, litFill, "in-data-glided:bg-transparent"] : "text-foreground hover:bg-foreground/5")}
    >
      {variant === "lines" && Array.from({ length: level - 1 }, (_, depth) => {
        const last = depth === level - 2;
        return (
          <span key={depth} aria-hidden className="absolute inset-y-0 text-muted-foreground/45" style={{ left: 16 + depth * STEP }}>
            <motion.span initial={reduce ? false : { scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ ...spring, delay: place * 0.03 }} className={cn("absolute top-0 w-px origin-top bg-current", last && place === of ? "h-1/2" : "h-full")} />
            {last && <motion.span initial={reduce ? false : { scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ ...spring, delay: 0.08 + place * 0.03 }} className="absolute top-1/2 h-px w-2 origin-left bg-current" />}
          </span>
        );
      })}
      <motion.span aria-hidden initial={false} animate={{ rotate: isOpen ? 90 : 0 }} transition={reduce ? still : spring} className={cn("relative flex w-4 shrink-0 justify-center opacity-60 [&_svg]:size-3.5", !folder && "invisible", variant === "lines" && !folder && parent && "w-1.5")}>
        <ChevronRight />
      </motion.span>
      <span aria-hidden className="relative flex shrink-0 [&_svg]:size-4">
        {node.icon ?? (folder ? (
          <motion.span key={String(isOpen)} initial={reduce ? false : { scale: 0.7, rotate: -8 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 500, damping: 16 }} className="flex opacity-80">
            {isOpen ? <FolderOpen /> : <Folder />}
          </motion.span>
        ) : <FileIcon name={node.name} className={cn(on && color && "stroke-current")} />)}
      </span>
      {node.content ?? <span className={cn("relative truncate", !on && ink)}>{node.name}</span>}
      {letter && <span aria-hidden className={cn("relative ml-auto pl-2 text-xs font-semibold no-underline", !on && ink, "no-underline")}>{letter}</span>}
    </motion.div>
  );
});

/** Files and folders to look through. Arrow keys move and open, and typing jumps to a name. */
export function FileTree({ nodes, label = "Files", value, defaultValue, onValueChange, open, onOpenChange, onKey, onContextMenu, onDropInto, variant = "default", color, className }: FileTreeProps) {
  const reduce = useReducedMotion();
  const tree = useRef<HTMLDivElement>(null);
  const [own, setOwn] = useState(defaultValue);
  const [focus, setFocus] = useState<string>();
  const current = value ?? own;

  const rows: Row[] = [];
  const walk = (list: FileTreeNode[], level: number, parent?: string) =>
    list.forEach((node, i) => {
      rows.push({ node, parent, level, place: i + 1, of: list.length });
      if (node.children && open.has(node.id)) walk(node.children, level + 1, node.id);
    });
  walk(nodes, 1);
  const quiet = reduce || rows.length > MANY;
  const shown = (id?: string) => rows.some((row) => row.node.id === id);
  // one row takes the Tab key
  const stop = shown(focus) ? focus : shown(current) ? current : rows[0]?.node.id;

  const toggle = (id: string, to = !open.has(id)) => onOpenChange(id, to);
  const choose = (node: FileTreeNode) => {
    if (node.children) toggle(node.id);
    setOwn(node.id);
    onValueChange?.(node.id, node);
  };
  const act = useRef({});
  act.current = { focus: setFocus, choose, onContextMenu, onDropInto };
  const go = (id?: string) => [...tree.current!.querySelectorAll<HTMLElement>("[role=treeitem]")].find((el) => el.dataset.glide === id)?.focus();

  const keys = (e: React.KeyboardEvent) => {
    const at = rows.findIndex((row) => row.node.id === stop);
    if (at < 0 || e.ctrlKey || e.metaKey || e.altKey) return;
    const { node, parent } = rows[at];
    const isOpen = open.has(node.id);
    const next = rows[at + 1];
    if (e.key === "ArrowDown") go(next?.node.id);
    else if (e.key === "ArrowUp") go(rows[at - 1]?.node.id);
    else if (e.key === "Home") go(rows[0].node.id);
    else if (e.key === "End") go(rows[rows.length - 1].node.id);
    else if (e.key === "ArrowRight" && node.children) {
      if (!isOpen) toggle(node.id, true);
      else if (next?.parent === node.id) go(next.node.id);
    } else if (e.key === "ArrowLeft") {
      if (node.children && isOpen) toggle(node.id, false);
      else go(parent);
    } else if (e.key === "Enter" || e.key === " ") choose(node);
    else if (e.key.length === 1) {
      const from = [...rows.slice(at + 1), ...rows.slice(0, at)];
      go(from.find((row) => row.node.name.toLowerCase().startsWith(e.key.toLowerCase()))?.node.id);
    } else return onKey?.(node, e);
    e.preventDefault();
  };

  return (
    <div ref={tree} role="tree" aria-label={label} onKeyDown={keys} style={tint(color)} className={cn("relative w-full text-sm", className)}>
      {/* a new mark is at its row at once, instead of sliding past all the others */}
      <Glide key={quiet ? current : undefined} on={shown(current) ? current : null} axis="y" gooey={variant === "gooey" && !quiet} watch={rows.map((row) => row.node.id).join("\n")} className="rounded-lg" />
      {/* without presenceAffectsLayout={false}, it draws every row again each time */}
      <AnimatePresence initial={false} presenceAffectsLayout={false}>
        {rows.map((row) => (
          <TreeRow key={row.node.id} {...row} isOpen={!!row.node.children && open.has(row.node.id)} on={row.node.id === current} stop={row.node.id === stop} variant={variant} color={color} still={quiet} draggable={!!onDropInto} act={act} />
        ))}
      </AnimatePresence>
    </div>
  );
}
