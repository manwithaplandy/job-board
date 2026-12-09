"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { Announce, StableLabel } from "@/components/rolefit/detailControls";

// Tiny client leaf so server-rendered admin tables (and the board's invite dialog) can offer a
// copy action. Best-effort: clipboard can be unavailable (http, permissions) — failure is
// silent and the label simply doesn't flip. An Astryx secondary Button: its name stays
// "Copy <text>"; what it shows flips from "Copy" to "Copied" for 1.5s, as before, at a fixed size (StableLabel),
// and "Copied!" is announced from a live region outside the button, so the button keeps its name and focus.
export function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <>
    <Button
      variant="secondary"
      size="sm"
      label={`Copy ${text}`}
      icon={<Icon icon={copied ? Check : Copy} />}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          /* clipboard unavailable — leave the label as "Copy" */
        }
      }}
    >
      <StableLabel shown={copied ? "Copied" : "Copy"} all={["Copy", "Copied"]} />
    </Button>
    <Announce>{copied ? "Copied!" : ""}</Announce>
    </>
  );
}
