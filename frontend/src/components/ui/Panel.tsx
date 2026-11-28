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

export function Panel({ title, code, actions, children, className = "", bodyClassName = "p-4" }: PanelProps) {
  return (
    <section className={`panel flex min-w-0 flex-col ${className}`}>
      <header className="flex h-9 shrink-0 items-center gap-3 border-b border-border px-4">
        {code && <span className="label text-accent">{code}</span>}
        <h2 className="label flex-1 truncate !text-text-primary">{title}</h2>
        {actions}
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
    <div className="mb-5 flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
      <div className="min-w-0">
        <div className="label mb-1 flex items-center gap-2">
          <span className="text-accent">{code}</span>
          {status}
        </div>
        <h1 className="text-[22px] font-semibold tracking-tight">{title}</h1>
        <p className="mt-1 max-w-3xl text-[13px] text-text-secondary">{description}</p>
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-1 border border-dashed border-border px-4 py-6">
      <div className="label">{title}</div>
      {children && <div className="text-[13px] text-text-secondary">{children}</div>}
    </div>
  );
}
