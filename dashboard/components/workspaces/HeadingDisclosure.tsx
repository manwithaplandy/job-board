"use client";

import { useId, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";

/**
 * A section whose title is an h2 holding the button that opens it (a button inside a heading is
 * valid; a heading inside Astryx's Collapsible trigger, itself a button, is not), so the title
 * stays in the page's outline and the whole header row toggles it. The click handler is on the
 * heading: the button is a pill, and a press in the row's corners lands on the heading behind it.
 * Closed, the content is not rendered, so nothing in it can take focus.
 */
export function HeadingDisclosure({
  title,
  count,
  defaultOpen = false,
  children,
}: {
  title: string;
  count: number;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <>
      <Heading level={2} display="block" onClick={() => setOpen((value) => !value)}>
        <Button
          variant="ghost"
          width="100%"
          className="workspace-disclosure-button"
          label={`${title} ${count}`}
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          data-workspace-disclosure={title}
        >
          <HStack justify="start" align="center" width="100%" gap={2}>
            <Icon icon={open ? ChevronDown : ChevronRight} size="sm" />
            <Text type="large" weight="bold">{title}</Text>
            {/* A space in the text between the title and the count, so the visible label reads "Skipped 3", the
                button's name word for word (the row's gap draws the distance; a flex row draws no text of its own). */}
            {" "}
            <Text type="supporting" weight="semibold">{count}</Text>
          </HStack>
        </Button>
      </Heading>
      {open && <div id={id}>{children}</div>}
    </>
  );
}
