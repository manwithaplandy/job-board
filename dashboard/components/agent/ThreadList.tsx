"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useAgentHost } from "./agentHost";
import { PanelRight, Plus } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import { InlineAlert } from "@/components/workspaces/InlineAlert";

export type ThreadSummary = { id: string; title: string };

/**
 * The caller's conversations, locked flush to the left viewport edge on desktop (>= 900px),
 * collapsible to a 56px icon rail (to its head row below 900px), with an independently
 * scrollable thread list and footer slot.
 */
export function ThreadList({
  threads,
  currentId,
  collapsed = false,
  onToggleCollapse,
  footer,
}: {
  threads: ThreadSummary[];
  currentId: string | null;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  footer?: ReactNode;
}) {
  const host = useAgentHost();
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);
  const start = () =>
    startTransition(async () => {
      setFailed(false);
      try {
        const { id } = await host.newThread();
        host.push(host.threadHref(id));
      } catch {
        setFailed(true);
      }
    });
  return (
    <nav className="agent-threads" aria-label="Conversations" data-collapsed={collapsed ? "true" : undefined}>
      <div className="agent-threads__head">
        <Heading level={1} className="agent-threads__brand">Agent</Heading>
        {onToggleCollapse && (
          <Button
            variant="ghost"
            isIconOnly
            icon={<Icon icon={PanelRight} size="sm" />}
            label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="agent-threads__toggle"
            aria-expanded={!collapsed}
            onClick={onToggleCollapse}
          />
        )}
      </div>
      {/* The rail (collapsed from 900px) keeps New conversation as its icon alone. */}
      <Button
        variant="secondary"
        label="New conversation"
        aria-label={pending ? "Starting a conversation" : undefined}
        icon={<Icon icon={Plus} size="sm" />}
        isIconOnly={collapsed}
        isLoading={pending}
        onClick={start}
        className="agent-threads__new"
      />
      {failed && <InlineAlert>A new conversation could not be started. Try again.</InlineAlert>}
      {threads.length > 0 && (
        <Text as="h2" type="supporting" color="secondary" weight="semibold" className="agent-threads__heading">
          Conversations
        </Text>
      )}
      {threads.length > 0 && (
        <ul className="agent-threads__list">
          {threads.map((t) => (
            <li key={t.id}>
              {/* The title is cut with an ellipsis inside the column; the link keeps its full name. Only a title
                  that is cut is shown again, in full, and beside the list, not over the row above: the pointer
                  resting on it gets the Text's own tooltip, keyboard focus the Button's. A tooltip on every row
                  drew each title twice, and several at once as focus ran down the list (Task M fix round 1, D9). */}
              <Button href={host.threadHref(t.id)} variant="ghost" label={t.title} className="agent-threads__item" aria-current={t.id === currentId ? "page" : undefined}>
                <Text maxLines={1} hasTruncateTooltip="end" className="agent-threads__title">
                  {t.title}
                </Text>
              </Button>
            </li>
          ))}
        </ul>
      )}
      {footer && <div className="agent-threads__footer">{footer}</div>}
    </nav>
  );
}
