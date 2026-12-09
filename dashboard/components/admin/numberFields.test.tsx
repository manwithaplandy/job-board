// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { parseNumberText, ruleMessage } from "./useNumberField";

// Every number field in the admin roots, one table: a value that is empty, not a number, not whole where a whole
// number is required, or outside the range is never turned into another number and never sent. The field says what
// is allowed, and keeps focus; a valid number is sent exactly. (The browser spec, tests/theme/secondary.spec.ts, runs
// the same table with real key presses; this one pins each component's wiring in jsdom.)

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/actions/adminSettings", () => ({ setInviteAllowanceAction: vi.fn(), saveInviteSettingsAction: vi.fn(), saveAgentSettingsAction: vi.fn() }));
vi.mock("@/app/actions/invites", () => ({ createInviteAction: vi.fn() }));
vi.mock("@/app/actions/classification", () => ({ launchClassificationJob: vi.fn(), cancelClassificationJob: vi.fn() }));

import { AgentSettings } from "./AgentSettings";
import { AllowanceEditor } from "./AllowanceEditor";
import { PlanOverrideControl } from "./PlanOverrideControl";
import { ClassificationLauncher } from "./ClassificationLauncher";
import { InviteGenerator } from "./InviteGenerator";
import { InviteSettings } from "./InviteSettings";

afterEach(cleanup);

const makeStub = () => vi.fn(async (_input?: unknown) => ({ ok: true as const }));
type Stub = ReturnType<typeof makeStub>;
const AGENT = { agentEnabled: true, agentBackgroundEnabled: true, agentVariant3Enabled: false, agentDailyCeilingMicros: 2_000_000, agentMonthlyCeilingMicros: 20_000_000 };
const COUNTS = { unclassified: 10_000, unknownRepass: 500, all: 29_412 };

type Row = {
  name: string;
  label: string;
  button: string;
  min: number;
  max: number;
  integer: boolean;
  /** Enter in the field submits (the launcher is not a form). */
  enter: boolean;
  /** The number the stub received. */
  sent: (input: never) => number;
  scale?: number;
  mount: (stub: Stub) => ReactElement;
};

const ROWS: Row[] = [
  { name: "AllowanceEditor", label: "Invites left", button: "Set", min: 0, max: 1000, integer: true, enter: true, sent: (i: { remaining: number }) => i.remaining, mount: (stub) => <AllowanceEditor userId="u1" remaining={3} defaultAllowance={3} action={stub as never} /> },
  { name: "InviteGenerator", label: "Max uses", button: "Generate invite", min: 1, max: 1000, integer: true, enter: true, sent: (i: { maxUses: number }) => i.maxUses, mount: (stub) => <InviteGenerator action={(async (input: unknown) => { stub(input); return { ok: true as const, code: "RF-1" }; }) as never} /> },
  { name: "InviteSettings", label: "Default invites/user", button: "Save settings", min: 0, max: 1000, integer: true, enter: true, sent: (i: { defaultAllowance: number }) => i.defaultAllowance, mount: (stub) => <InviteSettings initialCompPlan="standard" initialDefaultAllowance={3} action={stub as never} /> },
  { name: "AgentSettings daily", label: "Daily ceiling per user ($)", button: "Save agent settings", min: 0, max: 1000, integer: false, enter: true, scale: 1_000_000, sent: (i: { agentDailyCeilingMicros: number }) => i.agentDailyCeilingMicros, mount: (stub) => <AgentSettings initial={AGENT} action={stub as never} /> },
  { name: "AgentSettings monthly", label: "Monthly ceiling per user ($)", button: "Save agent settings", min: 0, max: 1000, integer: false, enter: true, scale: 1_000_000, sent: (i: { agentMonthlyCeilingMicros: number }) => i.agentMonthlyCeilingMicros, mount: (stub) => <AgentSettings initial={AGENT} action={stub as never} /> },
  { name: "ClassificationLauncher", label: "Company cap", button: "Launch classification", min: 1, max: 50000, integer: true, enter: false, sent: (i: { cap: number }) => i.cap, mount: (stub) => <ClassificationLauncher models={[]} counts={COUNTS} launchAction={stub as never} /> },
];

// The app announces through one live region kept on the body, which remembers the last words across tests: what is on
// show is what is outside it.
const shown = (text: string) => screen.queryAllByText(text).filter((el) => !el.closest("[data-astryx-live-region]"));

const message = (r: Row) => ruleMessage({ min: r.min, max: r.max, integer: r.integer, step: r.integer ? undefined : 0.01 });

function press(r: Row, how: "button" | "Enter") {
  const input = screen.getByRole("spinbutton", { name: r.label });
  if (how === "button") fireEvent.click(screen.getByRole("button", { name: r.button }));
  else {
    const form = input.closest("form");
    if (form) fireEvent.submit(form);
    else fireEvent.keyDown(input, { key: "Enter" });
  }
}

