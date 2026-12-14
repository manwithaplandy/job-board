"use client";

import { useId, useRef, useState } from "react";
import { z } from "zod";
import { Paperclip } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import { InlineAlert } from "@/components/workspaces/InlineAlert";
import { AGENT_DOCUMENTS_MAX } from "@/lib/agent/request";
import { UPLOAD_ACCEPT, UPLOAD_FAILED, uploadErrorMessage } from "@/lib/uploadMessages";

export interface AttachedDocument {
  id: string;
  filename: string;
}

const uploadedSchema = z.object({ document: z.object({ id: z.uuid(), filename: z.string() }) });

/**
 * The composer's upload target (plan Task 1.20). A chosen file goes to POST
 * /api/agent/upload at once; the returned document id rides on the next message's
 * documentIds, and the loop checks it is the user's own. An upload error shows the fixed
 * message for its code, never the response's own text.
 */
export function AttachButton({
  attached,
  onAttach,
  onRemove,
  onUploadingChange,
  disabled = false,
}: {
  attached: AttachedDocument[];
  onAttach: (doc: AttachedDocument) => void;
  onRemove: (id: string) => void;
  /** Whether a chosen file is uploading: the composer's Send and Enter wait while it is (fix round 1, A5). */
  onUploadingChange?: (uploading: boolean) => void;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const full = attached.length >= AGENT_DOCUMENTS_MAX;

  const upload = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setBusy(true);
    onUploadingChange?.(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/agent/upload", { method: "POST", body });
      const json: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        setError(uploadErrorMessage(z.object({ error: z.string() }).safeParse(json).data?.error));
        return;
      }
      const parsed = uploadedSchema.safeParse(json);
      if (!parsed.success) {
        setError(UPLOAD_FAILED);
        return;
      }
      onAttach({ id: parsed.data.document.id, filename: parsed.data.document.filename });
    } catch {
      setError(UPLOAD_FAILED);
    } finally {
      setBusy(false);
      onUploadingChange?.(false);
      // Cleared in place, not remounted, so a keyboard user's focus stays on it.
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const off = disabled || busy || full;
  return (
    <div className="agent-attach" data-agent="attach">
      {/* The file posts from this input, visually hidden but focusable (keyboard users reach it by
          Tab); the round paperclip after it is its label, as the résumé upload does. While it is off
          (uploading, full, or the chat blocked) it says so with aria-disabled and refuses a press,
          rather than taking the native disabled, which would drop a keyboard user's focus to the page. */}
      <input
        ref={inputRef}
        id={inputId}
        className="agent-attach__input"
        data-ui-contract-composite="agent attach file input (visually hidden; the paperclip label is its face)"
        type="file"
        accept={UPLOAD_ACCEPT}
        aria-disabled={off || undefined}
        onClick={(e) => {
          if (off) e.preventDefault();
        }}
        onChange={(e) => void upload(off ? null : (e.currentTarget.files?.[0] ?? null))}
      />
      <label htmlFor={inputId} className="agent-attach__face" data-disabled={off ? "true" : undefined}>
        <Icon icon={Paperclip} size="sm" />
        <span className="sr-only">{busy ? "Uploading" : "Attach a file"}</span>
      </label>
      {(busy || full) && (
        <Text as="p" type="supporting" color="secondary" role="status" className="agent-attach__note">
          {busy ? "Uploading the file." : `Up to ${AGENT_DOCUMENTS_MAX} files per message.`}
        </Text>
      )}
      {attached.length > 0 && (
        <ul className="agent-attach__list" aria-label="Attached files">
          {attached.map((d) => (
            <li key={d.id} className="agent-attach__item">
              <Text type="supporting" className="agent-attach__name">{d.filename}</Text>
              <Button
                label="Remove"
                aria-label={`Remove ${d.filename}`}
                variant="ghost"
                onClick={() => {
                  // The button goes with its file: focus moves to the attach control, not the page.
                  inputRef.current?.focus();
                  onRemove(d.id);
                }}
                isDisabled={disabled}
              />
            </li>
          ))}
        </ul>
      )}
      {/* A failed upload: one alert right after the control that failed; focus stays on the input. */}
      {error && <InlineAlert>{error}</InlineAlert>}
    </div>
  );
}
