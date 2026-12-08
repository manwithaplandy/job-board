"use client";

import { useState, useTransition } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Text } from "@astryxdesign/core/Text";
import type { DiscoveryStateRow } from "@/lib/types";
import { Announce } from "@/components/rolefit/detailControls";
import { Alert } from "@/components/ui/SystemStates";
import "./companies-layout.css";

export function CreditBanner({
  state, refresh, canRefresh,
}: { state: DiscoveryStateRow; refresh: () => Promise<void>; canRefresh: boolean }) {
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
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
              onClick={() => start(async () => {
                setFailed(false);
                try { await refresh(); } catch { setFailed(true); }
              })}
            />
            <Announce>{pending ? "Refreshing" : ""}</Announce>
            {/* Always mounted, so a failure is announced; the page and the button stay as they were. */}
            <span role="alert">{failed && <Text type="supporting" color="inherit">Refresh failed. Try again.</Text>}</span>
          </span>
        ) : undefined}
      >
        Company classification paused — OpenRouter out of credits.
        {state.backlog > 0 ? ` ${state.backlog.toLocaleString()} companies awaiting classification.` : ""}
      </Alert>
    </div>
  );
}
