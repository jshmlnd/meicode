// @ts-nocheck: MeiUI is written without noUncheckedIndexedAccess.
// Changed for meicode: a setting applies as soon as it is changed, so there is no save bar. Text applies with Enter or on
// leaving the field, once it is valid. The owner can pick the open section, and a section can be only its own content.
"use client";

import { AnimatePresence, motion } from "motion/react";
import { useId, useState } from "react";
import { cn } from "@/lib/utils";
import { card, focusRing, glass, spring, still, thinScroll } from "@/components/app-look";
import { fieldBox, menuLook, NumberField, Pick, Segments, Toggle, type Choice } from "@/components/fields";
import { Glide, litFill, litInk } from "@/components/glide";
import { useReducedMotion } from "@/components/use-reduced-motion";
import { sized, tint, type Size } from "@/components/tint";

/**
 * default: sections at the side, one at a time.
 * page: all sections below each other, with the side following along.
 * cards: all sections as cards, without a side.
 * gooey: a liquid mark behind the open section.
 * glass: a see-through panel.
 */
export type SettingsPanelVariant = "default" | "page" | "cards" | "gooey" | "glass";
export type SettingValue = string | number | boolean;
export type Setting = { name: string; label: string; description?: string; disabled?: boolean } & (
  | { type: "toggle" }
  | { type: "text"; placeholder?: string }
  | { type: "number"; min?: number; max?: number; step?: number; unit?: string }
  | { type: "select" | "segments"; options: Choice[] }
);
export type SettingsSection = { title: string; description?: string; icon?: React.ReactNode; settings?: Setting[]; /** Shown below its settings, such as a button that deletes the account. */ children?: React.ReactNode };

export type SettingsPanelProps = {
  sections: SettingsSection[];
  /** The saved values, by the names of the settings. */
  values: Record<string, SettingValue>;
  /** Gets a value as soon as it changed. Return a promise that ends once `values` has it, or once it was refused. */
  onChange: (name: string, value: SettingValue) => Promise<void>;
  /** The title of the open section. */
  value?: string;
  onValueChange?: (title: string) => void;
  /** Checks a value. The text it returns shows below the setting, which then does not change. */
  validate?: (name: string, value: SettingValue) => string | undefined;
  /** What it is, read by screen readers. */
  label?: string;
  /** How big the settings and letters are. */
  size?: Size;
  variant?: SettingsPanelVariant;
  /** Any CSS color for what is on, and the save button. */
  color?: string;
  className?: string;
};

