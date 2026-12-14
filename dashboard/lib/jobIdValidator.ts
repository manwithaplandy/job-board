// Job ID allowlist. An id is written by the discovery adapters as `{ats}:{token}:{external_id}`
// (job_discovery/db.py), and the rule follows what they write:
//
//   ats          one part: word characters, dots and dashes.
//   token        the company's board token: one part for most adapters. Workday's token is itself
//                `tenant:datacenter:site` (job_discovery/adapters/workday.py, _parse_token), so a Workday id
//                is `workday:acme:wd12:Careers:/job/...`: five colon-separated parts. A token of two parts or
//                of four is no id. Each part: word characters, dots and dashes.
//   external id  the last part, and the only one that may be a path: Workday's is the posting's externalPath
//                (`/job/San-Francisco/Engineer_R-123`), so it allows `/` and `%` (percent-encoded values) on top
//                of word characters, dots and dashes, and the Latin letters that carry a diacritic
//                (U+00C0 to U+024F without the two signs in it, × and ÷: `/job/Montréal/...`), which Workday writes
//                unencoded. Only five-part Workday ids admit those letters. It holds no colon.
//
// Nothing else passes: no whitespace, quote, backslash, comma, query or fragment mark, bracket, control
// character or shell metacharacter anywhere, and no empty part. Callers rely on that: an id is written unquoted
// into the agent's prompt index, two ids are joined with a comma in ?compare=, and the pattern's source is
// given to the model as a JSON-schema pattern (so the pattern has no flag, and the range is written as
// escapes that read the same with and without the unicode flag).
export const JOB_ID_RE = /^(?:[\w.-]+:[\w.-]+:[\w%./-]+|workday:[\w.-]+:[\w.-]+:[\w.-]+:[\w%./\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F-]+)$/;
