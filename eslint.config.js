// Lint config: TypeScript-aware recommended rules over the shipped code and tests.
// Generated bundles, gitignored runtime state and docs are not linted.
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";

export default tseslint.config(
  {
    ignores: ["node_modules/**", "evals/**", "docs/**", "templates/evals/traces/**", "templates/evals/runs/**", "artifacts/**"],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-empty-object-type": "off",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-control-regex": "off",
      "no-useless-escape": "off",
    },
  },
  {
    files: ["tests/**/*.mjs", "extensions/**/*.ts", "templates/evals/bin/**/*.ts", "templates/evals/lib/**/*.ts"],
    languageOptions: { globals: { ...globals.node } },
  },
);