/** The settings of an app, with a bar that comes up once something changed. */
export function SettingsPanel({ sections, values, onChange, value: open, onValueChange, validate, label = "Settings", variant = "default", size, color, className }: SettingsPanelProps) {
  const id = useId();
  const reduce = useReducedMotion();
  const [draft, setDraft] = useState<Record<string, SettingValue>>({});
  const [typed, setTyped] = useState<{ name: string; text: string }>();
  const [own, setOwn] = useState(sections[0]?.title);
  const picked = open ?? own;
  const setPicked = (title: string) => {
    setOwn(title);
    onValueChange?.(title);
  };
  const gooey = variant === "gooey";
  const cards = variant === "cards";
  const page = variant === "page";
  const move = reduce ? still : spring;
  const problems = Object.fromEntries(Object.entries(draft).map(([name, value]) => [name, value !== values[name] && validate?.(name, value)]).filter(([, problem]) => problem));
  const current = sections.find((section) => section.title === picked) ?? sections[0];

  const forget = (name: string, value: SettingValue) =>
    setDraft((now) => {
      const { [name]: held, ...rest } = now;
      return held === value ? rest : now;
    });
  /** The new value shows at once, also while it is being saved. */
  const apply = (name: string, value: SettingValue) => {
    setDraft((now) => ({ ...now, [name]: value }));
    // One that is still being saved must be followed by this one, even if nothing seems to change.
    if (value === values[name] && (!(name in draft) || problems[name])) return forget(name, value);
    if (!validate?.(name, value)) void onChange(name, value).finally(() => forget(name, value));
  };

  const done = (name: string, text: string) => {
    if (typed?.name !== name) return;
    setTyped(undefined);
    apply(name, text.trim());
  };

  const control = (setting: Setting) => {
    const value = draft[setting.name] ?? values[setting.name];
    const base = { label: setting.label, disabled: setting.disabled };
    const set = (next: SettingValue) => apply(setting.name, next);
    switch (setting.type) {
      case "toggle": return <Toggle {...base} on={!!value} onChange={set} />;
      case "number": return <NumberField {...base} value={Number(value ?? 0)} onChange={set} min={setting.min} max={setting.max} step={setting.step} unit={setting.unit} className="w-28" />;
      case "segments": return <Segments {...base} value={String(value ?? "")} onChange={set} options={setting.options} gooey={gooey} />;
      case "select": return <Pick {...base} value={String(value ?? "")} onChange={set} options={setting.options} look={menuLook(variant)} color={color} size={size} className="w-44" />;
      default: return <input aria-label={setting.label} aria-invalid={!!problems[setting.name] || undefined} aria-describedby={problems[setting.name] ? `${id}-${setting.name}` : undefined} disabled={base.disabled} placeholder={setting.placeholder} value={typed?.name === setting.name ? typed.text : String(value ?? "")} onChange={(e) => setTyped({ name: setting.name, text: e.target.value })} onBlur={(e) => done(setting.name, e.target.value)} onKeyDown={(e) => e.key === "Enter" && done(setting.name, e.currentTarget.value)} className={cn(fieldBox, "h-9 w-56 max-w-full disabled:opacity-50 max-sm:w-full", problems[setting.name] && "border-destructive", focusRing)} />;
    }
  };
  const body = (section: SettingsSection) => (
    <>
      <h3 className="text-base font-semibold tracking-tight">{section.title}</h3>
      {section.description && <p className="mt-0.5 text-pretty text-muted-foreground">{section.description}</p>}
      {section.settings && <div className="mt-2 divide-y divide-border">
        {section.settings.map((setting) => (
          <div key={setting.name} className={cn("flex items-center justify-between gap-x-6 gap-y-2 py-3.5", setting.type !== "toggle" && "max-sm:flex-col max-sm:items-stretch")}>
            <div className="min-w-0">
              <p aria-hidden className="flex items-center gap-2 font-medium">
                {setting.label}
              </p>
              {setting.description && <p className="text-pretty text-muted-foreground">{setting.description}</p>}
              {problems[setting.name] && <motion.p id={`${id}-${setting.name}`} role="alert" initial={reduce ? false : { x: -6 }} animate={{ x: 0 }} transition={{ type: "spring", stiffness: 700, damping: 10 }} className="text-destructive">{problems[setting.name]}</motion.p>}
            </div>
            <div className="flex shrink-0 max-sm:shrink">{control(setting)}</div>
          </div>
        ))}
      </div>}
      {section.children && <div className="mt-3">{section.children}</div>}
    </>
  );

  return (
    <section aria-label={label} style={{ ...tint(color), ...sized(size) }} className={cn("relative flex w-full min-w-0 overflow-hidden text-sm max-sm:flex-col", cards ? "rounded-2xl" : ["rounded-2xl", variant === "glass" ? glass : card], className)}>
      {!cards && (
        <nav aria-label="Sections" className="shrink-0 border-border p-2 max-sm:overflow-x-auto max-sm:border-b max-sm:[scrollbar-width:none] sm:w-52 sm:border-r">
          <div className="relative flex gap-0.5 max-sm:hidden sm:flex-col">
            <Glide on={current?.title} axis="y" gooey={gooey && !reduce} className={gooey ? "rounded-full" : "rounded-lg"} />
            {sections.map((section) => tab(section, true))}
          </div>
          <div className="flex w-max gap-0.5 sm:hidden">{sections.map((section) => tab(section, false))}</div>
        </nav>
      )}
      <div
        id={`${id}-body`}
        tabIndex={page || cards ? 0 : undefined}
        onScroll={(e) => {
          if (!page) return;
          const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
          const parts = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-section]")];
          const at = scrollTop + clientHeight >= scrollHeight - 4 ? parts.at(-1) : parts.findLast((part) => part.offsetTop <= scrollTop + clientHeight * 0.3);
          if (at) setPicked(at.dataset.section!);
        }}
        className={cn("relative min-h-0 min-w-0 flex-1 overflow-y-auto outline-none", cards ? "space-y-3" : "p-5", thinScroll)}
      >
        {page || cards ? sections.map((section) => <div key={section.title} data-section={section.title} className={cn(cards ? [card, "rounded-2xl p-5"] : "pb-8 last:pb-2")}>{body(section)}</div>) : (
          <AnimatePresence initial={false} mode="popLayout">
            {current && <motion.div key={current.title} initial={reduce ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: reduce ? 0 : -10, transition: { duration: reduce ? 0 : 0.1 } }} transition={move}>{body(current)}</motion.div>}
          </AnimatePresence>
        )}
      </div>
    </section>
  );

  function tab(section: SettingsSection, side: boolean) {
    const on = section === current;
    return (
      <button
        key={section.title}
        type="button"
        data-glide={side ? section.title : undefined}
        aria-current={on || undefined}
        onClick={() => {
          setPicked(section.title);
          if (page) document.getElementById(`${id}-body`)?.querySelector(`[data-section="${CSS.escape(section.title)}"]`)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
        }}
        className={cn("relative flex h-9 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-left font-medium whitespace-nowrap transition-colors [&_svg]:size-4 [&_svg]:shrink-0", gooey && "rounded-full px-3.5", on ? [litInk, litFill, side && "in-data-glided:bg-transparent"] : "text-muted-foreground hover:text-foreground", focusRing)}
      >
        {section.icon && <span aria-hidden className="flex">{section.icon}</span>}
        <span className="truncate">{section.title}</span>
      </button>
    );
  }
}
