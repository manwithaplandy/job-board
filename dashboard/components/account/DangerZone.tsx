"use client";

import { useActionState, useState, type ComponentPropsWithoutRef } from "react";
import { useFormStatus } from "react-dom";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { deleteMyAccount, type DeleteAccountState } from "@/app/actions/account";

// The export is a file download from an API route: a plain anchor, so the browser fetches
// it once, as it always did, rather than the router prefetching and soft-navigating to it.
function PlainAnchor(props: ComponentPropsWithoutRef<"a">) {
  // The server supplies a filename for the real download. An inline sample has no response headers.
  const download = props.href?.startsWith("data:application/json,") ? "rolefit-sample.json" : undefined;
  return <a {...props} download={download} data-ui-contract-composite="the anchor an Astryx Button renders for a file download, not routed" />;
}

// Export stays ahead of deletion so a user can recover their data before erasing it.
// The confirmation is a UX guard; the server action remains the security boundary.
function DeleteAccountButton() {
  const { pending } = useFormStatus();
  return <Button type="submit" variant="destructive" label={pending ? "Deleting…" : "Delete account"} isLoading={pending} />;
}

// A plain card: the red variant tinted the surface the confirmation field sits on and its
// boundary fell to 2.3:1 (a field's boundary needs 3:1). The danger is said in the error
// badge, as the old label said it in the danger colour, and by the destructive button.
export type DeleteAction = (previous: DeleteAccountState, formData: FormData) => Promise<DeleteAccountState>;

export function DangerZone({ deleteAction = deleteMyAccount, exportHref = "/api/account/export" }: { deleteAction?: DeleteAction; exportHref?: string }) {
  const [state, action] = useActionState<DeleteAccountState, FormData>(deleteAction, null);
  const [confirm, setConfirm] = useState("");
  return (
    <Card>
      <VStack gap={4}>
        <div><Badge variant="error" label="Danger zone" /></div>

        <VStack gap={2} align="start">
          <Text as="div" weight="bold">Export my data</Text>
          <Text as="p" type="supporting">
            Download everything we hold about you (profile, reviews, generated packages, and
            links to your uploaded résumé files) as a JSON file.
          </Text>
          <Button as={PlainAnchor} href={exportHref} variant="secondary" label="Export my data" />
        </VStack>

        <Divider />

        <VStack gap={2}>
          <Text as="div" weight="bold">Delete my account</Text>
          <Text as="p" type="supporting">
            Permanently deletes your profile, reviews, generated application packages, and
            archived résumé files, and cancels any active subscription. This cannot be undone.
            Type <strong>DELETE</strong> to confirm.
          </Text>
          <form action={action}>
            <HStack gap={3} align="end" wrap="wrap">
              <TextInput
                htmlName="confirm"
                label="Confirmation"
                placeholder="DELETE"
                autoComplete="off"
                aria-label="Type DELETE to confirm account deletion"
                value={confirm}
                onChange={setConfirm}
                status={state?.error ? { type: "error", message: state.error } : undefined}
                width={280}
              />
              <DeleteAccountButton />
            </HStack>
          </form>
        </VStack>
      </VStack>
    </Card>
  );
}
