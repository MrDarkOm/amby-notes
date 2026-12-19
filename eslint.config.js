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

const nativeIoExceptions = [
  // Existing exception (2026-12-19): AI commands call generated bindings directly.
  "src/lib/ai.ts",
  // Existing exception (2026-12-19): Updater commands call generated bindings directly.
  "src/lib/app-updater.ts",
  // Existing exception (2026-12-19): Type-only FailureReason import from bindings.
  "src/lib/database-errors.ts",
  // Existing exception (2026-12-19): Module host IPC calls generated bindings directly.
  "src/lib/modules/host/module-host.ts",
  // Existing exception (2026-12-19): Community plugin install IPC calls bindings directly.
  "src/lib/modules/package-manager/community-install.ts",
  // Existing exception (2026-12-19): Plugin installer IPC calls bindings directly.
  "src/lib/modules/package-manager/installer.ts",
  // Existing exception (2026-12-19): Type-only CommunityInstallResult import from bindings.
  "src/lib/modules/package-manager/plugin-updates.ts",
  // Existing exception (2026-12-19): Plugin registry IPC calls bindings directly.
  "src/lib/modules/package-manager/registry.ts",
  // Existing exception (2026-12-19): Plugin store details IPC calls bindings directly.
  "src/lib/modules/package-manager/store-details.ts",
  // Existing exception (2026-12-19): Property groups port calls bindings directly.
  "src/lib/properties/property-groups-port.ts",
  // Existing exception (2026-12-19): Recovery drafts IPC calls bindings directly.
  "src/lib/recovery-drafts.ts",
  // Existing exception (2026-12-19): Sync port calls bindings directly.
  "src/lib/sync/sync-port.ts",
  // Existing exception (2026-12-19): Type-only test helper importing FailureReason from bindings.
  "src/lib/test-utils/errors.ts",
  // Existing exception (2026-12-19): Dev updates launch IPC calls bindings directly.
  "src/lib/use-dev-updates-launch.ts",
  // Existing exception (2026-12-19): Type-only ProposalCard import from bindings.
  "src/components/workspace/ai-panel.tsx",
  // Existing exception (2026-12-19): Type-only ProposalCard import from bindings.
  "src/components/workspace/ai/use-proposal-store.ts",
  // Existing exception (2026-12-19): Type-only DeletedFileView import from bindings.
  "src/components/workspace/panels/archive-server-section.tsx",
  // Existing exception (2026-12-19): Type-only community plugin preview/install imports from bindings.
  "src/components/workspace/settings/settings-community-plugin-dialog.tsx",
  // Existing exception (2026-12-19): Type-only CommunityInstallResult import from bindings.
  "src/components/workspace/settings/settings-plugins.tsx",
  // Existing exception (2026-12-19): Dynamic convertFileSrc import from @tauri-apps/api/core.
  "src/components/workspace/tiptap/asset-resolver.ts",
  // Existing exception (2026-12-19): Type-only CliOpenNote import from bindings.
  "src/components/workspace/windows/use-cli-open-requests.ts",
  // Existing exception (2026-12-19): Uses isTauri from @tauri-apps/api/core.
  "src/components/workspace/workspace-config-events.ts",
]

const libToComponentsExceptions = [
  // Existing exception (2026-12-19): Type-only UpdateChannelPref import from app-config.
  "src/lib/app-updater.ts",
  // Existing exception (2026-12-19): Reads useSettingsStore from workspace components.
  "src/lib/context-menu-guard.ts",
  // Existing exception (2026-12-19): Type-only AutosaveDiagnostic import from autosave-coordinator.
  "src/lib/debug/autosave.ts",
  // Existing exception (2026-12-19): Health diagnostics inspect workspace stores and markdown round-trip.
  "src/lib/debug/health.ts",
  // Existing exception (2026-12-19): Looks up module metadata via findModule.
  "src/lib/modules/global-registry.ts",
  // Existing exception (2026-12-19): Registers built-in module definitions from components.
  "src/lib/modules/host/builtins.ts",
  // Existing exception (2026-12-19): Reads module metadata and notice store from components.
  "src/lib/modules/host/module-host.ts",
  // Existing exception (2026-12-19): Bridges UI kit and workspace runtime into @amby/plugin-api.
  "src/lib/modules/host/plugin-api-runtime.ts",
  // Existing exception (2026-12-19): Imports shortcut formatting helpers for plugin testing harness.
  "src/lib/modules/host/plugin-api-testing.ts",
  // Existing exception (2026-12-19): Reads module metadata and notice store from components.
  "src/lib/modules/host/plugin-download-notice.ts",
  // Existing exception (2026-12-19): Imports workspace editor/panel/tab types.
  "src/lib/modules/host/registries.ts",
  // Existing exception (2026-12-19): Imports workspace editor/panel/tab types for SDK contract.
  "src/lib/modules/host/sdk.ts",
  // Existing exception (2026-12-19): Type-only TabKind import from use-tabs-store.
  "src/lib/modules/host/use-contributions.ts",
  // Existing exception (2026-12-19): Looks up module metadata via findModule.
  "src/lib/modules/plugin-state.ts",
]

const nativeIoAllowedLibFiles = [
  ...nativeIoAllowedFiles,
  ...nativeIoExceptions.filter(
    (file) => file.startsWith("src/lib/") && !libToComponentsExceptions.includes(file),
  ),
]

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
    // Audit snippets that are pasted into the browser console of the running app.
    files: ["docs/audit/**/scripts/*.js"],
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
    // Block dynamic import() of native IO/bindings outside storage and existing exceptions.
    // Repeat imeEnterSelectors because flat config replaces no-restricted-syntax per file.
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/lib/keyboard.ts",
      ...nativeIoAllowedFiles,
      ...nativeIoExceptions,
      "**/*.test.{ts,tsx}",
    ],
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
    ignores: [...nativeIoAllowedFiles, ...nativeIoExceptions, "**/*.test.{ts,tsx}"],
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
    ignores: [
      ...nativeIoAllowedFiles,
      ...nativeIoExceptions,
      ...libToComponentsExceptions,
      "**/*.test.{ts,tsx}",
    ],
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
    // Rule 2 for storage and Rule 1-only lib exceptions (still enforce Creative Workshop and Rule 2).
    files: nativeIoAllowedLibFiles,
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
  prettier,
)
