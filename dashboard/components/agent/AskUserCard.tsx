"use client";

import { useEffect, useRef, useState } from "react";
import { IntakeQuestionsBlock, type IntakeAnswer } from "@/components/agent/blocks/IntakeQuestionsBlock";
import { Alert } from "@/components/ui/SystemStates";
import { answersText } from "@/lib/agent/actions/answerText";
import { AGENT_TEXT_MAX } from "@/lib/agent/request";
import type { z } from "zod";
import type { AskUserInputSchema } from "@/lib/agent/surfaces/v1/intakeQuestions";

// The agent's questions (ask_user), drawn in the chat where they were asked (spec 10 S9.2).
// The questions are the agent's plain text; the answers are the user's own, typed or picked
// in IntakeQuestionsBlock's fixed controls, and go out as one ordinary user message.

export type AskUserQuestion = z.infer<typeof AskUserInputSchema>["questions"][number];

/** Why the answers were not sent: together they are longer than one message may be (AGENT_TEXT_MAX). */
export const ANSWERS_TOO_LONG = (over: number) =>
  `Your answers are too long to send. Shorten them by ${over} ${over === 1 ? "character" : "characters"}.`;

export function AskUserCard({
  questions,
  disabled,
  followed,
  takenBack,
  onSend,
}: {
  questions: AskUserQuestion[];
  /** A turn is running, a later message exists, or the page cannot send. */
  disabled: boolean;
  /** A later message exists in the chat: once the answers are sent, that is their message. */
  followed: boolean;
  /** How many sent messages the page has taken back out because the route stored nothing. */
  takenBack: number;
  onSend: (text: string) => void;
}) {
  // `takenBack` when the answers went out, or null while the card is open. A send the route
  // refuses stores nothing and the page takes the message back out (AgentChat's onError), so a
  // card whose answers went out opens again, with the same answers, once a message is taken back
  // and none follows it. State adjusted during render.
  const [sentAt, setSentAt] = useState<number | null>(null);
  if (sentAt !== null && takenBack !== sentAt && !followed) setSentAt(null);
  // Once handed over, the card sends no more until it opens again. The ref makes that synchronous,
  // so two presses in one tick send once; the state only draws it.
  const submitted = useRef(false);
  useEffect(() => {
    if (sentAt === null) submitted.current = false;
  }, [sentAt]);
  // How many characters too long the last press was; 0 when it was not.
  const [over, setOver] = useState(0);
  const submit = (answers: IntakeAnswer[]) => {
    if (submitted.current || disabled) return;
    const text = answersText(answers);
    // The route takes at most AGENT_TEXT_MAX characters: longer answers are not sent, and the card
    // stays open to shorten them.
    if (text.length > AGENT_TEXT_MAX) {
      setOver(text.length - AGENT_TEXT_MAX);
      return;
    }
    submitted.current = true;
    setOver(0);
    setSentAt(takenBack);
    onSend(text);
  };
  return (
    <>
      <IntakeQuestionsBlock block={{ type: "IntakeQuestions", questions }} onSubmitAll={submit} answered={sentAt !== null} disabled={disabled} />
      {over > 0 && <Alert tone="danger">{ANSWERS_TOO_LONG(over)}</Alert>}
    </>
  );
}
