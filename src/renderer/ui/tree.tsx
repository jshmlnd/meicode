// zjkm Tree · https://ui.zjkm.tech/docs/components/tree
// MIT + Commons Clause (source-available, no resale) · https://ui.zjkm.tech/license

// Changed for meicode: expansion is controlled, rows can be dragged and take an icon, extra content and a context menu.

import { type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode, useRef, useState } from "react";

export interface TreeNode {
  id: string;
  name: string;
  children?: TreeNode[]; // present (even empty) for a folder
}

export interface TreeProps {
  nodes: TreeNode[];
  label: string; // accessible name for the tree
  selected?: string; // controlled selected id
  defaultSelected?: string;
  onSelect?: (node: TreeNode) => void;
  expanded: ReadonlySet<string>; // ids of open folders
  onToggle: (id: string, open: boolean) => void;
  onContextMenu?: (node: TreeNode, e: MouseEvent) => void;
  onKey?: (node: TreeNode, e: KeyboardEvent) => void;
  onDropInto?: (dragged: string, node: TreeNode) => void;
  iconFor: (node: TreeNode, expanded: boolean) => string; // image URL
  renderName?: (node: TreeNode) => ReactNode;
  className?: string;
}

const css = `
.zjkm-tree { width: 100%; margin: 0; padding: 4px; list-style: none; font-size: 13px; }
.zjkm-tree ul { margin: 0; padding: 0; list-style: none; }
.zjkm-tree [role="treeitem"] { outline: none; }
.zjkm-tree__row {
  display: flex; align-items: center; gap: 6px; height: 24px; padding-right: 8px; padding-left: calc(4px + var(--depth) * 16px); border-radius: 4px;
  cursor: pointer; user-select: none; white-space: nowrap; position: relative;
}
.zjkm-tree__row:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
[role="treeitem"][aria-selected="true"] > .zjkm-tree__row { background: color-mix(in srgb, var(--accent) 16%, transparent); font-weight: 550; }
[role="treeitem"]:focus-visible > .zjkm-tree__row { outline: 2px solid var(--accent); outline-offset: -2px; }
.zjkm-tree__chev { display: grid; place-items: center; width: 16px; height: 16px; flex: none; opacity: 0.55; transition: transform 0.15s; }
[aria-expanded="true"] > .zjkm-tree__row .zjkm-tree__chev { transform: rotate(90deg); }
.zjkm-tree svg { width: 16px; height: 16px; flex: none; }
.zjkm-tree__icon { width: 16px; height: 16px; flex: none; }
.zjkm-tree__name { overflow: hidden; text-overflow: ellipsis; }
@media (prefers-reduced-motion: reduce) { .zjkm-tree__chev { transition: none; } }
`;

const svg = (paths: string[], className?: string) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    {paths.map((d) => (
      <path key={d} d={d} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />
    ))}
  </svg>
);
interface Visible {
  node: TreeNode;
  parent?: string;
}

/**
 * A file-explorer style tree following the ARIA tree pattern: Up and Down move, Right opens a folder or steps into it,
 * Left closes it or steps out, Home and End jump, and Enter or Space selects.
 */
export function Tree({ nodes, label, selected, defaultSelected, onSelect, expanded: open, onToggle, onContextMenu, onKey, onDropInto, iconFor, renderName, className }: TreeProps) {
  const [own, setOwn] = useState(defaultSelected);
  const current = selected ?? own;
  const [focus, setFocus] = useState<string | undefined>(undefined);
  const items = useRef(new Map<string, HTMLLIElement>());

  // The rows a keyboard user can reach right now, in order.
  const visible: Visible[] = [];
  const walk = (list: TreeNode[], parent?: string) => {
    for (const node of list) {
      visible.push({ node, parent });
      if (node.children && open.has(node.id)) walk(node.children, node.id);
    }
  };
  walk(nodes);
  const focusId = [focus, current].find((id) => id !== undefined && visible.some((v) => v.node.id === id)) ?? visible[0]?.node.id;

  const toggle = (id: string, to?: boolean) => onToggle(id, to ?? !open.has(id));
  const select = (node: TreeNode) => {
    setOwn(node.id);
    onSelect?.(node);
  };
  const move = (id: string | undefined) => {
    if (!id) return;
    setFocus(id);
    items.current.get(id)?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const i = visible.findIndex((v) => v.node.id === focusId);
    if (i < 0) return;
    const { node, parent } = visible[i]!;
    const isFolder = Boolean(node.children);
    switch (e.key) {
      case "ArrowDown":
        move(visible[i + 1]?.node.id);
        break;
      case "ArrowUp":
        move(visible[i - 1]?.node.id);
        break;
      case "Home":
        move(visible[0]?.node.id);
        break;
      case "End":
        move(visible.at(-1)?.node.id);
        break;
      case "ArrowRight":
        if (isFolder && !open.has(node.id)) toggle(node.id, true);
        else if (isFolder && node.children?.length) move(node.children[0]!.id);
        break;
      case "ArrowLeft":
        if (isFolder && open.has(node.id)) toggle(node.id, false);
        else move(parent);
        break;
      case "Enter":
      case " ":
        if (isFolder) toggle(node.id);
        select(node);
        break;
      default:
        onKey?.(node, e);
        return;
    }
    e.preventDefault();
  };

  const render = (list: TreeNode[], depth: number) =>
    list.map((node) => {
      const isFolder = Boolean(node.children);
      const expanded = isFolder ? open.has(node.id) : undefined;
      return (
        <li
          key={node.id}
          ref={(el) => {
            if (el) items.current.set(node.id, el);
            else items.current.delete(node.id);
          }}
          role="treeitem"
          aria-expanded={expanded}
          aria-selected={node.id === current}
          tabIndex={node.id === focusId ? 0 : -1}
          onFocus={(e) => {
            if (e.target === e.currentTarget) setFocus(node.id);
          }}
        >
          <div
            className="zjkm-tree__row"
            style={{ "--depth": depth } as CSSProperties}
            draggable={Boolean(onDropInto)}
            onDragStart={(e) => e.dataTransfer.setData("text/x-tree-id", node.id)}
            onDragOver={(e) => {
              if (onDropInto && e.dataTransfer.types.includes("text/x-tree-id")) e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onDropInto?.(e.dataTransfer.getData("text/x-tree-id"), node);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              move(node.id);
              onContextMenu?.(node, e);
            }}
            onClick={() => {
              if (isFolder) toggle(node.id);
              select(node);
              move(node.id);
            }}
          >
            <span className="zjkm-tree__chev">{isFolder && svg(["M9.00005 6C9.00005 6 15 10.4189 15 12C15 13.5812 9 18 9 18"])}</span>
            <img className="zjkm-tree__icon" src={iconFor(node, Boolean(expanded))} alt="" draggable={false} />
            {renderName?.(node) ?? <span className="zjkm-tree__name">{node.name}</span>}
          </div>
          {isFolder && expanded && node.children!.length > 0 && <ul role="group">{render(node.children!, depth + 1)}</ul>}
        </li>
      );
    });

  return (
    <ul role="tree" aria-label={label} className={className ? `zjkm-tree ${className}` : "zjkm-tree"} onKeyDown={onKeyDown}>
      <style href="zjkm-tree" precedence="default">{css}</style>
      {render(nodes, 0)}
    </ul>
  );
}
