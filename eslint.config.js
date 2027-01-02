import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["shared/vendor/", "supabase/", "node_modules/"] },
  js.configs.recommended,
  {
    rules: {
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-unused-vars": ["error", { ignoreRestSiblings: true }],
      "prefer-const": ["error", { destructuring: "all" }]
    }
  },
  { files: ["shared/**", "tools/**"], languageOptions: { globals: globals.browser } },
  {
    files: ["scripts/**", "**/test/**", "**/alerts/**", "*.config.js"],
    languageOptions: { globals: { ...globals.node, Deno: "readonly" } }
  }
];
