// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";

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

const message = (r: Row) => `Enter ${r.integer ? "a whole number" : "a number"} from ${r.min} to ${r.max}.`;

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
    await waitFor(() => expect(shown("Enter a number from 0 to 1000.")).toHaveLength(1));
    expect(stub).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("spinbutton", { name: "Monthly ceiling per user ($)" })));
  });
});
