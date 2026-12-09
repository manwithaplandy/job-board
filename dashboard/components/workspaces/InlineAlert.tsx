import type { ReactNode } from "react";
import { Alert } from "@/components/ui/SystemStates";
import "./workspace-layout.css";

/**
 * A failure (or refusal) shown right where the control that failed is: after the row's or form
 * section's action row, never above it, so the pressed control does not move when it appears.
 * Inside a wrapping row of controls it takes a line of its own. Still the shared Alert: the error
 * tone, its own icon and `role="alert"`.
 */
export function InlineAlert({ tone = "danger", children }: { tone?: "danger" | "warning"; children: ReactNode }) {
  return (
    <div className="workspace-inline-alert">
      <Alert tone={tone}>{children}</Alert>
    </div>
  );
}
