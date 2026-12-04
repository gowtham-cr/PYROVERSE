import type { ReactNode } from "react";
import { rovingKeyDown } from "./roving";

export const tabId = (group: string, value: string) => `${group}-tab-${value}`;
export const panelId = (group: string, value: string) => `${group}-panel-${value}`;

/** Tab list with automatic activation (arrow keys select). Pair with <TabPanel>. */
export function Tabs<T extends string>({
  id,
  tabs,
  value,
  onChange,
  label,
}: {
  /** Stable id prefix linking tabs and panels. */
  id: string;
  tabs: { value: T; label: string; badge?: string; alert?: boolean }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex border-b border-border">
      {tabs.map((t) => {
        const selected = value === t.value;
        return (
          <button
            key={t.value}
            id={tabId(id, t.value)}
            role="tab"
            type="button"
            aria-selected={selected}
            aria-controls={panelId(id, t.value)}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(t.value)}
            onKeyDown={(e) => rovingKeyDown(e, tabs, value, onChange, "tab")}
            className={`relative h-9 px-4 text-[12px] font-medium transition-colors duration-(--duration-fast) active:bg-raised/60 ${
              selected ? "text-text-primary" : "text-text-secondary hover:text-text-primary"
            }`}
          >
            {t.label}
            {t.badge && <span className="ml-1.5 text-accent-2">{t.badge}</span>}
            {t.alert && (
              <span className="ml-1.5 text-error" aria-label="has errors" title="This tab has input errors">
                ●
              </span>
            )}
            {selected && <span aria-hidden className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-accent shadow-[0_0_10px_var(--color-accent)]" />}
          </button>
        );
      })}
    </div>
  );
}

export function TabPanel({ id, value, children, className }: { id: string; value: string; children: ReactNode; className?: string }) {
  return (
    <div role="tabpanel" id={panelId(id, value)} aria-labelledby={tabId(id, value)} tabIndex={0} className={className}>
      {children}
    </div>
  );
}
