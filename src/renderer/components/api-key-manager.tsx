// @ts-nocheck: MeiUI is written without noUncheckedIndexedAccess.
// Changed for meicode: it keeps keys that were made elsewhere, one for each provider. A key is pasted, sent off to be
// encrypted, and never comes back, so there is no new key to show.
"use client";

import { KeyRound, LoaderCircle, Plus, Trash2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { accent, bouncy, boxOf, button, card, focusRing, iconButton, quiet, spring, still, thinScroll } from "@/components/app-look";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { fieldBox, menuLook, Pick, type Choice } from "@/components/fields";
import { Fold } from "@/components/fold";
import { useReducedMotion } from "@/components/use-reduced-motion";
import { sized, tint, type Size } from "@/components/tint";

/**
 * default: a table.
 * cards: every key is a card.
 * compact: one short line for each key.
 * gooey: the same, with a liquid menu.
 * glass: a see-through card.
 */
export type ApiKeyManagerVariant = "default" | "cards" | "compact" | "gooey" | "glass";
export type ApiKey = {
  id: string;
  name: string;
  /** The few letters that may be shown, such as "sk_live_…4f2a". Never send the whole key to the page. */
  hint: string;
  /** In your own words, such as "3 May". */
  created?: string;
  /** When it was last used, in your own words. */
  used?: string;
  /** One of the scopes. */
  scope?: string;
};

export type ApiKeyManagerProps = {
  keys: ApiKey[];
  /** Who a key can be for. The ids of `keys` are among their values. */
  providers: Choice[];
  /** Keeps a key, in place of the one its provider had. An error thrown in it is shown. */
  onSave: (provider: string, key: string) => Promise<void>;
  /** Deletes a key. It asks first. Return a promise to keep the question open until that is done. */
  onRevoke?: (id: string) => unknown;
  /** What a key can do, to pick from. */
  scopes?: Choice[];
  title?: string;
  /** How big the rows, buttons and letters are. */
  size?: Size;
  variant?: ApiKeyManagerVariant;
  /** Any CSS color for the button and the new key. */
  color?: string;
  className?: string;
};

/** Makes keys for an API, shows each one once, and takes them back. */
export function ApiKeyManager({ keys, providers, onSave, onRevoke, scopes, title = "API keys", variant = "default", size, color, className }: ApiKeyManagerProps) {
  const reduce = useReducedMotion();
  const [making, setMaking] = useState(false);
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<string>();
  const provider = picked ?? (providers.find(({ value }) => !keys.some((key) => key.id === value)) ?? providers[0])?.value;
  const name = providers.find(({ value }) => value === provider)?.label;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [doomed, setDoomed] = useState<ApiKey | null>(null);
  const [asking, setAsking] = useState(false);
  const move = reduce ? still : spring;
  const cards = variant === "cards";
  const compact = variant === "compact";
  const make = async () => {
    if (busy || !provider || !text.trim()) return;
    setBusy(true);
    setError("");
    try {
      await onSave(provider, text.trim());
      setMaking(false);
      setText("");
      setPicked(undefined);
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? reason.message : "The key could not be saved");
    }
    setBusy(false);
  };
  const scopeOf = (key: ApiKey) => key.scope && <span className="rounded-md bg-foreground/8 px-1.5 text-xs leading-5 whitespace-nowrap">{scopes?.find((one) => one.value === key.scope)?.label ?? key.scope}</span>;
  const bin = (key: ApiKey) => onRevoke && <button type="button" aria-label={`Delete ${key.name}`} title="Delete" onClick={() => { setDoomed(key); setAsking(true); }} className={cn(iconButton, "hover:bg-red-500/15 hover:text-red-600 dark:hover:text-red-400")}><Trash2 /></button>;
  const enter = { layout: reduce ? (false as const) : ("position" as const), initial: reduce ? { opacity: 0 } : { opacity: 0, y: -14 }, animate: { opacity: 1, y: 0, filter: "blur(0px)" }, exit: reduce ? { opacity: 0, transition: still } : { opacity: 0, x: 40, filter: "blur(6px)", transition: { duration: 0.25 } }, transition: move };

  return (
    <section aria-label={title} style={{ ...tint(color), ...sized(size) }} className={cn("@container w-full min-w-0 text-sm", cards ? "space-y-3" : [boxOf(variant), "overflow-hidden"], className)}>
      <header className={cn("flex items-center gap-3", !cards && "px-4 py-3")}>
        <h3 className="mr-auto font-medium">{title}</h3>
        {<button type="button" aria-expanded={making} onClick={() => { setMaking(!making); setText(""); setError(""); }} className={cn(button, making ? quiet : accent, "h-8 px-3")}><motion.span aria-hidden initial={false} animate={{ rotate: making ? 135 : 0 }} transition={reduce ? still : bouncy} className="flex"><Plus /></motion.span>{making ? "Close" : "Add key"}</button>}
      </header>
      <Fold open={making}>
        <form onSubmit={(e) => { e.preventDefault(); make(); }} className={cn("flex flex-wrap items-center gap-2 p-1", !cards && "px-4 pt-1 pb-3.5")}>
          <Pick label="Provider" value={provider} onChange={setPicked} options={providers} look={menuLook(variant)} color={color} size={size} className="h-9 w-36" />
          <input type="password" autoComplete="off" spellCheck={false} aria-label={`${name} key`} placeholder="Paste a key" value={text} onChange={(e) => { setText(e.target.value); setError(""); }} className={cn(fieldBox, "h-9 min-w-40 flex-1", focusRing)} />
          <button type="submit" disabled={busy || !text.trim()} aria-busy={busy} className={cn(button, accent)}>{busy ? <LoaderCircle aria-hidden className="animate-spin" /> : <KeyRound aria-hidden />}Save</button>
        </form>
      </Fold>
      {error && <p role="alert" className={cn("text-destructive", !cards && "px-4 pb-3")}>{error}</p>}
      {!keys.length ? <p className={cn("py-10 text-center text-muted-foreground", cards ? "rounded-2xl border border-dashed border-border" : "border-t border-border")}>No keys yet</p> : cards || compact ? (
        <ul className={cn(cards ? "grid gap-3 @xl:grid-cols-2" : "divide-y divide-border border-t border-border")}>
          <AnimatePresence initial={false} mode="popLayout">
            {keys.map((key) => (
              <motion.li key={key.id} role="listitem" {...enter} className={cn("min-w-0", cards ? cn(card, "space-y-3 rounded-2xl p-4") : "flex h-11 items-center gap-3 pr-2 pl-4")}>
                {cards ? <>
                  <div className="flex items-center gap-2.5"><span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg bg-foreground/8 text-muted-foreground"><KeyRound className="size-4" /></span><span className="mr-auto min-w-0 truncate font-medium">{key.name}</span>{bin(key)}</div>
                  <div className="flex items-center gap-2"><code className="mr-auto truncate font-mono text-xs text-muted-foreground">{key.hint}</code>{scopeOf(key)}</div>
                  <p className="text-xs text-muted-foreground">{key.used ? `Used ${key.used}` : "Never used"}{key.created && ` · made ${key.created}`}</p>
                </> : <><span className="min-w-0 truncate font-medium">{key.name}</span><code className="mr-auto truncate font-mono text-xs text-muted-foreground">{key.hint}</code>{key.used && <span className="text-xs whitespace-nowrap text-muted-foreground @max-md:hidden">{key.used}</span>}{bin(key)}</>}
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      ) : (
        <div className={cn("relative overflow-x-auto border-t border-border", thinScroll)}>
          <table className="w-full text-left">
            <thead className="text-xs text-muted-foreground"><tr>{["Name", "Key", ...(scopes ? ["It can"] : []), "Made", "Last used"].map((head) => <th key={head} scope="col" className="px-4 py-2.5 font-medium whitespace-nowrap">{head}</th>)}<th className="w-10"><span className="sr-only">Delete</span></th></tr></thead>
            <tbody>
              <AnimatePresence initial={false}>
                {keys.map((key) => <motion.tr key={key.id} {...enter} className="border-t border-border whitespace-nowrap hover:bg-foreground/3"><td className="px-4 py-2.5 font-medium">{key.name}</td><td className="px-4 font-mono text-xs text-muted-foreground">{key.hint}</td>{scopes && <td className="px-4">{scopeOf(key)}</td>}<td className="px-4 text-muted-foreground">{key.created}</td><td className="px-4 text-muted-foreground">{key.used ?? "Never"}</td><td className="pr-2">{bin(key)}</td></motion.tr>)}
              </AnimatePresence>
            </tbody>
          </table>
        </div>
      )}
      {onRevoke && <ConfirmDialog open={asking} onOpenChange={setAsking} danger title={`Delete ${doomed?.name ?? "this key"}?`} description="The AI cannot use it any more. To use it again, paste it again." confirmLabel="Delete the key" cancelLabel="Keep it" onConfirm={() => doomed && onRevoke(doomed.id)} variant={variant === "gooey" || variant === "glass" ? variant : "default"} size={size} />}
    </section>
  );
}
