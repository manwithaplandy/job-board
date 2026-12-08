import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { parseBoardFilters, serializeBoardFilters } from "@/lib/rolefit/boardFilters";

// next/headers cookies() is faked with a store that records set() calls.
// parseBoardFilters/serializeBoardFilters run for real so the cookie value is exactly
// what the parser round-trips.
const mocks = vi.hoisted(() => ({
  cookieSet: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ set: mocks.cookieSet }),
}));

import { POST } from "@/app/api/board-filters/route";

function req(body: unknown, site?: string) {
  const headers: Record<string, string> = {};
  if (site !== undefined) headers["sec-fetch-site"] = site;
  return new Request("http://localhost/api/board-filters", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const validBody = { search: "eng", cats: ["Backend"], remote: "remote", minFit: 70, sort: "pay" };

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => vi.clearAllMocks());

describe("POST /api/board-filters — CSRF guard", () => {
  test("cross-site → 403 and no persistence", async () => {
    const res = await POST(req(validBody, "cross-site"));
    expect(res.status).toBe(403);
    expect(mocks.cookieSet).not.toHaveBeenCalled();
  });

  for (const site of ["same-origin", "none", undefined]) {
    test(`sec-fetch-site=${site ?? "(absent)"} is allowed`, async () => {
      const res = await POST(req(validBody, site));
      expect(res.status).toBe(200);
    });
  }
});

describe("POST /api/board-filters — persistence", () => {
  test("the cookie is set with the serialized filters and hardened attributes", async () => {
    const res = await POST(req(validBody, "same-origin"));
    expect(res.status).toBe(200);
    const [name, value, opts] = mocks.cookieSet.mock.calls[0];
    expect(name).toBe("board_filters");
    // The real parser output — a regression that persisted the raw body would fail
    // this (e.g. unbounded search, junk sort).
    expect(value).toBe(serializeBoardFilters(parseBoardFilters(validBody)));
    expect(parseBoardFilters(value).sort).toBe("pay");
    expect(opts.httpOnly).toBe(true);
    expect(opts.sameSite).toBe("lax");
    expect(opts.path).toBe("/");
    expect(opts.maxAge).toBe(60 * 60 * 24 * 180);
  });

  test("the route reads no session and writes nothing to a profile", async () => {
    const source = (await import("node:fs")).readFileSync("app/api/board-filters/route.ts", "utf8");
    expect(source).not.toContain("@/lib/auth");
    expect(source).not.toContain("@/lib/queries");
  });
});

describe("POST /api/board-filters — total-parser robustness", () => {
  test("malformed JSON body → defaults persisted, 200", async () => {
    const res = await POST(req("{not json", "same-origin"));
    expect(res.status).toBe(200);
    expect(mocks.cookieSet.mock.calls[0][1]).toBe(serializeBoardFilters(parseBoardFilters(null)));
  });

  test("string-scalar / junk body never throws, persists defaults", async () => {
    // A JSON string scalar (double-encoded write shape) — parseBoardFilters must
    // coalesce to defaults rather than crash.
    const res = await POST(req(JSON.stringify("just a string"), "same-origin"));
    expect(res.status).toBe(200);
    expect(mocks.cookieSet.mock.calls[0][1]).toBe(serializeBoardFilters(parseBoardFilters("just a string")));
  });

  test("persistence failure never blocks filtering → 200 { ok:false }", async () => {
    mocks.cookieSet.mockImplementation(() => {
      throw new Error("cookies unavailable");
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(req(validBody, "same-origin"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: false });
    logged.mockRestore();
  });
});
