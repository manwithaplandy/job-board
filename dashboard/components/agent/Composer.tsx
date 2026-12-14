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
 *
 * While a reply streams (`busy`) or a chosen file is still uploading (`uploading`), Enter and Send
 * wait: nothing is sent and the draft stays, so a message never goes without the file it was
 * written with. Send then shows its busy face and its description says what it waits for.
 */
export const SEND_WAITS_FOR_REPLY = "A reply is on its way.";
export const SEND_WAITS_FOR_UPLOAD = "Uploading…";

export function Composer({
  value,
  onChange,
  onSend,
  disabled,
  busy,
  uploading = false,
  attachments,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: (text: string) => void;
  disabled: boolean;
  busy: boolean;
  /** A file chosen in `attachments` is still uploading. */
  uploading?: boolean;
  attachments?: ReactNode;
}) {
  const hintId = useId();
  const waitId = useId();
  const blocked = disabled || busy || uploading;
  const waitsFor = busy ? SEND_WAITS_FOR_REPLY : uploading ? SEND_WAITS_FOR_UPLOAD : null;
  const send = () => {
    if (blocked || value.trim() === "") return;
    onSend(value);
  };
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // WebKit can put focus on the shell instead of the pressed Send button.
    // Keep the next keystroke in the composer, including when the dock mounts.
    const shell = event.currentTarget.closest('main[tabindex="-1"], [role="main"][tabindex="-1"]');
    if (shell && document.activeElement === shell) {
      event.currentTarget.querySelector("textarea")?.focus({ preventScroll: true });
    }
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
            // While it waits the button keeps its width, shows its busy face and its description says why.
            aria-describedby={waitsFor ? waitId : undefined}
            variant="primary"
            isDisabled={blocked || value.trim() === ""}
            isLoading={busy || uploading}
          />
        }
      />
      <span id={waitId} className="sr-only">
        {waitsFor}
      </span>
      <Text as="p" type="supporting" color="secondary" id={hintId} className="agent-composer__hint">
        {COMPOSER_HINT}
      </Text>
    </form>
  );
}
