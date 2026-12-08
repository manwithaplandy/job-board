"use client";
import { useState } from "react";
import { FormLayout } from "@astryxdesign/core/FormLayout";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { VStack } from "@astryxdesign/core/VStack";
import { Button } from "@astryxdesign/core/Button";
import { submitFeedback } from "@/app/feedback/actions";
import { FEEDBACK_MAX_LENGTH } from "@/lib/feedback";
import { Alert } from "@/components/ui/SystemStates";

const KINDS = [
  { value: "issue", label: "Issue" },
  { value: "criticism", label: "Criticism" },
  { value: "feature_request", label: "Feature request" },
];

// Astryx sets aria-required only; the native attribute keeps the browser refusing an empty message.
const NATIVE_REQUIRED: { required: boolean } = { required: true };

export function FeedbackForm() {
  const [kind, setKind] = useState("issue");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  return <form onSubmit={async event => {
    event.preventDefault();
    if (pending) return;
    setPending(true); setError(null); setSent(false);
    try {
      const result = await submitFeedback({kind, message});
      if (result.ok) { setMessage(""); setSent(true); }
      else setError(result.error);
    } catch { setError("Feedback could not be sent. Please try again."); }
    finally { setPending(false); }
  }}>
    <VStack gap={4}>
      <FormLayout defaultOptionality="required">
      <Selector label="Feedback type" options={KINDS} value={kind} onChange={value => { if (value) setKind(value); }} isDisabled={pending} isRequired />
      <TextArea label="Message" description="Up to 4000 characters. Please leave out passwords and sensitive personal information." value={message} onChange={setMessage} htmlMaxLength={FEEDBACK_MAX_LENGTH} rows={8} isRequired {...NATIVE_REQUIRED} isDisabled={pending} />
      </FormLayout>
      <Text as="p">You can send up to 5 messages per hour. Your feedback is shared privately with the team.</Text>
      {error && <Alert tone="danger">{error}</Alert>}
      {/* A live region that is always present, so the confirmation is announced when it appears. */}
      <Text as="p" role="status" aria-live="polite" color="accent">{sent ? "Thank you. Your feedback has been received." : ""}</Text>
      <Button type="submit" variant="primary" label="Send feedback" isLoading={pending} />
    </VStack>
  </form>;
}
