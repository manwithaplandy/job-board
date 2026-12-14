import { describe, expect, test } from "vitest";
import { JOB_ID_RE } from "@/lib/jobIdValidator";

// The ids below have the shapes the discovery adapters write (job_discovery/db.py: `{ats}:{token}:{external_id}`),
// with made-up company names. A Workday token is itself `tenant:datacenter:site` (job_discovery/adapters/workday.py,
// _parse_token) and its external id is the posting's externalPath, so a Workday id has five colon-separated parts
// and its last part is a path.
const WORKDAY = [
  "workday:northwind:wd12:Careers:/job/Austin-TX/Senior-Platform-Engineer_JR002767",
  "workday:northwind:wd103:External_Career_Site:/job/Remote---United-States/Staff-Engineer--Build-Systems_R-0045812-1",
  "workday:fabrikam-inc:wd1:fabrikam_careers:/job/Paris---Ile-de-France/Ing%C3%A9nieur-Logiciel_JR12",
  "workday:tailspin:wd5:Tailspin.Jobs:/job/US-CA-San-Jose/Engineer-II_2024-10.5",
  // A place or a title with a Latin letter that carries a diacritic, written as Workday gave it.
  "workday:contoso:wd3:Contoso:/job/Montréal-Québec/Développeur-Logiciel_JR-77",
];
const OTHERS = [
  "greenhouse:acme:123",
  "lever:my-company:0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d",
  "ashby:acme.io:3f2a1b0c-aaaa-4bbb-8ccc-0123456789ab",
  "smartrecruiters:AcmeCorp1:744000012345678",
  "workable:acme-2:ABC123DEF4",
];

