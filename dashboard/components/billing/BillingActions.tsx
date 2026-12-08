"use client";

import { useState } from "react";
import type { Plan } from "@/lib/entitlements";
import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/VStack";
import { Alert } from "@/components/ui/SystemStates";

// Client buttons for the billing page: POST to the checkout/portal routes and follow
// the returned Stripe URL. Kept tiny — all pricing/copy lives in the server page.
async function go(url: string, body?: unknown): Promise<string> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
  if (!res.ok || !data.url) throw new Error(data.error || "Something went wrong. Please try again.");
  return data.url;
}

export function SubscribeButton({ plan, current }: { plan: Plan; current: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onClick = async () => {
    setBusy(true);
    setError(null);
    try {
      window.location.href = await go("/api/stripe/checkout", { plan });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <VStack gap={2}>
      <Button
        variant={current ? "secondary" : "primary"}
        width="100%"
        onClick={onClick}
        isDisabled={busy || current}
        isLoading={busy}
        label={current ? "Current plan" : busy ? "Redirecting…" : `Subscribe to ${plan === "pro" ? "Pro" : "Standard"}`}
      />
      {error && <Alert tone="danger">{error}</Alert>}
    </VStack>
  );
}

export function ManageBillingButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onClick = async () => {
    setBusy(true);
    setError(null);
    try {
      window.location.href = await go("/api/stripe/portal");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <VStack gap={2}>
      <Button
        variant="secondary"
        onClick={onClick}
        isDisabled={busy}
        isLoading={busy}
        label={busy ? "Redirecting…" : "Manage billing"}
      />
      {error && <Alert tone="danger">{error}</Alert>}
    </VStack>
  );
}
