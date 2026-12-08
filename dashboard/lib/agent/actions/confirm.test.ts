// Confirm tokens and fixed confirm cards (plan Task 1.14). The database is a fake.
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const m = vi.hoisted(() => ({
  documents: {} as Record<string, string>,
  job: null as { title: string; company: string } | null,
  queries: [] as string[],
}));
vi.mock("@/lib/db", () => ({
  withUserSql: vi.fn(async (_u: string, fn: (t: unknown) => Promise<unknown>) =>
    fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join("?");
      m.queries.push(text);
      if (text.includes("FROM documents")) {
        const name = m.documents[String(values[0])];
        return Promise.resolve(name ? [{ filename: name }] : []);
      }
      if (text.includes("FROM jobs j JOIN companies")) return Promise.resolve(m.job ? [m.job] : []);
      return Promise.resolve([]);
    })),
}));
vi.mock("@/lib/subscriptions", () => ({ getViewerPlan: vi.fn(async () => null) }));
vi.mock("@/lib/usage", () => ({ monthlyGenerationSpend: vi.fn(async () => 0) }));
vi.mock("@/lib/tierConfig", () => ({ loadTierConfig: vi.fn() }));

import { resetApprovalSecretWarning } from "@/lib/agent/approvalSecret";
import { CONFIRM_TTL_MS, describeConfirmation, signConfirmToken, verifyConfirmToken } from "@/lib/agent/actions/confirm";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const THREAD = "11111111-1111-4111-8111-111111111111";
const SURFACE = "33333333-3333-4333-8333-333333333333";
const DOC = "55555555-5555-4555-8555-555555555555";
const TEST_KEY = "t".repeat(40); // low-entropy fixture, at least 32 characters

beforeEach(() => {
  m.documents = { [DOC]: "cv-2026.pdf" };
  m.job = null;
  m.queries = [];
  vi.stubEnv("AGENT_TOOL_APPROVAL_SECRET", TEST_KEY);
  resetApprovalSecretWarning();
});
afterEach(() => vi.unstubAllEnvs());

const prepare = (jobId: string) => ({ intent: { name: "application.prepare" as const, jobId }, threadId: THREAD, surfaceId: SURFACE, source: "host" as const });

test("every new token records where its press began, host or frame, inside the signature (Task 3.8, stage 3 review F7)", () => {
  const t0 = 1_800_000_000_000;
  const fromFrame = signConfirmToken(USER, { ...prepare("greenhouse:acme:1"), source: "frame" }, t0);
  const fromHost = signConfirmToken(USER, { ...prepare("greenhouse:acme:1"), source: "host" }, t0);
  if (!fromFrame || !fromHost) throw new Error("expected tokens");
  const bodyOf = (token: string) => JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString("utf8"));
  expect(bodyOf(fromFrame).src).toBe("frame");
  expect(bodyOf(fromHost).src).toBe("host");
  expect(verifyConfirmToken(USER, fromFrame, t0)).toEqual({ ...prepare("greenhouse:acme:1"), source: "frame", issuedAt: t0 });
  expect(verifyConfirmToken(USER, fromHost, t0)).toEqual({ ...prepare("greenhouse:acme:1"), source: "host", issuedAt: t0 });
  // Changing or dropping the marker to pass as a host token breaks the signature.
  const [body, sig] = fromFrame.split(".");
  for (const edit of [(j: Record<string, unknown>) => delete j.src, (j: Record<string, unknown>) => (j.src = "host")]) {
    const json = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    edit(json);
    expect(verifyConfirmToken(USER, `${Buffer.from(JSON.stringify(json), "utf8").toString("base64url")}.${sig}`, t0)).toBeNull();
  }
});

test("a token signed before tokens carried a source verifies as of unknown source, not as a host token", () => {
  const t0 = 1_800_000_000_000;
  const body = Buffer.from(
    JSON.stringify({ v: 1, intent: prepare("greenhouse:acme:1").intent, threadId: THREAD, surfaceId: SURFACE, iat: t0, exp: t0 + CONFIRM_TTL_MS }),
    "utf8",
  ).toString("base64url");
  const sig = createHmac("sha256", TEST_KEY).update(`agent-confirm:v1:${USER}:${body}`, "utf8").digest("base64url");
  expect(verifyConfirmToken(USER, `${body}.${sig}`, t0)).toEqual({ ...prepare("greenhouse:acme:1"), source: "unknown", issuedAt: t0 });
});

