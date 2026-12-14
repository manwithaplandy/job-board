"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Alert } from "@/components/ui/SystemStates";
import "./workspace-layout.css";

/**
 * A failure (or refusal) shown right where the control that failed is: after the row's or form
 * section's action row, never above it, so the pressed control does not move when it appears.
 * Inside a wrapping row of controls it takes a line of its own. Still the shared Alert: the error
 * tone, its own icon and `role="alert"`.
 *
 * It mounts when a failure happens (the callers clear the old one when the press starts, so each failure
 * inserts a new node and is announced again). If it lands partly below or above the viewport, as it does under a
 * control at the window's edge, it is scrolled just far enough to be seen: `block: "nearest"`, with no animation, and
 * focus stays on the pressed control (scrolling does not move it).
 */
export function InlineAlert({ tone = "danger", children }: { tone?: "danger" | "warning"; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, []);
  return (
    <div ref={ref} className="workspace-inline-alert">
      <Alert tone={tone}>{children}</Alert>
    </div>
  );
}
