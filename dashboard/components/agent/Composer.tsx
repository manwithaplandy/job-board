"use client";

import { useId, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import { ChatComposer } from "@astryxdesign/core/Chat";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { AGENT_TEXT_MAX } from "@/lib/agent/request";

export const COMPOSER_HINT = "Enter to send, Shift+Enter for a new line.";
export const COMPOSER_PLACEHOLDER = "Ask about your jobs, companies or profile";

/**
 * The message box: Astryx's ChatComposer shell holding a text box that grows to a few lines,
 * the attach control and Send. Enter sends, Shift+Enter adds a line, blank text never sends.
 * The "Message" label is kept for assistive technology but hidden; the key hint is a small line
 * under the box that the text box names as its description.
 *
 * The input is Astryx's TextArea rather than ChatComposerInput: the composer keeps a real
 * textarea (its native maxlength, its value, Enter and Shift+Enter as today). The form owns
 * the submit, so Send is a submit button and Enter goes through the same path.
 * `attachments` is the upload target (AttachButton), in the composer's footer row.
 */
export function Composer({
  value,
  onChange,
  onSend,
  disabled,
  busy,
  attachments,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: (text: string) => void;
  disabled: boolean;
  busy: boolean;
  attachments?: ReactNode;
}) {
  const hintId = useId();
  const blocked = disabled || busy;
  const send = () => {
    if (blocked || value.trim() === "") return;
    onSend(value);
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    send();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  };
  return (
    <form className="agent-composer" data-agent="composer" onSubmit={onSubmit}>
      <ChatComposer
        elevation="none"
        density="compact"
        value={value}
        onChange={onChange}
        onSubmit={send}
        isDisabled={disabled}
        className="agent-composer__box"
        input={
          <TextArea
            label="Message"
            isLabelHidden
            placeholder={COMPOSER_PLACEHOLDER}
            aria-describedby={hintId}
            value={value}
            onChange={(next) => onChange(next)}
            onKeyDown={onKeyDown}
            htmlMaxLength={AGENT_TEXT_MAX}
            rows={1}
            isDisabled={disabled}
            containerClassName="agent-composer__field"
            controlClassName="agent-composer__control"
          />
        }
        footerActions={attachments}
        sendButton={
          <Button
            type="submit"
            label="Send"
            // While a reply streams the button keeps its face (no width change) and says why it waits.
            aria-label={busy ? "Waiting for the reply" : undefined}
            variant="primary"
            isDisabled={blocked || value.trim() === ""}
            isLoading={busy}
          />
        }
      />
      <Text as="p" type="supporting" color="secondary" id={hintId} className="agent-composer__hint">
        {COMPOSER_HINT}
      </Text>
    </form>
  );
}
