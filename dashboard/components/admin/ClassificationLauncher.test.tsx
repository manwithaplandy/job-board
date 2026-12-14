// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render as renderRaw, screen, waitFor, within } from "@testing-library/react";

// The launcher is a thin client shell over launchClassificationJob: assert on the
// live ROM estimate (recomputed client-side from the passed-down pricing) and the
// config handed to the (mocked) action — never real network (jsdom convention).

const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: nav.refresh }) }));

// No toast: a failure is shown once, by the alert beside the Launch button (a toast as well stacked over the Runs table
// on a phone), and the launcher does not use the app's toast hook at all.
vi.mock("@/components/ui/useAppToast", () => ({ useAppToast: () => { throw new Error("the launcher raises no toast"); } }));

const action = vi.hoisted(() => ({
  launchClassificationJob: vi.fn<
    (input: unknown) => Promise<{ ok: boolean; error?: string }>
  >(async () => ({ ok: true })),
}));
// The real action is never reached: the launcher is handed the stub as its `launchAction` prop.
vi.mock("@/app/actions/classification", () => ({ launchClassificationJob: vi.fn() }));

import { ClassificationLauncher } from "./ClassificationLauncher";

// Empty model catalog → pricing resolves from FALLBACK_PRICING, so the estimate is
// deterministic without a live OpenRouter fetch. NOTE the default model (ox-alpha) is
// priced at $0/token. A web search still costs $0.001 per company.
const COUNTS = { unclassified: 10_000, unknownRepass: 500, all: 29_412 };

afterEach(() => {
  cleanup();
  nav.refresh.mockClear();
  action.launchClassificationJob.mockReset();
  action.launchClassificationJob.mockResolvedValue({ ok: true });
});

const render = (ui: React.ReactElement<{ models: never[]; counts: typeof COUNTS }>) =>
  renderRaw(<ClassificationLauncher {...ui.props} launchAction={action.launchClassificationJob} />);

// An Astryx number field commits what was typed when it loses focus (or on Enter).
function typeCap(text: string) {
  const input = screen.getByRole("spinbutton", { name: "Company cap" });
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
}

function estimateText(): string {
  return screen.getByTestId("classification-estimate").textContent ?? "";
}