describe("job id validator", () => {
  test("accepts valid ats:token:id format", () => {
    expect(JOB_ID_RE.test("greenhouse:acme:123")).toBe(true);
    expect(JOB_ID_RE.test("lever:my-company:uuid-here")).toBe(true);
    for (const id of OTHERS) expect(JOB_ID_RE.test(id), id).toBe(true);
  });
  test("accepts Workday ids whose external path contains slashes", () => {
    // workday:{token}:{externalPath} — the path segment must not 404.
    expect(JOB_ID_RE.test("workday:acme:/job/San-Francisco/Engineer_R-123")).toBe(true);
    expect(JOB_ID_RE.test("workday:acme:/job/x%20y")).toBe(true);
  });
  test.each(WORKDAY)("accepts a Workday id as the adapter writes it, with its three-part token: %s", (id) => {
    expect(JOB_ID_RE.test(id)).toBe(true);
  });
  test("rejects bare strings (not found)", () => {
    expect(JOB_ID_RE.test("foo")).toBe(false);
    expect(JOB_ID_RE.test("../etc/passwd")).toBe(false);
    expect(JOB_ID_RE.test("javascript:alert(1)")).toBe(false);
    expect(JOB_ID_RE.test("workday:acme")).toBe(false); // missing the third segment
  });
  test("accepts each Latin letter with a diacritic in the external id, at both ends of each range", () => {
    for (const ch of ["\u00C0", "\u00D6", "\u00D8", "\u00F6", "\u00F8", "\u024F", "é", "ê", "ó", "û"]) {
      expect(JOB_ID_RE.test(`workday:northwind:wd12:Careers:/job/Austin/a${ch}b`), `U+${ch.codePointAt(0)?.toString(16)}`).toBe(true);
    }
    for (const ch of ["\u00BF", "\u0250"]) {
      expect(JOB_ID_RE.test(`workday:northwind:wd12:Careers:/job/Austin/a${ch}b`), `U+${ch.codePointAt(0)?.toString(16)}`).toBe(false);
    }
  });
  test("rejects empty string", () => {
    expect(JOB_ID_RE.test("")).toBe(false);
  });

  // The wider token must not let anything else through. Each of these is refused for the reason beside it.
  test.each([
    ["workday:northwind:wd12:Careers", "a token with no external id after it (four parts)"],
    ["workday:northwind:wd12:Careers:", "an empty external id"],
    ["workday:northwind:wd12:/job/Austin/Engineer_JR1", "a token of two parts"],
    ["workday:northwind:wd12:Careers:Extra:/job/Austin/Engineer_JR1", "a token of four parts"],
    ["workday:northwind:wd12:Care/ers:/job/Austin/Engineer_JR1", "a slash inside the token"],
    ["workday:north/wind:/job/Austin/Engineer_JR1", "a slash inside a one-part token"],
    ["work/day:northwind:wd12:Careers:/job/Austin/Engineer_JR1", "a slash inside the ats"],
    ["workday::wd12:Careers:/job/Austin/Engineer_JR1", "an empty part"],
    [":northwind:wd12:Careers:/job/Austin/Engineer_JR1", "an empty ats"],
    ["workday:northwind:wd12:Careers:/job/Austin/Engineer:JR1", "a colon inside the external id"],
    ["workday:northwind:wd12:Careers:/job/Austin/Senior Engineer_JR1", "a space"],
    ["workday:northwind:wd12:Careers:/job/Austin/Engineer_JR1\n", "a trailing newline"],
    ["workday:northwind:wd12:Careers:/job/Austin/Engineer_JR1\tx", "a tab"],
    [" workday:northwind:wd12:Careers:/job/Austin/Engineer_JR1", "a leading space"],
    ["workday:northwind:wd12:Careers:/job/Austin/Engineer_JR1;rm -rf", "a semicolon and a space"],
    ["workday:northwind:wd12:Careers:/job/Austin/$(id)", "a command substitution"],
    ["workday:northwind:wd12:Careers:/job/Austin/`id`", "backticks"],
    ["workday:northwind:wd12:Careers:/job/Austin/a|b", "a pipe"],
    ["workday:northwind:wd12:Careers:/job/Austin/a&b", "an ampersand"],
    ["workday:northwind:wd12:Careers:/job/Austin/a>b", "a redirect"],
    ["workday:northwind:wd12:Careers:/job/Austin/a'b", "a single quote"],
    ['workday:northwind:wd12:Careers:/job/Austin/a"b', "a double quote"],
    ["workday:northwind:wd12:Careers:/job/Austin/a\\b", "a backslash"],
    ["workday:northwind:wd12:Careers:/job/Austin/<script>", "angle brackets"],
    ["workday:northwind:wd12:Careers:/job/Austin/a?b=c", "a query string"],
    ["workday:northwind:wd12:Careers:/job/Austin/a#b", "a fragment"],
    ["workday:northwind:wd12:Careers:/job/Austin/a,b", "a comma (it separates the two ids of ?compare=)"],
    ["workday:northwind:wd12:Careers:/job/Austin/a\u0000b", "a NUL"],
    ["workday:northwind:wd12:Careers:/job/Austin/a\u202Eb", "a bidi control"],
    ["workday:northwind:wd12:Careers:/job/Austin/a\u00A0b", "a no-break space"],
    ["workday:northwind:wd12:Careers:/job/東京/Engineer_JR1", "letters outside Latin"],
    ["workday:northwind:wd12:Careers:/job/Austin/a\u00D7b", "a multiplication sign (inside the Latin range, not a letter)"],
    ["workday:northwind:wd12:Careers:/job/Austin/a\u00F7b", "a division sign (inside the Latin range, not a letter)"],
    ["workday:northwind:wd12:Careers:/job/Austin/cafe\u0301", "a combining mark (the letter must be precomposed)"],
    ["wörkday:northwind:wd12:Careers:/job/Austin/Engineer_JR1", "a diacritic in the ats"],
    ["workday:nörthwind:wd12:Careers:/job/Austin/Engineer_JR1", "a diacritic in the token"],
    ["café:x:y", "a diacritic in the ats of a three-part id"],
    ["javascript:alert(1):x", "parentheses in the token"],
    ["javascript:a:b:c:alert(1)", "parentheses in the external id"],
    ["https://example.com/a:b:c", "a URL"],
    ["a:b", "two parts"],
    ["greenhouse:acme:wd1:Careers:123", "only Workday has a three-part token"],
    ["lever:acme:Montréal", "the original non-Workday character set stays in force"],
    ["../../etc/passwd:a:b", "a slash in the ats"],
    ["1; DROP TABLE jobs", "SQL"],
  ])("rejects %j: %s", (id) => {
    expect(JOB_ID_RE.test(id)).toBe(false);
  });

  test("the pattern has no flag, so its source can be given as a JSON-schema pattern and a test keeps no state", () => {
    // Zod writes JOB_ID_RE.source into the tool schemas the model reads; a flag would be lost there. A global or
    // sticky flag would also make .test() remember where it stopped.
    expect(JOB_ID_RE.flags).toBe("");
    const again = new RegExp(JOB_ID_RE.source);
    for (const id of [...WORKDAY, ...OTHERS]) expect(again.test(id), id).toBe(true);
    expect(JOB_ID_RE.test(WORKDAY[0])).toBe(true);
    expect(JOB_ID_RE.test(WORKDAY[0])).toBe(true);
  });
});
