import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

/**
 * Two kinds of rule, and no style rules.
 *
 * 1. The hook rules, because a hook called conditionally throws on a phone and
 *    nothing else in CI renders these components.
 * 2. Mistakes this app has already made once. Each message says what went
 *    wrong, so whoever trips it knows why the rule exists. When you fix a bug
 *    that a pattern match could have caught, add the pattern here.
 */
export default [
  { ignores: ["android/**", "ios/**", ".expo/**", "dist/**", "**/node_modules/**"] },
  {
    // Plain JS is only listed so the rule names in its comments resolve.
    files: ["**/*.js"],
    plugins: { "@typescript-eslint": tseslint.plugin },
    linterOptions: { reportUnusedDisableDirectives: "off" },
  },
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    // Files written before this config carry disable comments for the rule
    // switched off below.
    linterOptions: { reportUnusedDisableDirectives: "off" },
    plugins: { "react-hooks": reactHooks, "@typescript-eslint": tseslint.plugin },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "@typescript-eslint/no-explicit-any": "error",
      // Lazy requires are normal here: a native module required at the top of a
      // file throws on a build that lacks it.
      "@typescript-eslint/no-require-imports": "off",
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.property.name='cancelAllScheduledNotificationsAsync']",
          message:
            "This also cancels location reminders waiting out their dwell time. Cancel by the identifiers you scheduled. See CLAUDE.md, Notifications.",
        },
        {
          selector:
            "JSXOpeningElement[name.name='RefreshControl'] JSXAttribute[name.name='refreshing'] Identifier[name=/^(isRefetching|isFetching)$/]",
          message:
            "This draws the pull-to-refresh spinner on every background refetch. Use usePullToRefresh. See CLAUDE.md, Cold start.",
        },
        {
          selector: "CallExpression[callee.property.name='getClaims']",
          message:
            "The Web Crypto polyfill has no importKey, so getClaims throws on a phone. Use getUser or getSession. See CLAUDE.md, Google sign-in.",
        },
        {
          selector: "ImportSpecifier[imported.name='IconWidget']",
          message:
            "IconWidget draws the icon's name as text unless the app ships the font. Use SvgWidget. See CLAUDE.md, Quick-add widget.",
        },
      ],
    },
  },
  {
    files: ["**/*.test.{ts,tsx}"],
    rules: { "@typescript-eslint/no-explicit-any": "off" },
  },
  {
    // A `Task[]` updater over `taskKeys` also meets caches that hold something
    // else, and throws. `patchTaskLists` in task-queries.ts skips those.
    files: ["app/**/*.tsx", "components/**/*.tsx"],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          object: "queryClient",
          property: "setQueriesData",
          message: "Use patchTaskLists from lib/task-queries. See CLAUDE.md, 'Every optimistic sweep'.",
        },
      ],
    },
  },
];