describe.each(ROWS)("$name: the $label field", (r) => {
  const refused = [
    ["", "empty"],
    ["abc", "not a number"],
    ["1e3", "an exponent: the button and Enter refuse it alike"],
    ...(r.integer ? [["2.5", "a fraction"]] : []),
    [String(r.min - 1), "below the minimum"],
    [String(r.max + 1), "above the maximum"],
  ];
  const hows = r.enter ? (["button", "Enter"] as const) : (["button"] as const);

  describe.each(hows)("pressed by %s", (how) => {
    test.each(refused)("%j (%s) sends nothing, says what is allowed, keeps focus and the typed text", async (text) => {
      const stub = makeStub();
      render(r.mount(stub));
      const input = screen.getByRole("spinbutton", { name: r.label }) as HTMLInputElement;
      fireEvent.change(input, { target: { value: text } });
      press(r, how);
      await waitFor(() => expect(shown(message(r))).toHaveLength(1));
      expect(stub).not.toHaveBeenCalled();
      await waitFor(() => expect(document.activeElement).toBe(input));
      expect(input.value).toBe(text);
      expect(input.getAttribute("aria-invalid")).toBe("true");
      expect(shown("Saved.")).toHaveLength(0);
    });
  });

  test.each(hows)("a valid number is sent exactly, pressed by %s", async (how) => {
    const stub = makeStub();
    render(r.mount(stub));
    const typed = r.integer ? String(r.min + 3) : "2.5";
    fireEvent.change(screen.getByRole("spinbutton", { name: r.label }), { target: { value: typed } });
    press(r, how);
    await waitFor(() => expect(stub).toHaveBeenCalledTimes(1));
    expect(r.sent(stub.mock.calls[0][0] as never)).toBeCloseTo(Number(typed) * (r.scale ?? 1), 5);
    expect(shown(message(r))).toHaveLength(0);
  });

  test("the bounds themselves are valid", async () => {
    for (const edge of [r.min, r.max]) {
      const stub = makeStub();
      const view = render(r.mount(stub));
      fireEvent.change(screen.getByRole("spinbutton", { name: r.label }), { target: { value: String(edge) } });
      press(r, "button");
      await waitFor(() => expect(stub).toHaveBeenCalledTimes(1));
      expect(r.sent(stub.mock.calls[0][0] as never)).toBe(edge * (r.scale ?? 1));
      view.unmount();
    }
  });
});