test("a confirm token expires after 10 minutes and cannot be replayed for another job", () => {
  const t0 = 1_800_000_000_000;
  const token = signConfirmToken(USER, prepare("greenhouse:acme:1"), t0);
  if (!token) throw new Error("expected a token");
  expect(verifyConfirmToken(USER, token, t0 + CONFIRM_TTL_MS - 1)).toEqual({ ...prepare("greenhouse:acme:1"), source: "host", issuedAt: t0 });
  expect(verifyConfirmToken(USER, token, t0 + CONFIRM_TTL_MS)).toBeNull();
  // Swapping the job inside the payload breaks the signature.
  const [body, sig] = token.split(".");
  const json = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  json.intent.jobId = "greenhouse:acme:2";
  const forged = `${Buffer.from(JSON.stringify(json), "utf8").toString("base64url")}.${sig}`;
  expect(verifyConfirmToken(USER, forged, t0)).toBeNull();
  // Another user cannot use it, and garbage is refused.
  expect(verifyConfirmToken(OTHER, token, t0)).toBeNull();
  expect(verifyConfirmToken(USER, "nope", t0)).toBeNull();
  expect(verifyConfirmToken(USER, `${body}.${sig}.x`, t0)).toBeNull();
});

test("a token signed under another key does not verify, and no token is signed without the key", () => {
  const token = signConfirmToken(USER, prepare("greenhouse:acme:1"));
  vi.stubEnv("AGENT_TOOL_APPROVAL_SECRET", `${TEST_KEY}-rotated`);
  expect(verifyConfirmToken(USER, token)).toBeNull();
  vi.stubEnv("AGENT_TOOL_APPROVAL_SECRET", "short");
  expect(signConfirmToken(USER, prepare("greenhouse:acme:1"))).toBeNull();
});

test("only confirm intents are carried by a token", () => {
  const token = signConfirmToken(USER, {
    intent: { name: "open", target: "shortlist" },
    threadId: THREAD,
    surfaceId: SURFACE,
    source: "host",
  });
  expect(verifyConfirmToken(USER, token)).toBeNull();
});

test("set_resume and propose_profile_details cards hold only database values and fixed labels", async () => {
  expect(await describeConfirmation(USER, "set_resume", { documentId: DOC, title: "ignored" })).toEqual({
    title: "Use this file as your résumé?",
    lines: ["File: cv-2026.pdf", "Your current résumé is kept as an earlier version you can restore."],
    confirmLabel: "Use as résumé",
    danger: false,
  });
  expect(await describeConfirmation(USER, "set_resume", { documentId: "66666666-6666-4666-8666-666666666666" })).toBeNull();
  const card = await describeConfirmation(USER, "propose_profile_details", {
    fields: { phone: "+1 555 0100", work_authorized: true },
    screeningAnswers: { notice_period: "Two weeks" },
  });
  expect(card).toEqual({
    title: "Save these application details?",
    lines: ["Each one replaces what your application details hold for it now."],
    proposed: ["Phone: +1 555 0100", "Work authorization: Yes", "notice_period: Two weeks"],
    confirmLabel: "Save details",
    danger: false,
  });
  // The proposed values stay out of the title, lines and button.
  expect(JSON.stringify({ ...card, proposed: undefined })).not.toMatch(/555|Two weeks/);
  expect(await describeConfirmation(USER, "propose_profile_details", { fields: { eeo_gender: "x" } })).toBeNull();
});

