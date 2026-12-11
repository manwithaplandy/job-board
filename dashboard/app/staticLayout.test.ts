import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

// The root layout is above every route. Reading the request there (cookies(), headers(),
// draftMode(), a nonce) makes every route dynamic, and #89 made /login, /signup,
// /reset-password and the gallery's state pages static so that viewing one invokes no
// function. The build's route table is the proof; this is the tripwire for the cause the
// branch once had (the layout read the rolefit-theme cookie). The mode is applied in the
// browser instead: THEME_INIT_SCRIPT in <head>, then components/theme/ThemeProvider.
const read = (file: string) => readFileSync(join(__dirname, file), "utf8");
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("the root layout stays static", () => {
  const layout = code(read("layout.tsx"));

  test("it does not import next/headers, or anything else that reads the request", () => {
    expect(layout).not.toMatch(/from\s+["']next\/headers["']/);
    expect(layout).not.toMatch(/\b(?:cookies|headers|draftMode|connection|unstable_noStore|noStore)\s*\(/);
    expect(layout).not.toMatch(/from\s+["']next\/server["']/);
    expect(layout).not.toMatch(/\bimport\s*\(/);
  });

  test("it forces no rendering mode and is not async", () => {
    expect(layout).not.toMatch(/export\s+const\s+(?:dynamic|revalidate|fetchCache|runtime)\b/);
    expect(layout).not.toMatch(/export\s+default\s+async\b/);
    expect(layout).not.toMatch(/\bawait\b/);
  });

  test("the mode comes from the inline head script, with no nonce (a nonce needs the request)", () => {
    expect(layout).toContain("dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}");
    expect(layout).not.toMatch(/\bnonce\b/);
    // <html>'s mode attributes are the script's, not the server's, so React must not warn about them.
    expect(layout).toMatch(/<html[^>]*\bsuppressHydrationWarning\b/);
    expect(layout).not.toMatch(/<html[^>]*\bdata-theme=/);
  });

  test("the providers it mounts take nothing from the request either", () => {
    for (const file of ["providers.tsx", "../components/theme/ThemeProvider.tsx", "../lib/theme.ts"]) {
      const source = code(read(file));
      expect(source, file).not.toMatch(/from\s+["']next\/headers["']/);
      expect(source, file).not.toMatch(/\b(?:cookies|headers)\s*\(/);
      expect(source, file).not.toMatch(/\brouter\.refresh\s*\(|useRouter/);
    }
  });
});
