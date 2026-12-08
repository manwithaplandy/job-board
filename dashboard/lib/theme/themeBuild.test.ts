import { spawnSync } from "node:child_process";
import path from "node:path";
import { expect, test } from "vitest";

// The app imports the built theme (themes/sunny/built), never its source, so a source edit
// without `npm run theme:build` would ship a stale theme. `theme:check` rebuilds in memory
// and exits 1 when a committed output differs. It takes a few seconds and spawns its own
// process, so it gets a generous timeout of its own (vitest's default is 5s).
test("the committed theme build matches themes/sunny/sunnyTheme.ts", () => {
  const run = spawnSync("npm", ["run", "-s", "theme:check"], {
    cwd: path.resolve(__dirname, "../.."),
    encoding: "utf8",
    timeout: 110_000,
  });
  expect(run.error, "theme:check could not start").toBeUndefined();
  expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
}, 120_000);
