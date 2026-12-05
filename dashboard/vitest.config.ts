import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, ".") } },
  // Automatic JSX runtime so .test.tsx files don't need to import React (matches
  // Next.js's build). vite 8 transforms with Oxc, which ignores the old esbuild.jsx
  // option, so the runtime is set through oxc.jsx.
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    // Node is the default (fast) env for the lib logic suite; the one component
    // test (.test.tsx under components/) opts into jsdom via a `// @vitest-environment
    // jsdom` docblock at the top of the file — vitest 4 removed environmentMatchGlobs.
    environment: "node",
    maxWorkers: 2,
    include: [
      "lib/**/*.test.ts",
      "components/**/*.test.ts",
      "components/**/*.test.tsx",
      "app/**/*.test.ts",
      "app/**/*.test.tsx",
      "tests/visual/**/*.test.ts",
      "tests/ci/**/*.test.ts",
      "tests/sandbox/**/*.test.ts",
    ],
    exclude: ["**/*.db.test.ts", "**/node_modules/**"],
    env: { DATABASE_URL: "postgresql://test:test@localhost:5432/test" },
  },
});
