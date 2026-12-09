"use client";

import { useState, useTransition } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import type { DiscoveryStateRow } from "@/lib/types";
import { Announce } from "@/components/rolefit/detailControls";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import "./companies-layout.css";

export function CreditBanner({
  state, refresh, canRefresh,
}: { state: DiscoveryStateRow; refresh: () => Promise<void>; canRefresh: boolean }) {
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  const [done, setDone] = useState(false);
  if (!state.halted_no_credits) return null;
  return (
    <div data-company-credit>
      {/* A Banner, not the shared Alert: Alert makes the whole banner a live region, and its standing text would be
          read again at every change. The standing notice is plain content; only what changes is announced, from the
          regions beside the button ("Refreshing…", then the result). */}
      <Banner
        status="warning"
        title={<>
          Company classification paused — OpenRouter out of credits.
          {state.backlog > 0 ? ` ${state.backlog.toLocaleString()} companies awaiting classification.` : ""}
        </>}
        // Only admins may unhalt the SHARED discovery pipeline (the server action gates
        // this too); non-admins just see the informational paused notice.
        endContent={canRefresh ? (
          <span className="company-credit__action">
            {/* Not isLoading: Astryx announces "Loading" from inside a busy button, a second voice for the same change. */}
            <Button
              variant="secondary"
              label="Refresh"
              isDisabled={pending}
              onClick={() => {
                // Cleared at the press, outside the transition (which commits with its end), so a second failure
                // inserts a new alert and is announced again.
                setFailed(false);
                setDone(false);
                start(async () => {
                  try { await refresh(); setDone(true); } catch { setFailed(true); }
                });
              }}
            />
            <Announce>{pending ? "Refreshing…" : done ? "Refreshed." : ""}</Announce>
          </span>
        ) : undefined}
      />
      {failed && <InlineAlert>Refresh failed. Try again.</InlineAlert>}
    </div>
  );
}
