"use client";

import { ArrowLeft, Check, ChevronRight, Search } from "lucide-react";
import { type KeyboardEvent, type ReactNode, type Ref, useLayoutEffect, useRef } from "react";
import { cn } from "@/shared/ui/utils";

export const composerPickerSurfaceClass = "composer-picker-enter group/composer-picker absolute bottom-full inset-x-2 z-40 mb-2 min-w-0 max-w-[34rem] max-h-[min(24rem,45dvh)] flex flex-col overflow-hidden rounded-xl border border-border bg-popover p-1.5 text-sm text-popover-foreground shadow-lg";
export const pickerOptionId = (prefix: string, index: number) => prefix + "-option-" + index;

export function PickerFrame({ id, optionIdPrefix = id, rootRef, inputRef, query, index, count, label, title, scope,
  loading, onBack, backLabel = "All categories", onQuery, onKeyDown, numeric, children, footer, status }: {
  id: string; optionIdPrefix?: string; rootRef?: Ref<HTMLDivElement>; inputRef?: Ref<HTMLInputElement>;
  query: string; index: number; count: number; label: string; title: string; scope?: string; loading?: boolean;
  onBack?: () => void; backLabel?: string; onQuery?: (query: string) => void; onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  numeric?: boolean; children: ReactNode; footer?: ReactNode; status?: ReactNode;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const surface = listRef.current?.closest<HTMLElement>("[data-composer-picker]");
    const option = document.getElementById(pickerOptionId(optionIdPrefix, index));
    if (!surface || !option || !listRef.current?.contains(option)) return;
    // Only the list scrolls. Its padded viewport excludes the search header and status.
    const list = listRef.current;
    const reveal = () => {
      const start = list.getBoundingClientRect().top + list.clientTop;
      const style = getComputedStyle(list);
      const top = start + parseFloat(style.paddingTop);
      const bottom = start + list.clientHeight - parseFloat(style.paddingBottom);
      const row = option.getBoundingClientRect();
      if (row.bottom > bottom) list.scrollTop += row.bottom - bottom;
      else if (row.top < top) list.scrollTop -= top - row.top;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    observer.observe(option);
    return () => observer.disconnect();
  }, [count, index, optionIdPrefix, query, scope]);

  return <div ref={rootRef} className="reference-picker text-sm group-data-[composer-picker]/composer-picker:flex group-data-[composer-picker]/composer-picker:min-h-0 group-data-[composer-picker]/composer-picker:flex-col">
    {onQuery ? <div className="group-data-[composer-picker]/composer-picker:shrink-0 group-data-[composer-picker]/composer-picker:static sticky top-0 z-10 -mx-1.5 -mt-1.5 mb-1 border-b border-border/50 bg-popover px-2 py-1.5">
      <div className="flex min-w-0 items-center gap-1">
        {onBack ? <button type="button" aria-label={backLabel} title={backLabel} className="flex size-9 max-sm:size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          onMouseDown={event => event.preventDefault()} onClick={onBack}><ArrowLeft className="size-4" aria-hidden="true"/></button>
          : <Search className="mx-2 size-4 shrink-0 text-muted-foreground" aria-hidden="true"/>}
        <input ref={inputRef} type={numeric ? "text" : "search"} inputMode={numeric ? "numeric" : "search"} role="combobox" aria-expanded="true"
          aria-label={title} placeholder={title + "…"} value={query} aria-autocomplete={numeric ? "none" : "list"} aria-controls={id}
          aria-activedescendant={index >= 0 && index < count ? pickerOptionId(optionIdPrefix, index) : undefined}
          className="h-9 max-sm:h-11 min-w-0 flex-1 rounded-md bg-transparent px-1 text-base sm:text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring/50"
          onKeyDown={onKeyDown} onChange={event => onQuery(event.target.value)} />
        {scope ? <span className="max-w-[36%] truncate pr-1 text-xs text-muted-foreground group-data-[composer-picker]/composer-picker:hidden" title={scope}>{scope}</span> : null}
      </div>
    </div> : null}
    <div ref={listRef} id={id} role="listbox" aria-label={label} aria-busy={loading} className="flex flex-col gap-0.5 group-data-[composer-picker]/composer-picker:-m-0.5 group-data-[composer-picker]/composer-picker:overflow-y-auto group-data-[composer-picker]/composer-picker:overscroll-contain group-data-[composer-picker]/composer-picker:p-0.5 group-data-[composer-picker]/composer-picker:[&>*]:shrink-0">{children}</div>
    {status}
    {footer}
  </div>;
}

export function PickerRow({ id, highlighted, label, icon, shortcut, badge, detail, checked, disabled, drilldown, onHighlight, onSelect }: {
  id: string; highlighted: boolean; label: string; icon?: ReactNode; shortcut?: string; badge?: string; detail?: ReactNode;
  checked?: boolean; disabled?: boolean; drilldown?: boolean; onHighlight: () => void; onSelect: () => void;
}) {
  const described = detail || shortcut || checked || drilldown;
  return <button id={id} role="option" type="button" tabIndex={-1} aria-selected={highlighted} aria-disabled={disabled || undefined}
    aria-label={label} aria-describedby={described ? id + "-detail" : undefined}
    className={cn("flex min-h-9 max-sm:min-h-11 w-full gap-2 rounded-lg px-2.5 py-2 text-left focus-visible:ring-2 focus-visible:ring-ring group-data-[composer-picker]/composer-picker:active:bg-muted",
      detail ? "items-start" : "items-center", highlighted ? "bg-muted group-data-[composer-picker]/composer-picker:ring-1 group-data-[composer-picker]/composer-picker:ring-inset group-data-[composer-picker]/composer-picker:ring-border/80" : "hover:bg-muted/60", disabled && "opacity-60")}
    title={label} onMouseDown={event => event.preventDefault()} onMouseEnter={onHighlight} onClick={() => { if (!disabled) onSelect(); }}>
    {icon ? <span aria-hidden="true" className="inline-flex size-4 shrink-0 items-center justify-center group-data-[composer-picker]/composer-picker:size-6 group-data-[composer-picker]/composer-picker:rounded-md group-data-[composer-picker]/composer-picker:bg-muted/70">{icon}</span> : null}
    <span className="min-w-0 flex-1">
      <span className="flex min-w-0 flex-wrap items-center gap-x-1.5">
        <span className="min-w-0 truncate text-xs text-foreground group-data-[composer-picker]/composer-picker:text-sm group-data-[composer-picker]/composer-picker:font-medium">{label}</span>
        {badge ? <span className="shrink-0 rounded bg-secondary px-1.5 text-[10px] text-secondary-foreground">{badge}</span> : null}
      </span>
      {described ? <span id={id + "-detail"} className="block min-w-0">
        {detail}
        {shortcut ? <span className="sr-only">Shortcut: {shortcut}</span> : null}
        {checked ? <span className="sr-only">Current selection</span> : null}
        {drilldown ? <span className="sr-only">Opens a group</span> : null}
      </span> : null}
    </span>
    {checked ? <Check aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" /> : null}
    {shortcut ? <kbd aria-hidden="true" title={shortcut} className="max-w-[42%] shrink-0 truncate rounded-md px-1.5 font-mono text-[11px] leading-5 text-muted-foreground group-data-[composer-picker]/composer-picker:bg-muted">{shortcut}</kbd> : null}
    {drilldown ? <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /> : null}
  </button>;
}
