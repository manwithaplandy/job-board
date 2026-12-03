"use client";

import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";

export interface CanvasAnchorCardProps {
  title: string;
  chainId: string;
  active: boolean;
  onFocusCanvas: () => void;
  onCloseCanvas: () => void;
}

/**
 * Compact inline transcript anchor shown where a surface originated while it is open
 * in the desktop Split-Pane Canvas (Spec 09 S6).
 */
export function CanvasAnchorCard({ title, chainId, active, onFocusCanvas, onCloseCanvas }: CanvasAnchorCardProps) {
  return (
    <div className="rf-canvas-anchor" data-chain-id={chainId} data-active={active ? "true" : undefined}>
      <div className="rf-canvas-anchor__meta">
        <Icon name="panel-right" size={16} />
        <div className="rf-canvas-anchor__copy">
          <span className="rf-canvas-anchor__title">{title}</span>
          <span className="rf-canvas-anchor__status">
            {active && <span className="rf-canvas-anchor__dot" aria-hidden="true" />}
            <span>{active ? "Viewing in canvas" : "Open in canvas"}</span>
          </span>
        </div>
      </div>
      <div className="rf-canvas-anchor__actions">
        {active ? (
          <Button variant="ghost" size="sm" aria-label={`Close ${title} canvas`} onClick={onCloseCanvas}>
            Close canvas
          </Button>
        ) : (
          <Button variant="outline" size="sm" onClick={onFocusCanvas}>
            Open in canvas
          </Button>
        )}
      </div>
    </div>
  );
}
