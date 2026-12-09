"use client";

import { useId, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import type { V1Block } from "@/lib/agent/surfaces/v1/blocks";
import { BlockActions, BlockFrame, pressedMark } from "./shared";
import type { OnIntent } from "./types";

type IntakeQuestions = Extract<V1Block, { type: "IntakeQuestions" }>;
type Question = IntakeQuestions["questions"][number];
type Value = string | string[];

/** The answer intent's caps (ANSWER_MAX and its 20 values in lib/agent/actions/intents.ts). */
export const INTAKE_ANSWER_MAX = 2000;
const VALUES_MAX = 20;

function locations(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .slice(0, VALUES_MAX);
}

/** The answer to send, or null while the question is unanswered. */
function answerOf(q: Question, raw: Value | undefined): Value | null {
  if (q.kind === "text") return typeof raw === "string" && raw.trim() !== "" ? raw.trim().slice(0, INTAKE_ANSWER_MAX) : null;
  if (q.kind === "locations") {
    const list = typeof raw === "string" ? locations(raw) : [];
    return list.length > 0 ? list : null;
  }
  if (q.kind === "choice") return typeof raw === "string" && raw !== "" ? raw : null;
  return Array.isArray(raw) && raw.length > 0 ? raw : null;
}

function OptionGroup({
  question,
  value,
  disabled,
  onChange,
}: {
  question: Question;
  value: Value | undefined;
  disabled: boolean;
  onChange: (value: Value) => void;
}) {
  const labelId = useId();
  const many = question.kind === "multi";
  const picked = Array.isArray(value) ? value : typeof value === "string" && value !== "" ? [value] : [];
  return (
    <VStack gap={2} className="agent-block-wrap">
      <Text as="p" id={labelId} weight="semibold" className="agent-block-wrap">
        {question.label}
      </Text>
      <div role="group" aria-labelledby={labelId} className="agent-block-wrap">
        <BlockActions>
        {/* The grammar refuses duplicate options; the index keeps keys unique regardless. */}
        {(question.options ?? []).map((option, i) => {
          const on = picked.includes(option);
          return (
            <Button
              key={`${i}:${option}`}
              variant="secondary"
              label={option}
              icon={pressedMark(on)}
              aria-pressed={on}
              isDisabled={disabled}
              onClick={() => {
                if (!many) onChange(on ? "" : option);
                else onChange(on ? picked.filter((p) => p !== option) : [...picked, option].slice(0, VALUES_MAX));
              }}
            />
          );
        })}
        </BlockActions>
      </div>
    </VStack>
  );
}

export type IntakeAnswer = { questionId: string; value: Value };

/**
 * The agent's short intake (spec 5(a) step 4). Labels and options are the agent's plain
 * text; the answers are the user's own, typed or picked in fixed controls. Send answers
 * is enabled once every question has an answer. It emits one answer intent per question,
 * in order, through `onIntent`; with `onSubmitAll` (the chat's AskUserCard) it hands every
 * answer over at once instead, and the caller decides whether they went out (`answered`): it
 * may refuse them (too long to send) or open the card again (the send was refused), so the
 * block keeps no lock of its own then. `disabled` locks the controls. A press sends once: the
 * guard is a ref, so two presses before a re-render still send one.
 */
export function IntakeQuestionsBlock({
  block,
  onIntent,
  onSubmitAll,
  answered = false,
  disabled = false,
}: {
  block: IntakeQuestions;
  onIntent?: OnIntent;
  onSubmitAll?: (answers: IntakeAnswer[]) => void;
  /** With `onSubmitAll`: the answers went out, so the card reads "Answers sent" and is locked. */
  answered?: boolean;
  disabled?: boolean;
}) {
  const formId = useId();
  const [values, setValues] = useState<Record<string, Value>>({});
  const [sentState, setSent] = useState(false);
  const sentRef = useRef(false);
  const sentShown = onSubmitAll ? answered : sentState;
  const sent = sentShown || disabled;
  const set = (id: string, value: Value) => setValues((v) => ({ ...v, [id]: value }));
  const answers = block.questions.map((q) => answerOf(q, values[q.id]));
  const complete = answers.every((a) => a !== null);
  const submit = () => {
    if (!complete || sent) return;
    const given: IntakeAnswer[] = [];
    block.questions.forEach((q, i) => {
      const value = answers[i];
      if (value !== null) given.push({ questionId: q.id, value });
    });
    // The caller guards its own send (AskUserCard holds a ref of its own).
    if (onSubmitAll) return onSubmitAll(given);
    if (sentRef.current) return;
    sentRef.current = true;
    for (const a of given) onIntent?.({ name: "answer", ...a });
    setSent(true);
  };
  return (
    <BlockFrame title="A few questions">
      <VStack gap={4}>
        {block.questions.map((q) => {
          const raw = values[q.id];
          const id = `${formId}-${q.id}`;
          if (q.kind === "choice" || q.kind === "multi") {
            return <OptionGroup key={q.id} question={q} value={raw} disabled={sent} onChange={(v) => set(q.id, v)} />;
          }
          if (q.kind === "locations") {
            return (
              <TextArea
                key={q.id}
                id={id}
                label={q.label}
                description="One place per line."
                rows={3}
                htmlMaxLength={INTAKE_ANSWER_MAX}
                isDisabled={sent}
                value={typeof raw === "string" ? raw : ""}
                onChange={(value) => set(q.id, value)}
              />
            );
          }
          return (
            <TextInput
              key={q.id}
              id={id}
              label={q.label}
              // TextInput has no maxLength prop; the native attribute caps typing (answerOf caps again).
              {...{ maxLength: INTAKE_ANSWER_MAX }}
              isDisabled={sent}
              value={typeof raw === "string" ? raw : ""}
              onChange={(value) => set(q.id, value)}
            />
          );
        })}
      </VStack>
      <BlockActions>
        <Button variant="primary" label={sentShown ? "Answers sent" : "Send answers"} isDisabled={!complete || sent} onClick={submit} />
      </BlockActions>
    </BlockFrame>
  );
}
