"use client";

import { useId } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";

// Where a view used to render in the transcript (spec 10 S9.1): one line naming what was shown,
// with Show when that tab is still in the workspace.

export const RECEIPT_SHOW = "Show";
export const RECEIPT_SHOWED = (title: string) => `Showed ${title}`;
export const RECEIPT_SHOWED_GONE = "Showed a view";

export function WorkspaceReceipt({ text, onShow }: { text: string; onShow: (() => void) | null }) {
  const textId = useId();
  return (
    <p className="rf-workspace-receipt">
      <Icon name="panel-right" size={16} />
      <span id={textId} className="rf-workspace-receipt__text">
        {text}
      </span>
      {onShow && (
        <Button variant="ghost" size="sm" className="rf-workspace-receipt__show" aria-describedby={textId} onClick={onShow}>
          {RECEIPT_SHOW}
        </Button>
      )}
    </p>
  );
}
