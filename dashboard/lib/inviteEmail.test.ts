import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// Capture SendEmailCommand inputs without any AWS traffic.
const sends: unknown[] = [];
let failNext = false;
vi.mock("@aws-sdk/client-sesv2", () => ({
  SESv2Client: class {
    async send(cmd: { input: unknown }) {
      if (failNext) throw new Error("ses down");
      sends.push(cmd.input);
      return {};
    }
  },
  SendEmailCommand: class {
    input: unknown;
    constructor(input: unknown) { this.input = input; }
  },
}));

import { buildInviteEmail, sendInviteEmail, sesConfig } from "@/lib/inviteEmail";
import { contrast } from "@/lib/theme/contrast";
import { palette } from "@/themes/sunny/palette";

const ENV = ["SES_REGION", "SES_FROM_ADDRESS", "SES_ACCESS_KEY_ID", "SES_SECRET_ACCESS_KEY"] as const;

beforeEach(() => {
  sends.length = 0;
  failNext = false;
  vi.stubEnv("SES_REGION", "us-west-1");
  vi.stubEnv("SES_FROM_ADDRESS", "invites@andrewmalvani.com");
  vi.stubEnv("SES_ACCESS_KEY_ID", "AKIATEST");
  vi.stubEnv("SES_SECRET_ACCESS_KEY", "secret");
});
afterEach(() => vi.unstubAllEnvs());

describe("sesConfig", () => {
  test("all four env vars present → config", () => {
    expect(sesConfig()).toEqual({
      region: "us-west-1",
      from: "invites@andrewmalvani.com",
      accessKeyId: "AKIATEST",
      secretAccessKey: "secret",
    });
  });
  for (const k of ENV) {
    test(`missing ${k} → null (send path must fail legibly, never half-configured)`, () => {
      vi.stubEnv(k, "");
      expect(sesConfig()).toBeNull();
    });
  }
});

describe("buildInviteEmail", () => {
  test("contains the code, the link, and the inviter", () => {
    const m = buildInviteEmail({
      code: "RF-AAAA-2222",
      link: "https://rolefit.app/signup?code=RF-AAAA-2222",
      inviterEmail: "andrew@example.com",
    });
    expect(m.subject).toContain("Rolefit");
    for (const body of [m.text, m.html]) {
      expect(body).toContain("RF-AAAA-2222");
      expect(body).toContain("https://rolefit.app/signup?code=RF-AAAA-2222");
      expect(body).toContain("andrew@example.com");
      expect(body).toContain("30 days");
    }
  });
  test("HTML-escapes a hostile inviter email", () => {
    const m = buildInviteEmail({
      code: "RF-AAAA-2222", link: "https://x/signup",
      inviterEmail: `<img src=x onerror=alert(1)>@x.com`,
    });
    expect(m.html).not.toContain("<img");
    expect(m.html).toContain("&lt;img");
  });
  test("null inviter falls back to neutral copy", () => {
    const m = buildInviteEmail({ code: "C", link: "L", inviterEmail: null });
    expect(m.text).toContain("You've been invited");
  });
});