describe("ClassificationLauncher", () => {
  test("prices the draft before blur and launches the typed cap even when fewer companies are available", async () => {
    render(<ClassificationLauncher models={[]} counts={COUNTS} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /web search/i }));
    const input = screen.getByRole("spinbutton", { name: "Company cap" });
    fireEvent.focus(input);
    expect(estimateText()).toBe("$0.50");

    fireEvent.input(input, { target: { value: "2000" } });
    expect(estimateText()).toBe("$2.00");
    fireEvent.input(input, { target: { value: "20000" } });
    expect(estimateText()).toBe("$10.00");
    expect(screen.getByText("for 10,000 companies")).toBeTruthy();

    // A click in jsdom doesn't blur the field first. Launch must also handle that case.
    fireEvent.click(screen.getByRole("button", { name: "Launch classification" }));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledOnce());
    expect(action.launchClassificationJob).toHaveBeenCalledWith(
      expect.objectContaining({ cap: 20_000, useSerp: true }),
    );
  });

  test.each(["", "0", "50001", "2.5", "1e3", "abc"])("drops the paid estimate for an invalid draft %j", (text) => {
    render(<ClassificationLauncher models={[]} counts={COUNTS} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /web search/i }));
    const input = screen.getByRole("spinbutton", { name: "Company cap" });
    fireEvent.input(input, { target: { value: text } });
    expect(estimateText()).toBe("$0.00");
    expect(screen.getByText("for 0 companies")).toBeTruthy();
    fireEvent.blur(input);
    fireEvent.click(screen.getByRole("button", { name: "Launch classification" }));
    expect(estimateText()).toBe("$0.00");
    expect(action.launchClassificationJob).not.toHaveBeenCalled();
  });

  test("pasting a valid correction clears the warning before blur", () => {
    render(<ClassificationLauncher models={[]} counts={COUNTS} />);
    const input = screen.getByRole("spinbutton", { name: "Company cap" });
    fireEvent.input(input, { target: { value: "1e3" } });
    fireEvent.click(screen.getByRole("button", { name: "Launch classification" }));
    expect(input.getAttribute("aria-invalid")).toBe("true");
    fireEvent.input(input, { target: { value: "7200" }, inputType: "insertFromPaste" });
    expect(input.getAttribute("aria-invalid")).not.toBe("true");
    expect(screen.getByText("for 7,200 companies")).toBeTruthy();
    expect(action.launchClassificationJob).not.toHaveBeenCalled();
  });

  test("Clear and keyboard edits update the estimate, and Enter commits without launching", async () => {
    render(<ClassificationLauncher models={[]} counts={COUNTS} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /web search/i }));
    const input = screen.getByRole("spinbutton", { name: "Company cap" });
    fireEvent.input(input, { target: { value: "1,250" } });
    expect(estimateText()).toBe("$1.25");
    fireEvent.click(screen.getByRole("button", { name: "Clear Company cap" }));
    expect(estimateText()).toBe("$0.00");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getByText("for 1 companies")).toBeTruthy();
    fireEvent.input(input, { target: { value: "50000" } });
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(estimateText()).toBe("$10.00");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(action.launchClassificationJob).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Launch classification" }));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledOnce());
    expect(action.launchClassificationJob).toHaveBeenCalledWith(expect.objectContaining({ cap: 50_000 }));
  });

  test("renders a dollar estimate that moves when SERP is toggled and the cap changes", () => {
    render(<ClassificationLauncher models={[]} counts={COUNTS} />);
    const base = estimateText();
    expect(base).toContain("$");

    fireEvent.click(screen.getByRole("checkbox", { name: /web search/i }));
    const withSerp = estimateText();
    expect(withSerp).not.toBe(base);

    typeCap("100");
    expect(estimateText()).not.toBe(withSerp);
  });

  test("shows the SERP delta scaled per 1,000 companies (not a cent-rounded per-company $0.00)", () => {
    render(<ClassificationLauncher models={[]} counts={COUNTS} />);
    // ox-alpha (default) is $0/token, so the delta is the Serper query fee alone:
    //   (900*0 + SERP_QUERY_COST_USD) * 1000 = $1.00 per 1,000 companies. The point of
    // the per-1,000 scaling is that a per-COMPANY figure would cent-round to $0.00.
    const label = screen.getByText(/per 1,000 companies/i);
    expect(label.textContent).toContain("$1.00");
    expect(label.textContent).not.toContain("$0.00");
  });

  test("caps the estimate at the available target count for the chosen mode", () => {
    render(<ClassificationLauncher models={[]} counts={COUNTS} />);
    // The default model is free, which would make every estimate "$0.00" and hide the
    // cap entirely — switch to a paid model so the clamp is observable in dollars.
    fireEvent.click(screen.getByRole("combobox", { name: "Model" }));
    fireEvent.click(screen.getByRole("option", { name: "google/gemini-3.5-flash-lite", hidden: true }));
    // Default mode 'unclassified' has 10,000 targets; cap 500 → estimate at 500.
    typeCap("50000");
    const cappedAt10k = estimateText();
    // Re-pass mode has only 500 targets, so the same 50000 cap estimates at 500.
    fireEvent.click(screen.getByRole("radio", { name: /Re-pass/i }));
    const cappedAt500 = estimateText();
    expect(cappedAt500).not.toBe(cappedAt10k);
  });

  test("the 'Everything' mode targets the whole corpus", async () => {
    render(<ClassificationLauncher models={[]} counts={COUNTS} />);
    fireEvent.click(screen.getByRole("radio", { name: /Everything/i }));
    // Raise the cap past the corpus so the clamp — not the typed cap — sets the hint.
    typeCap("50000");
    expect(screen.getByText(/for 29,412 companies/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Launch classification" }));
    await waitFor(() =>
      expect(action.launchClassificationJob).toHaveBeenCalledWith(
        expect.objectContaining({ mode: "all", model: "stealth/ox-alpha" }),
      ),
    );
  });

  test("launches with the selected configuration", async () => {
    render(<ClassificationLauncher models={[]} counts={COUNTS} />);
    typeCap("250");
    fireEvent.click(screen.getByRole("checkbox", { name: /web search/i }));
    fireEvent.click(screen.getByRole("button", { name: "Launch classification" }));
    await waitFor(() =>
      expect(action.launchClassificationJob).toHaveBeenCalledWith({
        model: "stealth/ox-alpha",
        cap: 250,
        mode: "unclassified",
        useSerp: true,
      }),
    );
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  test("surfaces an { ok:false } result once, as an alert beside the button, and does not refresh", async () => {
    action.launchClassificationJob.mockResolvedValueOnce({ ok: false, error: "Cap too large." });
    render(<ClassificationLauncher models={[]} counts={COUNTS} />);
    fireEvent.click(screen.getByRole("button", { name: "Launch classification" }));
    expect((await screen.findByText("Cap too large.")).closest("[role=alert]")).toBeTruthy();
    expect(screen.getAllByText("Cap too large.")).toHaveLength(1);
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  test("a success is announced once and shows no failure", async () => {
    const { container } = render(<ClassificationLauncher models={[]} counts={COUNTS} />);
    fireEvent.click(screen.getByRole("button", { name: "Launch classification" }));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    expect(screen.getAllByText("Classification run launched.")).toHaveLength(1);
    // Astryx keeps earlier validation announcements in a separate live region on the body.
    expect(within(container).queryAllByRole("alert").filter((el) => (el.textContent ?? "").trim() !== "")).toHaveLength(0);
  });

  test("a double press launches once", async () => {
    render(<ClassificationLauncher models={[]} counts={COUNTS} />);
    const launch = screen.getByRole("button", { name: "Launch classification" });
    fireEvent.click(launch);
    fireEvent.click(launch);
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    expect(action.launchClassificationJob).toHaveBeenCalledTimes(1);
  });

  test("a thrown launch is shown as a failure too, once", async () => {
    action.launchClassificationJob.mockRejectedValueOnce(new Error("boom"));
    render(<ClassificationLauncher models={[]} counts={COUNTS} />);
    fireEvent.click(screen.getByRole("button", { name: "Launch classification" }));
    expect((await screen.findByText("Couldn't launch the classification run.")).closest("[role=alert]")).toBeTruthy();
    expect(screen.getAllByText("Couldn't launch the classification run.")).toHaveLength(1);
    expect(nav.refresh).not.toHaveBeenCalled();
  });
});
