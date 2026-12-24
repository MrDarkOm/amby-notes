import js from "@eslint/js"
import tseslint from "typescript-eslint"
import reactHooks from "eslint-plugin-react-hooks"
import reactRefresh from "eslint-plugin-react-refresh"
import prettier from "eslint-config-prettier"
import globals from "globals"

const creativeWorkshopImportPattern = {
  group: ["@/components/workspace/creative", "@/components/workspace/creative/**"],
  message:
    "Creative Workshop lives in MrDarkOm/AmbyNotes-CreativeWorkshop and may not be imported inside app code.",
}

const nativeIoImportPattern = {
  group: [
    "@tauri-apps/plugin-fs",
    "@tauri-apps/plugin-fs/**",
    "@tauri-apps/api/core",
    "@/lib/bindings",
    "**/lib/bindings",
    "./bindings",
    "../bindings",
    "../../bindings",
    "../../../bindings",
    "../../../../bindings",
  ],
  message: "Frontend filesystem and native IPC go through src/lib/storage.ts and src/lib/storage/.",
}

const libToComponentsImportPattern = {
  group: [
    "@/components",
    "@/components/**",
    "../components",
    "../components/**",
    "../../components",
    "../../components/**",
    "../../../components",
    "../../../components/**",
    "../../../../components",
    "../../../../components/**",
  ],
  message:
    "src/lib/** must not import from src/components/** (library code does not depend on UI).",
}

const pluginApiAppInternalImportPattern = {
  group: ["@/*", "src", "src/**", "**/src/**"],
  message: "packages/plugin-api/** must not import app internals (@/..., src/...).",
}

const sketchEditorImportPattern = {
  // The palette is the one exception: colors must live in src/themes, and it moves out as well.
  regex: "^(?:@/(?!themes/sketch-palette$)|\\.\\./|@tauri-apps/|react-i18next$|next-themes$)",
  message: "The sketch editor must use @amby/plugin-api instead of app internals.",
}

const imeEnterSelectors = [
  {
    selector:
      "BinaryExpression[operator=/^[!=]==?$/]:has(MemberExpression[property.name=/^(key|code)$/]):has(Literal[value='Enter'])",
    message:
      'Do not compare event.key/code with "Enter" directly: it fires during IME composition. Use isEnterKey(event) from "@/lib/keyboard".',
  },
  {
    // A destructured `key`/`code`: `const { key } = event; if (key === "Enter")`.
    selector:
      "BinaryExpression[operator=/^[!=]==?$/]:matches([left.type='Identifier'][left.name=/^(key|code)$/][right.value='Enter'], [right.type='Identifier'][right.name=/^(key|code)$/][left.value='Enter'])",
    message:
      'Do not compare key/code with "Enter" directly: it fires during IME composition. Use isEnterKey(event) from "@/lib/keyboard".',
  },
  {
    // `switch (event.key) { case "Enter": ... }`
    selector: "SwitchCase[test.value='Enter']",
    message:
      'Do not switch on "Enter" directly: it fires during IME composition. Test isEnterKey(event) from "@/lib/keyboard" before the switch.',
  },
]

const dynamicNativeIoSelector = {
  selector:
    "ImportExpression[source.value=/^(@tauri-apps\\/plugin-fs(\\/|$)|@tauri-apps\\/api\\/core$|@\\/lib\\/bindings$|.*\\/lib\\/bindings$|(\\.\\.?\\/)+bindings$)/]",
  message: "Frontend filesystem and native IPC go through src/lib/storage.ts and src/lib/storage/.",
}

const nativeIoAllowedFiles = ["src/lib/storage.ts", "src/lib/storage/**"]

export default tseslint.config(
  {
    // Generated bindings, build output, and the Rust crate are out of scope.
    ignores: [
      "dist",
      "build/site",
      ".release-evidence",
      ".claude",
      ".worktrees",
      "src-tauri",
      "target",
      "sync/reference/.venv",
      "node_modules",
      "src/lib/bindings.ts",
      "*.config.js",
      "*.config.ts",
      "!playwright.visual.config.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Standalone browser scripts used by the prototype and the audit tools.
    files: [
      "docs/audit/**/scripts/*.js",
      "design/mobile-prototype/*.js",
      "design/mobile-prototype-phone/*.js",
    ],
    languageOptions: { sourceType: "script", globals: { ...globals.browser } },
  },
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: { ...globals.browser },
    },
    // Registered by stable rule name so this config survives plugin major bumps
    // (the preset export shapes differ between react-hooks v5 and v6).
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      // Pre-existing debt on a previously unlinted codebase: keep these as
      // warnings so the gate is usable. The pre-commit hook only blocks on
      // staged files, so new/changed code is still held to the bar.
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    // Enter that confirms an IME composition must not fire actions (WebKit sends it
    // with isComposing=false, keyCode 229). Use isEnterKey() from src/lib/keyboard.ts.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/lib/keyboard.ts", "**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": ["error", ...imeEnterSelectors],
    },
  },
  {
    // Block dynamic import() of native IO/bindings outside storage.
    // Repeat imeEnterSelectors because flat config replaces no-restricted-syntax per file.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/lib/keyboard.ts", ...nativeIoAllowedFiles, "**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": ["error", ...imeEnterSelectors, dynamicNativeIoSelector],
    },
  },
  {
    // Creative Workshop lives in MrDarkOm/AmbyNotes-CreativeWorkshop, never inside app src/.
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [creativeWorkshopImportPattern] }],
    },
  },
  {
    // Rule 1: Frontend filesystem and native IPC go through src/lib/storage.ts -> src/lib/storage/.
    // Repeat Creative Workshop pattern because flat config replaces no-restricted-imports per file.
    files: ["src/**/*.{ts,tsx}"],
    ignores: [...nativeIoAllowedFiles, "**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [creativeWorkshopImportPattern, nativeIoImportPattern] },
      ],
    },
  },
  {
    // Rule 2: src/lib/** must not import from src/components/**.
    // Repeat Creative Workshop and Rule 1 patterns for lib files that are not Rule 1 exceptions.
    files: ["src/lib/**/*.{ts,tsx}"],
    ignores: [...nativeIoAllowedFiles, "**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            creativeWorkshopImportPattern,
            nativeIoImportPattern,
            libToComponentsImportPattern,
          ],
        },
      ],
    },
  },
  {
    // Rule 2 for storage (still enforce Creative Workshop and Rule 2).
    files: nativeIoAllowedFiles,
    ignores: ["**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [creativeWorkshopImportPattern, libToComponentsImportPattern] },
      ],
    },
  },
  {
    // Rule 3: packages/plugin-api/** must not import app internals (@/..., src/...).
    files: ["packages/plugin-api/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [pluginApiAppInternalImportPattern] }],
    },
  },
  {
    // Rule 4: the Excalidraw editor is on its way into a package, so it uses only what plugins get.
    files: ["src/components/workspace/sketch/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [sketchEditorImportPattern] }],
    },
  },
  prettier,
)
