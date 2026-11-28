import { Loader2 } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

type Variant = "primary" | "secondary" | "ghost";

/** States per variant: default, hover, active (pressed), disabled. Focus ring comes from the global :focus-visible rule. */
const VARIANTS: Record<Variant, string> = {
  primary:
    "bg-accent text-text-on-accent border-accent enabled:hover:bg-accent-strong enabled:hover:border-accent-strong enabled:active:bg-accent disabled:bg-raised disabled:text-text-secondary disabled:border-border",
  secondary:
    "bg-raised text-text-primary border-border-strong/70 enabled:hover:border-accent-2 enabled:hover:text-accent-2 enabled:active:bg-inset disabled:text-text-secondary disabled:border-border",
  ghost: "bg-transparent text-text-secondary border-transparent enabled:hover:text-text-primary enabled:hover:bg-raised enabled:active:bg-inset disabled:opacity-50",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  icon?: ReactNode;
  size?: "sm" | "md";
  /** Shows a spinner, disables the button and sets aria-busy. */
  loading?: boolean;
}

export function Button({ variant = "secondary", icon, size = "md", loading = false, className = "", children, disabled, ...rest }: ButtonProps) {
  const sz = size === "sm" ? "h-7 px-2.5 text-[12px]" : "h-8 px-3.5 text-[12.5px]";
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center gap-2 rounded-sm border font-medium transition-colors duration-(--duration-fast) enabled:active:translate-y-px disabled:cursor-not-allowed ${sz} ${VARIANTS[variant]} ${className}`}
    >
      {loading ? <Loader2 aria-hidden className="size-3.5 animate-spin" /> : icon}
      {children}
    </button>
  );
}

/** A control that is intentionally unavailable, with the reason always visible. */
export function UnavailableAction({ label, reason, icon }: { label: string; reason: string; icon?: ReactNode }) {
  const id = `why-${label.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <div className="flex flex-col gap-1.5">
      <Button variant="primary" disabled icon={icon} aria-describedby={id}>
        {label}
      </Button>
      <p id={id} className="max-w-xs text-[12px] leading-snug text-text-secondary">
        {reason}
      </p>
    </div>
  );
}
