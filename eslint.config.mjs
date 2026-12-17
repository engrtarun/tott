import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    ".open-next/**",
    ".pages-output/**",
    ".wrangler/**",
    // Local-only scratch: gitignored session dir + the outpaint worker's
    // nested build output. Neither exists on CI (fresh checkout).
    ".qwen/**",
    "scripts/ai-outpaint/.wrangler/**",
    "next-env.d.ts",
    // Raw copies of the original 4KHDHub site: minified vendor JS we do not own.
    "public/**",
    "clone 4khdhub/**",
    "IdeaOfDesing/**",
  ]),
]);

export default eslintConfig;
