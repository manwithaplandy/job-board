"use client";

import { useTransition } from "react";
import { Button } from "@astryxdesign/core/Button";
import type { DiscoveryStateRow } from "@/lib/types";
import { Announce } from "@/components/rolefit/detailControls";
import { Alert } from "@/components/ui/SystemStates";
import "./companies-layout.css";

export function CreditBanner({
  state, refresh, canRefresh,
}: { state: DiscoveryStateRow; refresh: () => Promise<void>; canRefresh: boolean }) {
  const [pending, start] = useTransition();
  if (!state.halted_no_credits) return null;
  return (
    <div data-company-credit>
      <Alert
        tone="warning"
        // Only admins may unhalt the SHARED discovery pipeline (the server action gates
        // this too); non-admins just see the informational paused notice.
        action={canRefresh ? (
          <span className="company-credit__action">
            <Button
              variant="secondary"
              label="Refresh"
              isLoading={pending}
              onClick={() => start(async () => { await refresh(); })}
            />
            <Announce>{pending ? "Refreshing" : ""}</Announce>
          </span>
        ) : undefined}
      >
        Company classification paused — OpenRouter out of credits.
        {state.backlog > 0 ? ` ${state.backlog.toLocaleString()} companies awaiting classification.` : ""}
      </Alert>
    </div>
  );
}
