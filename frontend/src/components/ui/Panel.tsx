import type { ReactNode } from "react";

interface PanelProps {
  title: string;
  /** Short technical identifier shown before the title, e.g. "BIO-01". */
  code?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}

/** Technical identifier chip (e.g. "BIO-01"): the blue tag every panel and page header carries. */
export function CodeChip({ children }: { children: ReactNode }) {
  return (
    <span className="num inline-flex h-[18px] shrink-0 items-center rounded-sm border border-accent/40 bg-accent/10 px-1.5 text-[10.5px] font-medium text-accent shadow-[0_0_12px_-5px_var(--color-accent)]">
      {children}
    </span>
  );
}

export function Panel({ title, code, actions, children, className = "", bodyClassName = "p-4" }: PanelProps) {
  return (
    <section className={`panel flex min-w-0 flex-col ${className}`}>
      <header className="relative flex h-10 shrink-0 items-center gap-2.5 px-4">
        {code && <CodeChip>{code}</CodeChip>}
        <h2 className="flex-1 truncate text-[12.5px] font-semibold tracking-[0.01em] text-text-primary">{title}</h2>
        {actions}
        <span aria-hidden className="glow-line absolute inset-x-3 bottom-0 opacity-60" />
      </header>
      <div className={`min-w-0 flex-1 ${bodyClassName}`}>{children}</div>
    </section>
  );
}

export function PageHeader({
  code,
  title,
  description,
  status,
  actions,
}: {
  code: string;
  title: string;
  description: string;
  status?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="relative mb-6 flex flex-wrap items-end justify-between gap-4 pb-5">
      <div className="min-w-0">
        <div className="mb-2 flex items-center gap-2">
          <CodeChip>{code}</CodeChip>
          {status}
        </div>
        <h1 className="bg-linear-to-r from-text-primary via-text-primary to-accent-strong bg-clip-text text-[24px] font-semibold tracking-tight text-transparent">{title}</h1>
        <p className="mt-1.5 max-w-3xl text-[13px] leading-relaxed text-text-secondary">{description}</p>
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
      <span aria-hidden className="scanline absolute inset-x-0 bottom-0" />
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-1 rounded-md border border-dashed border-accent/25 bg-accent/[0.03] px-4 py-6">
      <div className="label !text-text-primary">{title}</div>
      {children && <div className="text-[13px] text-text-secondary">{children}</div>}
    </div>
  );
}
