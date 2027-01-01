import { Popover } from "radix-ui";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useLocale } from "@/i18n";
import { Icon } from "./ui/core";
import * as K from "./icons";

type Props<T extends string> = {
  items: readonly { id: T; name: string; mark: ReactNode }[];
  value: T;
  select: (id: T) => void;
  compact: boolean;
  disabled: boolean;
};

export function ProviderPicker<T extends string>({ items, value, select, compact, disabled }: Props<T>) {
  const t = useLocale();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const search = items.length >= 6;
  const selected = items.find((item) => item.id === value)!;
  const needle = query.trim().toLowerCase();
  const visible = !needle ? items : items.filter((item) => item.name.toLowerCase().includes(needle));
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const followCursor = useRef(false);
  const active = visible[cursor];

  function toggle(next: boolean) {
    setOpen(next);
    setQuery("");
    setCursor(items.indexOf(selected));
    followCursor.current = next;
  }
  function choose(id: T) {
    toggle(false);
    if (id !== value) select(id);
  }
  function reveal() {
    list.current?.querySelector<HTMLElement>("[data-current]")?.scrollIntoView({ block: "nearest" });
  }
  useLayoutEffect(() => {
    if (open && followCursor.current) reveal();
  }, [open, cursor, query]);

  function navigate(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const count = visible.length;
    if (event.key === "Tab") {
      toggle(false);
      return;
    }
    if (!count) return;
    const key = event.key;
    followCursor.current = true;
    if (key === "ArrowDown" || key === "ArrowUp") {
      setCursor((cursor + (key === "ArrowDown" ? 1 : -1) + count) % count);
    } else if (!search && (key === "Home" || key === "End")) {
      setCursor(key === "Home" ? 0 : count - 1);
    } else if (key === "Enter" || (!search && key === " ")) {
      if (active) choose(active.id);
    } else if (!search && key.length === 1) {
      const index = visible.findIndex((item) => item.name.toLowerCase().startsWith(key.toLowerCase()));
      if (index >= 0) setCursor(index);
    } else return;
    event.preventDefault();
  }

  return (
    <Popover.Root open={open} onOpenChange={toggle}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="workspace-trigger"
          data-compact={compact}
          aria-label={t.providers + " · " + selected.name}
          title={compact ? selected.name : undefined}
          disabled={disabled}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              toggle(true);
            }
          }}
        >
          {selected.mark}
          <strong>{selected.name}</strong>
          <Icon icon={K.ChevronDown} size={14} trigger="none" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side={compact ? "right" : "bottom"}
          sideOffset={compact ? 6 : -1}
          align="start"
          collisionPadding={8}
          className="workspace-options"
          data-compact={compact}
          aria-label={t.providers}
          onKeyDown={navigate}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (input.current ?? list.current)?.focus({ preventScroll: true });
            reveal();
          }}
        >
          {search && (
            <label className="provider-search">
              <Icon icon={K.Search} size={14} trigger="none" />
              <input
                ref={input}
                role="combobox"
                aria-label={t.findProvider}
                aria-autocomplete="list"
                aria-expanded="true"
                aria-controls={listId}
                aria-activedescendant={active ? listId + cursor : undefined}
                placeholder={t.findProvider}
                value={query}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  followCursor.current = true;
                  setQuery(e.target.value);
                  setCursor(0);
                }}
              />
            </label>
          )}
          <div
            className="provider-list"
            ref={list}
            id={listId}
            role="listbox"
            aria-label={t.providers}
            tabIndex={search ? -1 : 0}
            aria-activedescendant={!search && active ? listId + cursor : undefined}
          >
            {active && (
              <div
                aria-hidden="true"
                className="provider-hover"
                style={{ transform: "translateY(" + 100 * cursor + "%)" }}
              />
            )}
            {visible.map(({ id, mark, name }, index) => (
              <div
                className="provider-option"
                role="option"
                key={id}
                id={listId + index}
                aria-selected={id === value}
                data-current={index === cursor || undefined}
                onPointerMove={(event) => {
                  if (event.pointerType === "touch") return;
                  followCursor.current = false;
                  setCursor(index);
                }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(id)}
              >
                {mark}
                <span className="provider-name" title={name}>
                  {name}
                </span>
                {value === id && <Icon icon={K.Check} size={14} trigger="none" />}
              </div>
            ))}
          </div>
          {!visible.length && (
            <div role="status" className="provider-empty">
              {t.noProviders}
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
