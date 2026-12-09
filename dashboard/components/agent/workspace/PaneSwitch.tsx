"use client";

import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { PANE_CHAT, PANE_WORKSPACE, type Pane } from "./usePanes";
import { MarkedDot, MARKED_TEXT } from "./MarkedDot";
import "./workspace-layout.css";

// The Chat | Workspace switch above the panes below 1100px (spec 10 S10.2). It is required, not
// decoration: sliders, charts, wide tables and code view frames take sideways touches, so a swipe
// alone cannot be relied on. A dot on Workspace says something changed there while the chat
// showed. From 1100px both panes show and the page's layout hides the switch; it stays in the DOM.

export const PANE_SWITCH_LABEL = "View";

/**
 * A segment's face: its label, then (when marked) a dot and the visually hidden " updated". An Astryx
 * segment draws its icon slot before its label, so a marked segment's whole face goes in the icon
 * slot and its name ("Workspace updated") is given as the hidden label, which reads in that order.
 */
function Segment({ value, label, marked }: { value: Pane; label: string; marked: boolean }) {
  if (!marked) return <SegmentedControlItem value={value} label={label} />;
  return (
    <SegmentedControlItem
      value={value}
      label={`${label} ${MARKED_TEXT}`}
      isLabelHidden
      className="agent-ws-segment--marked"
      icon={
        <span className="agent-ws-segment__face">
          {label}
          <MarkedDot />
        </span>
      }
    />
  );
}

export function PaneSwitch({ pane, onChange, workspaceMarked }: { pane: Pane; onChange(p: Pane): void; workspaceMarked: boolean }) {
  return (
    <div className="agent-ws-switch" data-agent="pane-switch">
      <SegmentedControl label={PANE_SWITCH_LABEL} layout="fill" value={pane} onChange={(v) => onChange(v === "workspace" ? "workspace" : "chat")}>
        <Segment value="chat" label={PANE_CHAT} marked={false} />
        <Segment value="workspace" label={PANE_WORKSPACE} marked={workspaceMarked} />
      </SegmentedControl>
    </div>
  );
}
