// @vitest-environment jsdom
// Every Astryx link goes through AppLink, which turns Next's prefetch off (main's #89: a prefetch of
// one of this app's pages is a function invocation). A link that lost the switch would bring them back.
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
