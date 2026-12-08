import type { RefObject } from "react";
import { ButtonLink } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { AppHeader } from "@/components/shell/AppHeader";

export interface HeaderProps {
  search: string;
  onSearch: (value: string) => void;
  isNarrow?: boolean;
  searchRef?: RefObject<HTMLInputElement | null>;
}

/** The public board's header: the brand, the role search, and the way in. */
export function Header({ search, onSearch, isNarrow = false, searchRef }: HeaderProps) {
  const searchControl = (
    <label className="rf-search app-header__search">
      <Icon name="search" size={16} />
      <span className="sr-only">Search roles</span>
      <input
        data-ui-contract-composite="board search field"
        ref={searchRef}
        type="search"
        aria-label="Search roles"
        value={search}
        onChange={(event) => onSearch(event.target.value)}
        placeholder="Search roles, companies, locations…"
      />
    </label>
  );

  const actions = (
    <>
      {!isNarrow && <span className="app-header__reviewed-badge">AI-REVIEWED</span>}
      <div className="app-header__auth-actions">
        <ButtonLink href="/login" variant="text-link" size="sm">Sign in</ButtonLink>
        <ButtonLink href="/signup" variant="primary" size="sm">Sign up</ButtonLink>
      </div>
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
