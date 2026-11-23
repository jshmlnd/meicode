// zjkm Tree · https://ui.zjkm.tech/docs/components/tree
// MIT + Commons Clause (source-available, no resale) · https://ui.zjkm.tech/license

// Changed for meicode: expansion is controlled, rows can be dragged and take extra content and a context menu.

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
[role="treeitem"][aria-selected="true"] > .zjkm-tree__row { background: color-mix(in srgb, #6366f1 16%, transparent); font-weight: 550; }
[role="treeitem"]:focus-visible > .zjkm-tree__row { outline: 2px solid #6366f1; outline-offset: -2px; }
.zjkm-tree__chev { display: grid; place-items: center; width: 16px; height: 16px; flex: none; opacity: 0.55; transition: transform 0.15s; }
[aria-expanded="true"] > .zjkm-tree__row .zjkm-tree__chev { transform: rotate(90deg); }
.zjkm-tree svg { width: 16px; height: 16px; flex: none; }
.zjkm-tree__icon { opacity: 0.75; }
[aria-expanded] > .zjkm-tree__row .zjkm-tree__icon { color: #6366f1; opacity: 1; }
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
const folderIcon = ["M13.6656 6.49446H16C18.8284 6.49446 20.2426 6.49446 21.1213 7.37314C22 8.25182 22 9.66603 22 12.4945V14.5C22 17.3284 22 18.7426 21.1213 19.6213C20.2426 20.5 18.8284 20.5 16 20.5H8C5.17157 20.5 3.75736 20.5 2.87868 19.6213C2 18.7426 2 17.3284 2 14.5V8.99183C2 6.65409 2 5.48521 2.61604 4.67881C2.7778 4.46706 2.96706 4.2778 3.17881 4.11604C3.98521 3.5 5.15409 3.5 7.49183 3.5C8.16633 3.5 8.50358 3.5 8.81392 3.60442C8.8976 3.63257 8.97932 3.66623 9.05854 3.70518C9.35239 3.84965 9.59179 4.08719 10.0706 4.56227L10.8483 5.33389C11.4254 5.9066 11.714 6.19295 12.08 6.3437C12.446 6.49446 12.8525 6.49446 13.6656 6.49446Z"];
const fileIcon = [
  "M8 7L16 7",
  "M8 11L12 11",
  "M13 21.5V21C13 18.1716 13 16.7574 13.8787 15.8787C14.7574 15 16.1716 15 19 15H19.5M20 13.3431V10C20 6.22876 20 4.34315 18.8284 3.17157C17.6569 2 15.7712 2 12 2C8.22877 2 6.34315 2 5.17157 3.17157C4 4.34314 4 6.22876 4 10L4 14.5442C4 17.7892 4 19.4117 4.88607 20.5107C5.06508 20.7327 5.26731 20.9349 5.48933 21.1139C6.58831 22 8.21082 22 11.4558 22C12.1614 22 12.5141 22 12.8372 21.886C12.9044 21.8623 12.9702 21.835 13.0345 21.8043C13.3436 21.6564 13.593 21.407 14.0919 20.9081L18.8284 16.1716C19.4065 15.5935 19.6955 15.3045 19.8478 14.9369C20 14.5694 20 14.1606 20 13.3431Z",
];

interface Visible {
  node: TreeNode;
  parent?: string;
}

/**
 * A file-explorer style tree following the ARIA tree pattern: Up and Down move, Right opens a folder or steps into it,
 * Left closes it or steps out, Home and End jump, and Enter or Space selects.
 */
export function Tree({ nodes, label, selected, defaultSelected, onSelect, expanded: open, onToggle, onContextMenu, onKey, onDropInto, renderName, className }: TreeProps) {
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
            {svg(isFolder ? folderIcon : fileIcon, "zjkm-tree__icon")}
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
