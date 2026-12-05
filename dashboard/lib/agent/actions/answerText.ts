// The text of an answer to one of the agent's questions: the message the `answer` intent
// sends and the line AskUserCard sends for each question it holds. Pure, so the client
// imports it (describe.ts reads the database and is server only).

export type Answer = { questionId: string; value: string | string[] };

/** One answer as a line of the user's message. */
export function answerText(questionId: string, value: string | string[]): string {
  return `Answer to ${questionId}: ${Array.isArray(value) ? value.join(", ") : value}`;
}

/** Every answer of a card, one line each, in the order given. */
export function answersText(answers: Answer[]): string {
  return answers.map((a) => answerText(a.questionId, a.value)).join("\n");
}