// Email clients read no CSS variables, so lib/inviteEmail.ts writes its hex out. These tests tie every literal to
// themes/sunny/palette.ts, so a palette change fails here instead of leaving the email on the old colours.
describe("buildInviteEmail colours", () => {
  const { html } = buildInviteEmail({ code: "RF-AAAA-2222", link: "https://rolefit.app/signup?code=RF-AAAA-2222", inviterEmail: "andrew@example.com" });
  // The dark block is the one @media (prefers-color-scheme: dark) rule in the head's style element.
  const darkStart = html.indexOf("@media (prefers-color-scheme: dark)");
  const darkEnd = html.indexOf("</style>");
  const dark = html.slice(darkStart, darkEnd);
  const light = html.slice(0, darkStart) + html.slice(darkEnd);
  // (A numeric character reference such as &#9670; is not a colour.)
  const hexes = (text: string) => [...text.matchAll(/(?<![&\w])#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0].toLowerCase());

  test("the Sunny side colours are in the HTML and the old blue ones are gone", () => {
    for (const hex of ["#fff8e8", "#f5b83d", "#2a2100"]) expect(html, hex).toContain(hex);
    for (const hex of ["#3a6bcc", "#f4f6fa", "#12161e", "#3b6fd4", "#1a1f2a", "#5b8def", "#eef3fc"]) expect(html, hex).not.toContain(hex);
    expect(dark.length, "a dark block was found").toBeGreaterThan(100);
    for (const hex of ["#1f1431", "#c8a9ff"]) expect(dark, hex).toContain(hex);
  });

  test("every colour in the HTML is a palette value, written as hex (no rgb, rgba, hsl or oklch)", () => {
    const values = new Set(Object.values(palette).flatMap((pair) => pair.map((v) => v.toLowerCase())));
    const unknown = [...new Set(hexes(html))].filter((hex) => !values.has(hex));
    expect(unknown, "hex values that no palette entry holds").toEqual([]);
    expect(html).not.toMatch(/\b(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\(/i);
  });

  test("each mode takes its colours from the palette entries the app uses for the same jobs", () => {
    const light_ = ["page", "surface", "border", "text", "textSecondary", "soft", "link", "main", "onMain", "logoDisc", "logoCentre"] as const;
    const dark_ = ["page", "surface", "border", "text", "textSecondary", "soft", "link", "main", "onMain"] as const;
    for (const key of light_) expect(hexes(light), `light ${key}`).toContain(palette[key][0].toLowerCase());
    for (const key of dark_) expect(hexes(dark), `dark ${key}`).toContain(palette[key][1].toLowerCase());
    // Marigold is a fill, never text, in light mode: no light-mode `color:` takes it.
    expect(light).not.toMatch(new RegExp(`[^-]color:\\s*${palette.main[0]}`, "i"));
  });

  // Fix round 1, C3. The tests above find each palette colour somewhere in each mode's part of the HTML; a button
  // whose fill and label had swapped, or a dark override on the wrong element, would pass them. These read the
  // button itself: the cell's fill (its bgcolor attribute and its style, for clients that read only one), the
  // link's own colour, and the two dark rules that override exactly those.
  test("the button's cell is filled with main and its link is onMain, in light by attribute and style, in dark by override", () => {
    const cell = html.match(/<td\b[^>]*class="rf-btn"[^>]*>/)?.[0] ?? "";
    expect(cell, "the button's cell").not.toBe("");
    const link = html.slice(html.indexOf(cell) + cell.length).match(/<a\b[^>]*>/)?.[0] ?? "";
    expect(link, "the link in the button's cell").toContain('href="https://rolefit.app/signup?code=RF-AAAA-2222"');
    const [main, onMain] = [palette.main[0].toLowerCase(), palette.onMain[0].toLowerCase()];
    const styleOf = (tag: string) => Object.fromEntries((tag.match(/style="([^"]*)"/)?.[1] ?? "").split(";").filter(Boolean).map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim().toLowerCase()]));
    expect(cell.match(/bgcolor="([^"]*)"/)?.[1].toLowerCase(), "the cell's bgcolor").toBe(main);
    expect(styleOf(cell).background, "the cell's background").toBe(main);
    expect(styleOf(cell).color, "the cell sets no text colour of its own").toBeUndefined();
    expect(styleOf(link).color, "the link's colour").toBe(onMain);
    expect(styleOf(link).background, "the link has no fill of its own").toBeUndefined();
    // The dark block: one rule for the cell's fill and one for its link's colour, each marked important (an inline
    // style outranks a stylesheet rule that is not).
    const darkRule = (selector: string) => [...dark.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, sel]) => sel.split(",").map((one) => one.trim()).includes(selector)).map(([, , body]) => body.trim().toLowerCase());
    expect(darkRule(".rf-btn")).toEqual([`background: ${palette.main[1].toLowerCase()} !important;`]);
    expect(darkRule(".rf-btn a")).toEqual([`color: ${palette.onMain[1].toLowerCase()} !important;`]);
    // The two modes' buttons are not the same colours, so the overrides are doing something.
    expect(palette.main[1].toLowerCase()).not.toBe(main);
    expect(palette.onMain[1].toLowerCase()).not.toBe(onMain);
  });

  test("text keeps its contrast in both modes: 4.5:1 for text, on the surface it is drawn on", () => {
    for (const m of [0, 1] as const) {
      const text = (key: "text" | "textSecondary" | "link", on: "surface" | "page" | "soft") => contrast(palette[key][m], palette[on][m]);
      for (const key of ["text", "textSecondary", "link"] as const) for (const on of ["surface", "page", "soft"] as const) expect(text(key, on), `${m ? "dark" : "light"} ${key} on ${on}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(palette.onMain[m], palette.main[m]), `${m ? "dark" : "light"} the button's label`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("sendInviteEmail", () => {
  test("sends via SES with the configured from-address", async () => {
    const r = await sendInviteEmail({
      to: "friend@example.com", code: "RF-AAAA-2222",
      link: "https://rolefit.app/signup?code=RF-AAAA-2222", inviterEmail: "a@b.com",
    });
    expect(r).toEqual({ ok: true });
    expect(sends).toHaveLength(1);
    const input = sends[0] as {
      FromEmailAddress: string;
      Destination: { ToAddresses: string[] };
    };
    expect(input.FromEmailAddress).toBe("invites@andrewmalvani.com");
    expect(input.Destination.ToAddresses).toEqual(["friend@example.com"]);
  });
  test("unconfigured env → not_configured, zero SES traffic", async () => {
    vi.stubEnv("SES_REGION", "");
    const r = await sendInviteEmail({ to: "x@y.com", code: "C", link: "L", inviterEmail: null });
    expect(r).toEqual({ ok: false, error: "not_configured" });
    expect(sends).toHaveLength(0);
  });
  test("an SES throw → send_failed (caller refunds the invite)", async () => {
    failNext = true;
    const r = await sendInviteEmail({ to: "x@y.com", code: "C", link: "L", inviterEmail: null });
    expect(r).toEqual({ ok: false, error: "send_failed" });
  });
});