describe("two ceilings: both are checked, nothing is sent unless both are good", () => {
  test("a bad monthly ceiling stops a good daily one, and says so under the monthly field", async () => {
    const stub = makeStub();
    render(<AgentSettings initial={AGENT} action={stub as never} />);
    fireEvent.change(screen.getByRole("spinbutton", { name: "Daily ceiling per user ($)" }), { target: { value: "4" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Monthly ceiling per user ($)" }), { target: { value: "-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save agent settings" }));
    await waitFor(() => expect(shown("Enter a number from 0 to 1000, with up to 2 decimal places.")).toHaveLength(1));
    expect(stub).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("spinbutton", { name: "Monthly ceiling per user ($)" })));
  });
});

describe("the fraction is judged on the text, before it becomes a number", () => {
  const whole = { min: 0, max: 1000, integer: true };
  const cents = { min: 0, max: 1000, integer: false, step: 0.01 };
  test.each(["1000.00000000000001", "5.01", "0.5", "7.0000001", "1.000000000000000000001"])("%j is no whole number", (text) => {
    expect(parseNumberText(text, whole)).toBeNull();
  });
  test.each([["5.0", 5], ["5.", 5], ["1000.000", 1000]] as const)("%j is still the whole number %d", (text, n) => {
    expect(parseNumberText(text, whole)).toBe(n);
  });
  test.each(["12.505", "0.0000004", "0.001", "3.141"])("%j has more than the cent", (text) => {
    expect(parseNumberText(text, cents)).toBeNull();
  });
  test.each([["12.50", 12.5], ["12.500", 12.5], ["0.01", 0.01], ["7", 7], [".5", 0.5]] as const)("%j is %d to the cent", (text, n) => {
    expect(parseNumberText(text, cents)).toBe(n);
  });
  test("the message says the precision in words, in one wording", () => {
    expect(ruleMessage(cents)).toBe("Enter a number from 0 to 1000, with up to 2 decimal places.");
    expect(ruleMessage(whole)).toBe("Enter a whole number from 0 to 1000.");
  });
  test("the press sends nothing for either string, and the field says why", async () => {
    for (const [name, text, message] of [["Max uses", "1000.00000000000001", "Enter a whole number from 1 to 1000."], ["Daily ceiling per user ($)", "0.0000004", "Enter a number from 0 to 1000, with up to 2 decimal places."]] as const) {
      const stub = makeStub();
      const view = render(name === "Max uses" ? <InviteGenerator action={(async (input: unknown) => { stub(input); return { ok: true as const, code: "RF-1" }; }) as never} /> : <AgentSettings initial={AGENT} action={stub as never} />);
      fireEvent.change(screen.getByRole("spinbutton", { name }), { target: { value: text } });
      fireEvent.click(screen.getByRole("button", { name: name === "Max uses" ? "Generate invite" : "Save agent settings" }));
      await waitFor(() => expect(shown(message)).toHaveLength(1));
      expect(stub).not.toHaveBeenCalled();
      view.unmount();
    }
  });
});

describe("the one parser", () => {
  const whole = { min: 0, max: 1000, integer: true };
  const decimal = { min: 0, max: 1000, integer: false };
  test.each(["1e3", "1E3", "1e-2", "0x10", "Infinity", "NaN", "--1", "1..2", "1,00", ",100", "1 000", "", " ", ".", "+", "-"])("%j is no number", (text) => {
    expect(parseNumberText(text, decimal)).toBeNull();
  });
  test.each([["7", 7], [" 5 ", 5], ["05", 5], ["1,000", 1000], ["2.5", 2.5], [".5", 0.5], ["+3", 3]] as const)("%j is %d where decimals are allowed", (text, n) => {
    expect(parseNumberText(text, decimal)).toBe(n);
  });
  // Astra's re-review of round 5: a grouped number may end in a bare point, as an ungrouped one may ("1000." is 1000).
  test.each([["1,000.", 1000], ["+1,000.", 1000], ["1000.", 1000], ["1,000.0", 1000], ["1,000.5", 1000.5]] as const)("%j is %d (a grouped number with a trailing point or fraction)", (text, n) => {
    expect(parseNumberText(text, { min: 0, max: 2000, integer: false })).toBe(n);
  });
  test("a fraction is no whole number", () => {
    expect(parseNumberText("2.5", whole)).toBeNull();
    expect(parseNumberText("2.0", whole)).toBe(2);
  });
});

describe("a tenants row's two Set buttons are told apart by name", () => {
  // Local re-check 5: each row had two buttons named just "Set". The visible word stays "Set"; the name says which.
  test("Invites left's Set and the plan override's Set are named with what they set and the tenant", () => {
    render(<><AllowanceEditor userId="u1" who="ada@example.com" remaining={3} defaultAllowance={3} action={makeStub() as never} /><PlanOverrideControl userId="u1" who="ada@example.com" plan="" expiresAt="" note="" action={makeStub() as never} /></>);
    expect(screen.getByRole("button", { name: "Set invites left for ada@example.com" }).textContent).toContain("Set");
    expect(screen.getByRole("button", { name: "Set plan override for ada@example.com" }).textContent).toContain("Set");
  });
});

describe("AllowanceEditor in a table: the refusal goes to the row notice, not under the narrow cell", () => {
  test("a refusal is handed to onNotice (text and a key), the field is described by the message, correcting clears it", async () => {
    const stub = makeStub();
    const onNotice = vi.fn();
    render(<AllowanceEditor userId="u1" remaining={3} defaultAllowance={3} action={stub as never} onNotice={onNotice} />);
    const input = screen.getByRole("spinbutton", { name: "Invites left" }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith("u1", "refusal", { text: "Enter a whole number from 0 to 1000.", key: 0 }));
    expect(stub).not.toHaveBeenCalled();
    // In the table the notice row's alert is the one place the words are shown and announced: the field is invalid and points at
    // that alert (the table renders it with this id); its own status holds no words (Astryx would announce them a second time).
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect((input.getAttribute("aria-describedby") ?? "").split(/\s+/)).toContain("tenant-notice-refusal-u1");
    expect(screen.queryByText("Enter a whole number from 0 to 1000.")).toBeNull();
    expect(screen.queryByText("Invalid number")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith("u1", "refusal", { text: "Enter a whole number from 0 to 1000.", key: 1 }));
    fireEvent.change(input, { target: { value: "7" } });
    fireEvent.keyDown(input, { key: "7" });
    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith("u1", "refusal", null));
  });

  test("a failed save is handed to onNotice as the allowance notice (a new key each failure), and not shown in the cell", async () => {
    const stub = vi.fn(async () => ({ ok: false as const, error: "no" }));
    const onNotice = vi.fn();
    render(<AllowanceEditor userId="u1" remaining={3} defaultAllowance={3} action={stub as never} onNotice={onNotice} />);
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith("u1", "allowance", { text: "Couldn't save invites left. Please try again.", key: 1 }));
    expect(screen.queryByText(/Couldn.t save invites left/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith("u1", "allowance", { text: "Couldn't save invites left. Please try again.", key: 2 }));
  });
});
