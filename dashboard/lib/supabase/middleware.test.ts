import { beforeEach, describe, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";

// The proxy decides what "/" is (plan Task 3.6): the public board for a visitor with no
// session, the agent page for a signed-in user. The Supabase client is the only boundary
// mocked; a request with no auth cookie must never reach it.
const auth = vi.hoisted(() => ({ claims: null as Record<string, unknown> | null, created: vi.fn() }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: (...args: unknown[]) => {
    auth.created(...args);
    return { auth: { getClaims: async () => ({ data: auth.claims ? { claims: auth.claims } : null }) } };
  },
}));

import { updateSession } from "./middleware";

const request = (path: string, cookie?: string) =>
  new NextRequest(`https://jobs.example.test${path}`, cookie ? { headers: { cookie } } : undefined);
const SESSION = "sb-project-auth-token=abc";

beforeEach(() => {
  auth.claims = null;
  auth.created.mockClear();
});

describe("the home page", () => {
  test("no session: GET / is rewritten to the public board, with no session work", async () => {
    const res = await updateSession(request("/?older=1"));
    expect(res.headers.get("x-middleware-rewrite")).toBe("https://jobs.example.test/board?older=1");
    expect(res.headers.get("location")).toBeNull();
    expect(auth.created).not.toHaveBeenCalled();
  });

  test("signed in: GET / passes through to the agent page, keeping ?t=", async () => {
    auth.claims = { sub: "11111111-1111-4111-8111-111111111111" };
    const res = await updateSession(request("/?t=33333333-3333-4333-8333-333333333333", SESSION));
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    expect(res.headers.get("location")).toBeNull();
    expect(res.status).toBe(200);
  });

  test("a session cookie that no longer verifies: / stays public and falls through to the page", async () => {
    const res = await updateSession(request("/", SESSION));
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    expect(res.headers.get("location")).toBeNull();
  });
});

describe("the public board at /board", () => {
  test("no session: served as is", async () => {
    const res = await updateSession(request("/board"));
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    expect(res.headers.get("location")).toBeNull();
  });

  test("signed in: redirected home", async () => {
    auth.claims = { sub: "11111111-1111-4111-8111-111111111111" };
    const res = await updateSession(request("/board", SESSION));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://jobs.example.test/");
  });
});

describe("pages that need an account", () => {
  test.each(["/shortlist", "/applications", "/documents", "/api/review/request", "/wp-login.php"])("no session: %s redirects to /login with no session work", async (path) => {
    const res = await updateSession(request(path));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://jobs.example.test/login");
    expect(auth.created).not.toHaveBeenCalled();
  });
});
