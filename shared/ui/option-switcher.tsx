"use client";

import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/shared/ui/utils";

export type OptionSwitcherOption<T extends string = string> = {
  value: T;
  label: ReactNode;
  /** Plain-text name for assistive technology; defaults to `title`. */
  ariaLabel?: string;
  /** Native tooltip. */
  title?: string;
  disabled?: boolean;
};

const KEY_STEPS: Record<string, 1 | -1 | "start" | "end"> = {
  ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: "start", End: "end",
};

/**
 * Radio-group keyboard rule: the option a key moves to among the enabled ones
 * (arrows wrap around), or `null` when the key does nothing.
 */
export function nextSwitcherValue<T extends string>(
  options: Pick<OptionSwitcherOption<T>, "value" | "disabled">[],
  current: T | null,
  key: string,
): T | null {
  const step = KEY_STEPS[key];
  const enabled = options.filter((option) => !option.disabled);
  if (step === undefined || !enabled.length) return null;
  if (step === "start") return enabled[0].value;
  if (step === "end") return enabled[enabled.length - 1].value;
  const index = enabled.findIndex((option) => option.value === current);
  if (index < 0) return enabled[step === 1 ? 0 : enabled.length - 1].value;
  return enabled[(index + step + enabled.length) % enabled.length].value;
}

/**
 * Compact single-choice switcher (radio group semantics). It carries no domain
 * knowledge: any list of options works, and it grows with the option count
 * (equal-width segments that wrap onto further rows instead of overflowing).
 *
 * `value` may be `null` when nothing is chosen; the first enabled option then
 * takes the tab stop. Callers decide what an option means.
 */
export function OptionSwitcher<T extends string = string>({
  options,
  value,
  onChange,
  label,
  caption,
  size = "sm",
  className,
  disabled = false,
}: {
  options: OptionSwitcherOption<T>[];
  value: T | null;
  onChange: (value: T) => void;
  /** Accessible name of the group. */
  label: string;
  /** Optional visible caption above the segments. */
  caption?: ReactNode;
  size?: "sm" | "md";
  className?: string;
  disabled?: boolean;
}) {
  const captionId = useId();
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const enabled = options.filter((option) => !option.disabled && !disabled);
  const tabStop = enabled.find((option) => option.value === value)?.value ?? enabled[0]?.value;

  const onKeyDown = (event: KeyboardEvent, current: T) => {
    if (disabled) return;
    const next = nextSwitcherValue(options, current, event.key);
    if (next === null) return;
    event.preventDefault();
    if (next !== value) onChange(next);
    refs.current.get(next)?.focus();
  };

  return (
    <div className={cn("min-w-0", className)}>
      {caption ? <p id={captionId} className="mb-1 text-[10px] leading-none text-muted-foreground">{caption}</p> : null}
      <div
        role="radiogroup"
        aria-label={caption ? undefined : label}
        aria-labelledby={caption ? captionId : undefined}
        aria-disabled={disabled || undefined}
        className="flex min-w-0 flex-wrap gap-0.5 rounded-lg bg-foreground/[0.07] p-0.5"
      >
        {options.map((option) => {
          const selected = option.value === value;
          const inert = disabled || option.disabled;
          return (
            <button
              key={option.value}
              ref={(node) => { if (node) refs.current.set(option.value, node); else refs.current.delete(option.value); }}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={option.ariaLabel}
              title={option.title}
              disabled={inert}
              tabIndex={option.value === tabStop ? 0 : -1}
              onClick={() => { if (!selected) onChange(option.value); }}
              onKeyDown={(event) => onKeyDown(event, option.value)}
              className={cn(
                "min-w-[3rem] flex-1 basis-0 truncate rounded-md px-2 text-center font-medium capitalize leading-none outline-none transition-[background-color,color,box-shadow] duration-150 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40",
                size === "md" ? "h-8 text-xs" : "h-6 text-[10px]",
                selected
                  ? "bg-popover text-foreground shadow-sm ring-1 ring-border/60"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
