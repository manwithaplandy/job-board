"use client";

import type { RefObject } from "react";
import { Pencil, Search } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { TextInput } from "@astryxdesign/core/TextInput";
import type { OperatorSignals } from "@/lib/types";
import { AppHeader } from "@/components/shell/AppHeader";

export interface HeaderProps {
  search: string;
  onSearch: (value: string) => void;
  isAuthed: boolean;
  hasProfile: boolean;
  operator?: OperatorSignals;
  viewerEmail: string | null;
  isAdmin?: boolean;
  isNarrow?: boolean;
  onOpenProfile: () => void;
  searchRef?: RefObject<HTMLInputElement | null>;
}

const HEALTH_DOT: Record<OperatorSignals["health"], string> = {
  ok: "var(--status-ok)",
  warn: "var(--status-warn)",
  stale: "var(--status-stale)",
};

/**
 * The board's header: the shared AppHeader (brand, navigation, account menu) with the board's
 * search in its centre and, at its end, the operator's health and unreviewed count, the
 * AI-REVIEWED mark and the profile action (Sign in / Sign up when signed out). The operator
 * status and the mark hide at 1280px and below; on a phone the search takes its own row under
 * the brand and actions (board-layout.css).
 */
export function Header({ search, onSearch, isAuthed, hasProfile, operator, viewerEmail, isAdmin = false, isNarrow = false, onOpenProfile, searchRef }: HeaderProps) {
  const searchControl = (
    <div className="board-search">
      <TextInput
        ref={searchRef}
        type="search"
        label="Search roles"
        isLabelHidden
        startIcon={Search}
        value={search}
        onChange={(value) => onSearch(value)}
        placeholder="Search roles, companies, locations…"
        width="100%"
      />
    </div>
  );

  const actions = (
    <>
      {operator && !isNarrow && (
        <HStack gap={2} vAlign="center" className="board-header__operator">
          <span
            role="img"
            aria-label={`Job Discovery health: ${operator.health}`}
            className="board-header__health"
            style={{ background: HEALTH_DOT[operator.health] }}
          />
          {operator.unreviewed > 0 && operator.reviewed > 0 && (
            <Link href="/analytics" isStandalone type="supporting">{`${operator.unreviewed} unreviewed`}</Link>
          )}
        </HStack>
      )}
      {!isNarrow && <span className="board-header__reviewed"><Badge variant="highlight" label="AI-REVIEWED" /></span>}
      {isAuthed ? (
        // Secondary: on the board the main fill is the detail pane's application action only.
        <Button
          variant="secondary"
          label={hasProfile ? "Résumé" : "Set up profile"}
          icon={hasProfile ? <Icon icon={Pencil} /> : undefined}
          onClick={onOpenProfile}
        />
      ) : (
        <HStack gap={2} vAlign="center">
          <Link href="/login" isStandalone>Sign in</Link>
          <Button href="/signup" variant="primary" label="Sign up" />
        </HStack>
      )}
    </>
  );

  return (
    <AppHeader
      current="board"
      email={viewerEmail}
      isAdmin={isAdmin}
      compact={isNarrow}
      showAccount={isAuthed}
      showNavigation={isAuthed}
      center={searchControl}
      actions={actions}
    />
  );
}
