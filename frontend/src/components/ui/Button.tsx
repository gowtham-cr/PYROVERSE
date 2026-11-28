import type { ButtonHTMLAttributes, ReactNode } from "react";

type Variant = "primary" | "secondary" | "ghost";

const VARIANTS: Record<Variant, string> = {
  primary:
    "bg-accent text-text-on-accent border-accent hover:bg-accent-strong hover:border-accent-strong disabled:bg-raised disabled:text-text-secondary disabled:border-border",
  secondary:
    "bg-raised text-text-primary border-border-strong/70 hover:border-accent-2 hover:text-accent-2 disabled:text-text-secondary disabled:border-border disabled:hover:text-text-secondary",
  ghost: "bg-transparent text-text-secondary border-transparent hover:text-text-primary hover:bg-raised",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  icon?: ReactNode;
  size?: "sm" | "md";
}

export function Button({ variant = "secondary", icon, size = "md", className = "", children, ...rest }: ButtonProps) {
  const sz = size === "sm" ? "h-7 px-2.5 text-[11px]" : "h-8 px-3.5 text-[12px]";
  return (
    <button
      type="button"
      {...rest}
      className={`inline-flex items-center justify-center gap-2 rounded-sm border font-medium tracking-wide uppercase transition-colors duration-(--duration-fast) disabled:cursor-not-allowed ${sz} ${VARIANTS[variant]} ${className}`}
    >
      {icon}
      {children}
    </button>
  );
}

/** A control that is intentionally unavailable, with the reason always visible. */
export function UnavailableAction({ label, reason, icon }: { label: string; reason: string; icon?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Button variant="primary" disabled icon={icon} aria-describedby={`why-${label}`}>
        {label}
      </Button>
      <p id={`why-${label}`} className="max-w-xs text-[11px] leading-snug text-text-secondary">
        {reason}
      </p>
    </div>
  );
}
