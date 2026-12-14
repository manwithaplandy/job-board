"use client";

import { useRef, useState } from "react";
import { DropdownMenu, DropdownMenuDivider, DropdownMenuGroup, DropdownMenuItem } from "@astryxdesign/core/DropdownMenu";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Text } from "@astryxdesign/core/Text";
import { MENU_MAX_HEIGHT } from "@/components/ui/menuSize";
import { InviteModal } from "./InviteModal";

export interface AccountMenuProps {
  email: string | null;
  // The account popup remains account-specific at every viewport. Responsive primary
  // navigation is owned by AppNavMenu, a separate affordance in the shared header.
  current?: "profile" | "billing" | "admin";
  // True only for ADMIN_EMAILS viewers (computed server-side from verified claims):
  // reveals an "Admin" link to the otherwise-unadvertised /admin console. Non-admins
  // are never passed true, so the link never renders — and the /admin pages re-gate
  // regardless, so this is purely a discoverability affordance, not the access control.
  isAdmin?: boolean;
}

const pageIf = (isCurrent: boolean) => (isCurrent ? ("page" as const) : undefined);

// The account menu-button, on Astryx's DropdownMenu: an initials avatar (IconButton, the theme's `avatar` variant: a muted circle) opens
// a role=menu popover, by pointer or keyboard (Enter, Space, the arrow keys); arrow keys
// move through the rows; Escape, an outside click or choosing a row closes it and returns
// focus to the trigger. The email names the account rows (a group heading, not a row; a
// DropdownMenu header would turn the popup into a dialog).
//
// Sign out MUST stay a real form POST (not fetch/link/action): /auth/signout has a CSRF
// guard that 403s programmatic POSTs. Its row submits the same-origin form below with
// requestSubmit(), which is an ordinary form submission (a top-level navigation POST,
// sec-fetch-site "same-origin"), the same request the old submit button sent.
export function AccountMenu({ email, current, isAdmin = false }: AccountMenuProps) {
  const [inviteOpen, setInviteOpen] = useState(false);
  const signOutForm = useRef<HTMLFormElement>(null);
  const initial = email?.[0]?.toUpperCase() ?? "•";

  return (
    <>
      <DropdownMenu
        renderTrigger={(trigger) => (
          <IconButton
            {...trigger}
            label={email ? `Account: ${email}` : "Account"}
            variant="avatar"
            icon={<Text weight="bold" color="inherit">{initial}</Text>}
          />
        )}
        presentation="popover"
        alignment="end"
        menuWidth={210}
        menuMaxHeight={MENU_MAX_HEIGHT}
      >
        <DropdownMenuGroup title={email ?? undefined}>
          <DropdownMenuItem label="Profile" href="/profile" aria-current={pageIf(current === "profile")} />
          <DropdownMenuItem label="Billing" href="/billing" aria-current={pageIf(current === "billing")} />
          <DropdownMenuItem label="Feedback" href="/feedback" />
          {/* Invite (user-sent invites) opens the modal; the action re-gates on plan
              server-side, so this is discoverability only. The modal owns its own state. */}
          <DropdownMenuItem label="Invite" onClick={() => setInviteOpen(true)} />
          {/* Admin console (ADMIN_EMAILS viewers only) — the sole UI entry point to the
              otherwise-unadvertised /admin/* pages. The pages re-gate on isAdmin. */}
          {isAdmin && <DropdownMenuItem label="Admin" href="/admin/tenants" aria-current={pageIf(current === "admin")} />}
        </DropdownMenuGroup>
        <DropdownMenuDivider />
        <DropdownMenuItem label="Sign out" onClick={() => signOutForm.current?.requestSubmit()} />
      </DropdownMenu>

      {/* The sign-out form: a real same-origin POST. Do NOT convert to a link/fetch/server action. */}
      <form ref={signOutForm} method="post" action="/auth/signout" hidden aria-hidden="true" />

      <InviteModal open={inviteOpen} onClose={() => setInviteOpen(false)} />
    </>
  );
}
