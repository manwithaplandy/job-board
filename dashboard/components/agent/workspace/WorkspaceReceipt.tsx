"use client";

import { useId } from "react";
import { PanelRight } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import "./workspace-layout.css";

// Where a view used to render in the transcript (spec 10 S9.1): one line naming what was shown,
// with Show when that tab is still in the workspace.

export const RECEIPT_SHOW = "Show";
export const RECEIPT_SHOWED = (title: string) => `Showed ${title}`;
export const RECEIPT_SHOWED_GONE = "Showed a view";

/**
 * The polite live region that announces an accepted edit's receipt (spec 10 S11). It sits in the dock,
 * outside the workspace pane, so it speaks while the pane is off screen (inert) or hidden. The text
 * is keyed by `seq`, so a receipt identical to the last one is a new node and is announced again.
 * Nothing here takes focus.
 */
export function ReceiptAnnouncer({ text, seq }: { text: string; seq: number }) {
  return (
    <span className="sr-only" role="status" aria-live="polite" data-workspace-part="announcement">
      {text !== "" && <span key={seq}>{text}</span>}
    </span>
  );
}

export function WorkspaceReceipt({ text, onShow }: { text: string; onShow: (() => void) | null }) {
  const textId = useId();
  return (
    <p className="agent-ws-receipt" data-receipt>
      <Icon icon={PanelRight} size="sm" color="secondary" />
      <Text as="span" type="supporting" color="secondary" id={textId} className="agent-ws-receipt__text" data-receipt-part="text">
        {text}
      </Text>
      {onShow && <Button variant="ghost" size="sm" label={RECEIPT_SHOW} aria-describedby={textId} onClick={onShow} />}
    </p>
  );
}
