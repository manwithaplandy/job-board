"use client";

import type { RefObject } from "react";
import { Search } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { TextInput } from "@astryxdesign/core/TextInput";
import { AppHeader } from "@/components/shell/AppHeader";

export interface HeaderProps {
  search: string;
  onSearch: (value: string) => void;
  isNarrow?: boolean;
  searchRef?: RefObject<HTMLInputElement | null>;
}

/**
 * The public board's header: the brand, the role search, and the way in. It is the shared
 * AppHeader with the board's search in its centre and, at its end, the AI-REVIEWED mark and
 * Sign in / Sign up. The mark hides at 1280px and below; on a phone the search takes its own
 * row under the brand and actions (board-layout.css).
 */
export function Header({ search, onSearch, isNarrow = false, searchRef }: HeaderProps) {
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
      {!isNarrow && <span className="board-header__reviewed"><Badge variant="highlight" label="AI-REVIEWED" /></span>}
      <HStack gap={2} vAlign="center">
        <Link href="/login" isStandalone>Sign in</Link>
        <Button href="/signup" variant="primary" label="Sign up" />
      </HStack>
    </>
  );

  return (
    <AppHeader
      current="board"
      email={null}
      compact={isNarrow}
      showAccount={false}
      showNavigation={false}
      center={searchControl}
      actions={actions}
    />
  );
}
