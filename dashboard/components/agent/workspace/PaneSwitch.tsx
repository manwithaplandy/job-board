"use client";

import { SegmentedControl } from "@/components/ui/Navigation";
import { PANE_CHAT, PANE_WORKSPACE, type Pane } from "./usePanes";

// The Chat | Workspace switch above the panes below 1100px (spec 10 S10.2). It is required, not
// decoration: sliders, charts, wide tables and code view frames take sideways touches, so a swipe
// alone cannot be relied on. A dot on Workspace says something changed there while the chat
// showed. From 1100px both panes show and agent.css hides the switch; it stays in the DOM.

export const PANE_SWITCH_LABEL = "View";

export function PaneSwitch({ pane, onChange, workspaceMarked }: { pane: Pane; onChange(p: Pane): void; workspaceMarked: boolean }) {
  return (
    <div className="rf-agent-pane-switch">
      <SegmentedControl
        label={PANE_SWITCH_LABEL}
        items={[
          { value: "chat", label: PANE_CHAT },
          { value: "workspace", label: PANE_WORKSPACE, marked: workspaceMarked },
        ]}
        value={pane}
        onChange={(v) => onChange(v === "workspace" ? "workspace" : "chat")}
      />
    </div>
  );
}
