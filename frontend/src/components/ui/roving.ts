import type { KeyboardEvent } from "react";

/**
 * Arrow-key handling for single-select groups (WAI-ARIA radio group and tabs
 * with automatic activation): Left/Up and Right/Down move and select,
 * Home/End jump to the ends, disabled options are skipped, focus follows.
 */
export function rovingKeyDown<T extends string>(
  e: KeyboardEvent<HTMLElement>,
  options: { value: T; disabled?: boolean }[],
  current: T,
  onChange: (v: T) => void,
  role: "radio" | "tab",
) {
  const enabled = options.map((o, i) => ({ ...o, i })).filter((o) => !o.disabled);
  if (enabled.length === 0) return;
  const pos = enabled.findIndex((o) => o.value === current);
  let next: number | null = null;
  switch (e.key) {
    case "ArrowRight":
    case "ArrowDown":
      next = (pos + 1) % enabled.length;
      break;
    case "ArrowLeft":
    case "ArrowUp":
      next = (pos - 1 + enabled.length) % enabled.length;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = enabled.length - 1;
      break;
    default:
      return;
  }
  e.preventDefault();
  const target = enabled[next]!;
  onChange(target.value);
  const group = e.currentTarget.closest(`[role="${role === "radio" ? "radiogroup" : "tablist"}"]`);
  const el = group?.querySelectorAll<HTMLElement>(`[role="${role}"]`)[target.i];
  el?.focus();
}
