"use client";

import type { ReactNode } from "react";
import { InfoTip as HelpTip } from "@astryxdesign/core/InfoTip";
import { Text } from "@astryxdesign/core/Text";
import "./analytics-layout.css";

// A term with a plain-language definition beside it: the term (or `children`) as text, then Astryx's info
// button, which previews the definition on hover and keyboard focus, pins it on a press (Enter and Space
// too) and closes on Escape, a second press or a press outside. Astryx draws the popup on the inverse
// surface and keeps it inside the viewport. The button's name is the old trigger's, "<term>. <definition>".
export function InfoTip({ term, gloss, children }: { term: string; gloss: string; children?: ReactNode }) {
  return (
    <span className="analytics-info-tip">
      {children ?? term}
      <HelpTip
        label={`${term}. ${gloss}`}
        content={<><Text as="div" weight="bold" color="inherit">{term}</Text>{gloss}</>}
      />
    </span>
  );
}