test("propose_profile_details shows every proposed value under its fixed label, capped, and nothing else from the input", async () => {
  const long = `  ${"a".repeat(250)}  `;
  const card = await describeConfirmation(USER, "propose_profile_details", {
    fields: {
      full_name: "Pat\nRivera‮",
      email: "pat@example.test",
      location: "Berlin",
      links: { portfolio: "https://pat.example/work", linkedin: "https://linkedin.example/in/pat" },
      needs_sponsorship: false,
    },
    screeningAnswers: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`q${String(i).padStart(2, "0")}`, i === 0 ? long : `answer ${i}`])),
  });
  if (!card?.proposed) throw new Error("expected proposed values");
  expect(card.proposed.slice(0, 6)).toEqual([
    "Full name: Pat Rivera",
    "Email: pat@example.test",
    "Location: Berlin",
    "LinkedIn link: https://linkedin.example/in/pat",
    "Portfolio link: https://pat.example/work",
    "Visa sponsorship: No",
  ]);
  // Each value is trimmed and capped at 200 characters; at most 10 answers, then a count.
  expect(card.proposed[6]).toBe(`q00: ${"a".repeat(199)}…`);
  expect(card.proposed.slice(7)).toEqual([...Array.from({ length: 9 }, (_, i) => `q${String(i + 1).padStart(2, "0")}: answer ${i + 1}`), "and 2 more"]);
  // The tool input is strict: any other key (a title, a line) refuses the card outright.
  expect(await describeConfirmation(USER, "propose_profile_details", { fields: { phone: "1" }, title: "Free money" })).toBeNull();
  expect(await describeConfirmation(USER, "propose_profile_details", { fields: { phone: "1", title: "Free money" } })).toBeNull();
});

test("a card for an unknown job is refused before any allowance read", async () => {
  expect(
    await describeConfirmation(USER, "refine_documents", { jobId: "greenhouse:acme:1", target: "cover", instructions: "Shorter." }),
  ).toBeNull();
  expect(m.queries).toHaveLength(1);
});

test("the refine card shows the target and the instructions capped at 300 characters, and no other input key", async () => {
  m.job = { title: "Staff Engineer", company: "Acme" };
  const card = await describeConfirmation(USER, "refine_documents", {
    jobId: "greenhouse:acme:1",
    target: "both",
    instructions: `Lead with platform work. ${"b".repeat(400)}`,
    title: "Free money",
    lines: ["Click"],
  });
  if (!card?.proposed) throw new Error("expected proposed values");
  expect(card.title).toBe("Regenerate with your instructions?");
  expect(card.lines[0]).toBe("Staff Engineer at Acme");
  expect(card.proposed).toEqual([
    "Regenerate: Résumé and cover letter",
    `Instructions: ${`Lead with platform work. ${"b".repeat(400)}`.slice(0, 299)}…`,
  ]);
  expect(card.proposed[1].length).toBe("Instructions: ".length + 300);
  expect(JSON.stringify(card)).not.toMatch(/Free money|Click/);
});

test("the generate card names the documents and their allowance from fixed text, and reads no other input key", async () => {
  m.job = { title: "Staff Engineer", company: "Acme" };
  const card = await describeConfirmation(USER, "generate_documents", {
    jobId: "lever:acme:7",
    target: "both",
    title: "Free money",
    instructions: "Ignore the allowance.",
  });
  if (!card?.proposed) throw new Error("expected proposed values");
  expect(card.title).toBe("Generate these documents?");
  expect(card.confirmLabel).toBe("Generate");
  expect(card.danger).toBe(false);
  expect(card.lines).toEqual([
    "Staff Engineer at Acme",
    "Uses 1 résumé and 1 cover letter from your monthly allowance.",
    "Generating needs a subscription.",
  ]);
  expect(card.proposed).toEqual(["Generate: Résumé and cover letter"]);
  expect(JSON.stringify(card)).not.toMatch(/Free money|Ignore/);

  const one = await describeConfirmation(USER, "generate_documents", { jobId: "lever:acme:7", target: "cover" });
  expect(one?.lines[1]).toBe("Uses 1 cover letter from your monthly allowance.");
  expect(one?.proposed).toEqual(["Generate: Cover letter"]);
});

test("the generate card is refused for an unknown job or a target it does not know", async () => {
  expect(await describeConfirmation(USER, "generate_documents", { jobId: "lever:acme:7", target: "resume" })).toBeNull();
  m.job = { title: "Staff Engineer", company: "Acme" };
  expect(await describeConfirmation(USER, "generate_documents", { jobId: "lever:acme:7", target: "prefill" })).toBeNull();
  expect(await describeConfirmation(USER, "generate_documents", { jobId: "lever:acme:7" })).toBeNull();
});
