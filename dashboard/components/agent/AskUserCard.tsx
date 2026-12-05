"use client";

import { useRef, useState } from "react";
import { IntakeQuestionsBlock, type IntakeAnswer } from "@/components/agent/blocks/IntakeQuestionsBlock";
import { answersText } from "@/lib/agent/actions/answerText";
import { z } from "zod";

// The agent's questions (ask_user), drawn in the chat where they were asked (spec 10 S9.2).
// The questions are the agent's plain text; the answers are the user's own, typed or picked
// in IntakeQuestionsBlock's fixed controls, and go out as one ordinary user message.

// The shape of one ask_user question, read with a total parse. The tool's own schema
// (askUserInput) holds the full rules, but it lives with server code the browser cannot
// import, so the card re-reads the part's input here, the way AgentChat reads the rest.
const questionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  kind: z.enum(["choice", "multi", "text", "locations"]),
  options: z.array(z.string()).optional(),
});
export const askUserQuestionsSchema = z.object({ questions: z.array(questionSchema).min(1) });
export type AskUserQuestion = z.infer<typeof questionSchema>;

export function AskUserCard({
  questions,
  disabled,
  onSend,
}: {
  questions: AskUserQuestion[];
  /** A turn is running, a later message exists, or the page cannot send. */
  disabled: boolean;
  onSend: (text: string) => void;
}) {
  // Once answered, the card stays answered. The ref makes that synchronous, so two presses in one
  // tick send once; the state only draws it.
  const submitted = useRef(false);
  const [answered, setAnswered] = useState(false);
  const submit = (answers: IntakeAnswer[]) => {
    if (submitted.current || disabled) return;
    submitted.current = true;
    setAnswered(true);
    onSend(answersText(answers));
  };
  return <IntakeQuestionsBlock block={{ type: "IntakeQuestions", questions }} onSubmitAll={submit} disabled={disabled || answered} />;
}
