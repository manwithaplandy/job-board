// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import PrimitiveGallery from "./page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

beforeEach(() => {
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {},
    removeListener() {}, onchange: null, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  document.cookie = "rolefit-theme=; Max-Age=0; Path=/";
  document.documentElement.removeAttribute("data-theme");
});
afterEach(cleanup);

const renderGallery = () => render(<ThemeProvider><PrimitiveGallery /></ThemeProvider>);

test("renders every Phase 1 primitive in an independently reviewable gallery", () => {
  renderGallery();
  expect(screen.getByRole("heading", { level: 1, name: "Rolefit primitive gallery" })).not.toBeNull();
  for (const section of ["Actions", "Icons", "Fields", "Cards and badges", "Navigation", "Page structure"]) {
    expect(screen.getByRole("heading", { level: 2, name: section })).not.toBeNull();
  }
  expect(document.querySelector('[data-gallery="rolefit-primitives"]')).not.toBeNull();
});

test("the gallery has one main landmark and renders Astryx controls", () => {
  const { container } = renderGallery();
  expect(screen.getAllByRole("main")).toHaveLength(1);
  expect(container.querySelector("button.astryx-button")).not.toBeNull();
  expect(container.querySelector(".astryx-text-input input")).not.toBeNull();
});

test("the appearance toggle is the app's own, and choosing Dark puts the page in dark", () => {
  renderGallery();
  const group = screen.getByRole("radiogroup", { name: /theme/i });
  expect(within(group).getAllByRole("radio")).toHaveLength(3);
  fireEvent.click(within(group).getByRole("radio", { name: /dark/i }));
  expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  fireEvent.click(within(group).getByRole("radio", { name: /light/i }));
  expect(document.documentElement.getAttribute("data-theme")).toBe("light");
});

test("each family of control is on the page, named for what it does", () => {
  renderGallery();
  for (const name of ["Primary", "Secondary", "Ghost", "Destructive", "Edit example", "Close example", "Delete example"]) {
    expect(screen.getByRole("button", { name }), name).not.toBeNull();
  }
  expect(screen.getByRole("link", { name: "Button link" })).not.toBeNull();
  for (const label of ["Full name", "Professional summary"]) expect(screen.getByRole("textbox", { name: new RegExp(label) }), label).not.toBeNull();
  expect(screen.getByRole("radiogroup", { name: "Result view" })).not.toBeNull();
  // (Astryx's tab list measures its tabs before it gives them roles, which jsdom cannot do: the browser spec reads them.)
  for (const label of ["Overview", "Details"]) expect(screen.getAllByText(label).length, label).toBeGreaterThan(0);
  // The one field with an error says so where it can be read and announced.
  expect(screen.getByText("Enter a value.")).not.toBeNull();
});
