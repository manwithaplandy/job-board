// @vitest-environment jsdom
// Every Astryx link goes through AppLink, which turns Next's prefetch off (main's #89: a prefetch of
// one of this app's pages is a function invocation). A link that lost the switch would bring them back.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Button } from "@astryxdesign/core/Button";
import { Link } from "@astryxdesign/core/Link";
import { LinkProvider } from "@astryxdesign/core/Link";

const seen = vi.hoisted(() => ({ props: [] as Array<{ href: unknown; prefetch: unknown }> }));
vi.mock("next/link", () => ({
  default: ({ prefetch, href, children, ...rest }: { prefetch?: unknown; href: string; children?: React.ReactNode }) => {
    seen.props.push({ href, prefetch });
    return <a href={href} {...rest}>{children}</a>;
  },
}));

import { AppLink } from "./providers";

afterEach(() => {
  cleanup();
  seen.props.length = 0;
});

test("an Astryx Link and a Button with href render Next's Link with prefetch off", () => {
  render(
    <LinkProvider component={AppLink}>
      <Link href="/shortlist">Shortlist</Link>
      <Button href="/documents" label="View documents" />
    </LinkProvider>,
  );
  expect(screen.getByRole("link", { name: "Shortlist" }).getAttribute("href")).toBe("/shortlist");
  expect(screen.getByRole("link", { name: "View documents" }).getAttribute("href")).toBe("/documents");
  expect(seen.props).toEqual([
    { href: "/shortlist", prefetch: false },
    { href: "/documents", prefetch: false },
  ]);
});

test("a caller cannot turn prefetch back on", () => {
  render(<AppLink href="/companies" prefetch>Companies</AppLink>);
  expect(seen.props).toEqual([{ href: "/companies", prefetch: false }]);
});

// Task M fix round 1, B7: every toast goes through useAppToast (Astryx's toast, in the LayerProvider). The old
// library's Toaster stayed mounted in the providers, with its styling, after its last caller had gone.
const ROOT = path.resolve(__dirname, "..");
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name);
    if (name === "node_modules" || name.startsWith(".")) return [];
    if (statSync(file).isDirectory()) return sources(file);
    return /\.(ts|tsx|css)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [file] : [];
  });
}

test("nothing the app ships imports sonner, mounts its Toaster or styles its toasts", () => {
  const offenders: string[] = [];
  for (const file of ["app", "components", "lib", "themes"].flatMap((dir) => sources(path.join(ROOT, dir)))) {
    const text = readFileSync(file, "utf8");
    const where = path.relative(ROOT, file);
    if (/from\s+["']sonner["']|require\(["']sonner["']\)|import\(["']sonner["']\)/.test(text)) offenders.push(`${where}: imports sonner`);
    if (/<Toaster\b/.test(text)) offenders.push(`${where}: mounts a Toaster`);
    if (file.endsWith(".css") && /sonner/i.test(text)) offenders.push(`${where}: a sonner rule`);
  }
  expect(offenders).toEqual([]);
});
