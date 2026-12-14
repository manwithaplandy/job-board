// @vitest-environment jsdom
// Task 3.8 (spec S12, G8): the admin switch for code views. The label and the help line are fixed
// strings; the saved field is still agentVariant3Enabled.
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const action = vi.hoisted(() => ({
  saveAgentSettingsAction: vi.fn<(input: unknown) => Promise<{ ok: true } | { ok: false; error: string }>>(async () => ({ ok: true })),
}));
// The real action is never reached: the component is handed the stub as its `action` prop.
vi.mock("@/app/actions/adminSettings", () => ({ saveAgentSettingsAction: vi.fn() }));

import { AgentSettings, CODE_VIEWS_HELP, CODE_VIEWS_LABEL } from "./AgentSettings";

const initial = {
  agentEnabled: true,
  agentBackgroundEnabled: true,
  agentVariant3Enabled: true,
  agentDailyCeilingMicros: 2_000_000,
  agentMonthlyCeilingMicros: 20_000_000,
};

afterEach(() => {
  cleanup();
  action.saveAgentSettingsAction.mockClear();
});

describe("AgentSettings: the code view switch", () => {
  test("the strings are the spec's", () => {
    expect(CODE_VIEWS_LABEL).toBe("Code views");
    expect(CODE_VIEWS_HELP).toBe(
      "Lets the assistant build custom interactive views that run in a locked-down frame. Off: none are made, edited or shown.",
    );
  });

  test("the switch is labelled Code views, carries its help line, and the old label is gone", () => {
    render(<AgentSettings initial={initial} action={action.saveAgentSettingsAction} />);
    const select = screen.getByRole("combobox", { name: CODE_VIEWS_LABEL });
    expect(screen.getByText(CODE_VIEWS_HELP)).toBeTruthy();
    expect(select.getAttribute("aria-describedby")).toContain(screen.getByText(CODE_VIEWS_HELP).id);
    expect(screen.queryByText("Variant 3")).toBeNull();
  });

  // Task M fix round 1, D5: the help line is under the control, not between its label and the control, so the three
  // switches' labels share a line and their controls the next (it stays the control's description).
  test("the help line comes after the Code views control, and no switch is pushed to the bottom of its cell", () => {
    const { container } = render(<AgentSettings initial={initial} action={action.saveAgentSettingsAction} />);
    const select = screen.getByRole("combobox", { name: CODE_VIEWS_LABEL });
    const help = screen.getByText(CODE_VIEWS_HELP);
    expect(select.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING, "the help follows the control").toBeTruthy();
    expect(select.getAttribute("aria-describedby")?.split(/\s+/)).toContain(help.id);
    expect(container.querySelectorAll(".admin-fields--agent > .admin-fields__end")).toHaveLength(0);
  });

  test("turning it off saves agentVariant3Enabled false", async () => {
    render(<AgentSettings initial={initial} action={action.saveAgentSettingsAction} />);
    fireEvent.click(screen.getByRole("combobox", { name: CODE_VIEWS_LABEL }));
    fireEvent.click(screen.getAllByRole("option", { name: "Off", hidden: true })[2]);
    fireEvent.click(screen.getByRole("button", { name: /save agent settings/i }));
    await waitFor(() => expect(action.saveAgentSettingsAction).toHaveBeenCalledTimes(1));
    expect(action.saveAgentSettingsAction).toHaveBeenCalledWith(expect.objectContaining({ agentVariant3Enabled: false }));
  });

  test("saves the ceilings in micro-dollars from what was typed", async () => {
    render(<AgentSettings initial={initial} action={action.saveAgentSettingsAction} />);
    const daily = screen.getByRole("spinbutton", { name: "Daily ceiling per user ($)" });
    fireEvent.change(daily, { target: { value: "3.5" } });
    fireEvent.blur(daily);
    const monthly = screen.getByRole("spinbutton", { name: "Monthly ceiling per user ($)" });
    fireEvent.change(monthly, { target: { value: "40" } });
    fireEvent.blur(monthly);
    fireEvent.click(screen.getByRole("button", { name: /save agent settings/i }));
    await waitFor(() => expect(action.saveAgentSettingsAction).toHaveBeenCalledTimes(1));
    expect(action.saveAgentSettingsAction).toHaveBeenCalledWith(
      expect.objectContaining({ agentDailyCeilingMicros: 3_500_000, agentMonthlyCeilingMicros: 40_000_000 }),
    );
  });

  test("a failed save shows its error beside the button, and a double press sends one request", async () => {
    action.saveAgentSettingsAction.mockResolvedValueOnce({ ok: false, error: "Ceiling too high." });
    render(<AgentSettings initial={initial} action={action.saveAgentSettingsAction} />);
    const save = screen.getByRole("button", { name: /save agent settings/i });
    fireEvent.click(save);
    fireEvent.click(save);
    expect((await screen.findByText("Ceiling too high.")).closest("[role=alert]")).toBeTruthy();
    expect(action.saveAgentSettingsAction).toHaveBeenCalledTimes(1);
  });
});
