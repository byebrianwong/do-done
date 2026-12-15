// For more info, see https://github.com/storybookjs/eslint-plugin-storybook#configuration-flat-config-format
import storybook from "eslint-plugin-storybook";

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
    "next-env.d.ts",
    "playwright-report/**",
    "test-results/**",
  ]),
  ...storybook.configs["flat/recommended"],
  {
    rules: {
      // Next 16's react-hooks preset promotes this React-Compiler rule to an
      // error. Across this codebase it fires on the deliberate, well-documented
      // pattern of syncing optimistic local state back from props after a
      // router.refresh (e.g. task-item, week-view, the draggable lists) — an
      // intentional choice, not a bug. Keep it visible as a warning instead of
      // failing the whole lint. The hook rules that genuinely matter
      // (rules-of-hooks, set-state-in-render, impure-during-render) stay errors.
      "react-hooks/set-state-in-effect": "warn",
    },
  },
  {
    // A test reads a hook's value by assigning it to a variable outside the
    // probe component. That is the point of the probe, not a bug.
    files: ["**/*.test.{ts,tsx}"],
    rules: { "react-hooks/globals": "off" },
  },
  {
    // Playwright fixtures call a function named `use`, which is not a hook.
    files: ["e2e/**"],
    rules: { "react-hooks/rules-of-hooks": "off" },
  },
  {
    files: ["src/components/**/*.{ts,tsx}", "src/app/(app)/**/*.tsx", "src/lib/use-*.{ts,tsx}"],
    // The sign-in card is outside the app shell, where there is no provider.
    ignores: ["**/*.test.tsx", "**/*.stories.tsx", "src/components/auth-card.tsx"],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          object: "router",
          property: "refresh",
          message:
            "Use useRowMotion().refresh. A plain router.refresh() can stay off the screen until something else changes. See row-motion-context.tsx.",
        },
      ],
    },
  },
  {
    files: ["src/components/**/*.{ts,tsx}"],
    ignores: ["**/*.test.tsx", "**/*.stories.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "NewExpression[callee.name=/^(Tasks|Projects|UserPrefs|Locations|Attachments|Pantry|AisleTerms|Garden)Api$/]",
          message:
            "An API built here bypasses the demo sandbox and sends /demo visitors' edits to Supabase. Use the get…Api helpers in lib/supabase. See CLAUDE.md, The demo sandbox.",
        },
      ],
    },
  },
]);

export default eslintConfig;
