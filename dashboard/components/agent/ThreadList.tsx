"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { newThread } from "@/app/actions/agent";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";

export type ThreadSummary = { id: string; title: string };

/**
 * The caller's conversations, locked flush to the left viewport edge on desktop (>= 900px),
 * collapsible to a 56px icon rail, with an independently scrollable thread list and footer slot.
 */
export function ThreadList({
  threads,
  currentId,
  collapsed = false,
  pinned = false,
  onToggleCollapse,
  footer,
}: {
  threads: ThreadSummary[];
  currentId: string | null;
  collapsed?: boolean;
  pinned?: boolean;
  onToggleCollapse?: () => void;
  footer?: ReactNode;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);
  const start = () =>
    startTransition(async () => {
      setFailed(false);
      try {
        const { id } = await newThread();
        router.push(`/agent?t=${encodeURIComponent(id)}`);
      } catch {
        setFailed(true);
      }
    });
  return (
    <nav
      className="rf-agent-threads"
      aria-label="Conversations"
      data-collapsed={collapsed ? "true" : undefined}
      data-pinned={pinned ? "true" : undefined}
    >
      <div className="rf-agent-threads__head">
        <h1 className="rf-agent-threads__brand">Agent</h1>
        {onToggleCollapse && (
          <Button
            variant="ghost"
            size="sm"
            className="rf-agent-threads__toggle"
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={onToggleCollapse}
          >
            <Icon name="panel-right" size={16} />
          </Button>
        )}
      </div>
      <Button
        onClick={start}
        loading={pending}
        loadingLabel="Starting a conversation"
        className="rf-agent-threads__new"
        aria-label="New conversation"
      >
        <Icon name="plus" size={16} />
        <span className="rf-agent-threads__new-label">New conversation</span>
      </Button>
      {failed && <p role="alert" className="rf-agent-threads__error">A new conversation could not be started. Try again.</p>}
      {threads.length > 0 && <h2 className="rf-agent-threads__heading">Conversations</h2>}
      {threads.length > 0 && (
        <ul className="rf-agent-threads__list rf-scroll">
          {threads.map((t) => (
            <li key={t.id}>
              <ButtonLink
                href={`/agent?t=${encodeURIComponent(t.id)}`}
                variant="ghost"
                className="rf-agent-threads__item"
                aria-current={t.id === currentId ? "page" : undefined}
                title={t.title}
              >
                {/* The title truncates inside the column (agent.css); the link keeps its full name. */}
                <span className="rf-agent-threads__title">{t.title}</span>
              </ButtonLink>
            </li>
          ))}
        </ul>
      )}
      {footer && <div className="rf-agent-threads__footer">{footer}</div>}
    </nav>
  );
}
