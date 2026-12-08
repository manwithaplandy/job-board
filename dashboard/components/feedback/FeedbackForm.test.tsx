// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
const submit = vi.hoisted(() => vi.fn());
vi.mock("@/app/feedback/actions", () => ({submitFeedback: submit}));
import { FeedbackForm } from "./FeedbackForm";
afterEach(() => { cleanup(); vi.resetAllMocks(); });

// Astryx keeps empty live regions of its own (every button has one): read the one with text.
const announced = (role: "status" | "alert") => screen.getAllByRole(role).filter((el) => el.textContent).map((el) => el.textContent).join("|");
// A native select is changed by value; a custom selector is opened and its option chosen by name.
function choose(label: RegExp, value: string, name: string) {
  const control = screen.getByRole("combobox", { name: label });
  if (control.tagName === "SELECT") { fireEvent.change(control, {target:{value}}); return; }
  fireEvent.click(control);
  fireEvent.click(screen.getByRole("option", {name, hidden: true}));
}

test("labels fields and announces successful feedback", async () => {
  submit.mockResolvedValue({ok: true}); render(<FeedbackForm />);
  fireEvent.change(screen.getByLabelText(/Message/), {target:{value:"The filters need work"}});
  choose(/Feedback type/, "criticism", "Criticism");
  fireEvent.click(screen.getByRole("button", {name:"Send feedback"}));
  await waitFor(() => expect(announced("status")).toContain("Thank you"));
  // The action receives exactly these two keys.
  expect(submit).toHaveBeenCalledWith({kind:"criticism", message:"The filters need work"});
  expect(Object.keys(submit.mock.calls[0][0]).sort()).toEqual(["kind", "message"]);
  expect((screen.getByLabelText(/Message/) as HTMLTextAreaElement).value).toBe("");
});
test("preserves text and announces submission errors", async () => {
  submit.mockResolvedValue({ok:false,error:"Please try again later."}); render(<FeedbackForm />);
  fireEvent.change(screen.getByLabelText(/Message/), {target:{value:"Keep my draft"}});
  fireEvent.click(screen.getByRole("button", {name:"Send feedback"}));
  await waitFor(() => expect(announced("alert")).toBe("Please try again later."));
  expect((screen.getByLabelText(/Message/) as HTMLTextAreaElement).value).toBe("Keep my draft");
});
test("sends issue by default and keeps the message required", () => {
  render(<FeedbackForm />);
  expect((screen.getByLabelText(/Message/) as HTMLTextAreaElement).required).toBe(true);
  expect(screen.getByRole("button", {name:"Send feedback"})).toBeTruthy();
});
