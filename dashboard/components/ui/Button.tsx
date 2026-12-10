import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";
import Link from "next/link";

export type CanonicalButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "destructive" | "text-link";
/** `danger` is retained as a compatibility alias for the canonical destructive action. */
export type ButtonVariant = CanonicalButtonVariant | "danger";
export type ButtonSize = "compact" | "sm" | "md" | "lg";

function canonicalVariant(variant: ButtonVariant): CanonicalButtonVariant {
  return variant === "danger" ? "destructive" : variant;
}

function buttonClasses(variant: ButtonVariant, size: ButtonSize, className?: string) {
  return ["rf-button", "rf-focusable", `rf-button--${canonicalVariant(variant)}`, `rf-button--${size}`, className]
    .filter(Boolean)
    .join(" ");
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  loadingLabel?: string;
}

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  loadingLabel,
  disabled,
  className,
  children,
  type = "button",
  "aria-label": accessibleLabel,
  "aria-busy": consumerBusy,
  ...props
}: ButtonProps) {
  const announcedLoadingLabel = loadingLabel ?? accessibleLabel ?? "Loading";
  return (
    <>
      <button
        {...props}
        type={type}
        className={buttonClasses(variant, size, className)}
        disabled={disabled || loading}
        aria-busy={loading ? true : consumerBusy}
        aria-label={loading ? announcedLoadingLabel : accessibleLabel}
      >
        {loading && <span className="rf-button__spinner" aria-hidden="true" />}
        {children}
      </button>
      {loadingLabel && (
        <span className="sr-only rf-button__status" role="status" aria-live="polite" aria-atomic="true">
          {loading ? announcedLoadingLabel : ""}
        </span>
      )}
    </>
  );
}

export interface ButtonLinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Use client-side Next.js soft navigation (without prefetch) instead of a full document reload. */
  soft?: boolean;
  children: ReactNode;
}

export function ButtonLink({ variant = "primary", size = "md", soft = false, className, children, href, ...props }: ButtonLinkProps) {
  const classes = buttonClasses(variant, size, className);
  if (soft) {
    return <Link href={href} prefetch={false} className={classes} {...props}>{children}</Link>;
  }
  return <a href={href} className={classes} {...props}>{children}</a>;
}
