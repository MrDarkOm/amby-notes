/**
 * `@amby/plugin-api/testing` — Test utilities for Amby Notes plugin unit and component tests.
 */

import type { TFunction } from "i18next"
import { getTestingExport } from "./runtime-bridge"
import type {
  DatabaseOperationErrorLike,
  FailureReason,
  ProjectOperationErrorLike,
} from "./storage"

/** Opens an `AmbySelect` combobox by accessible name and picks an option by label. */
export function chooseOption(name: string | RegExp, option: string | RegExp): Promise<void> {
  return getTestingExport<typeof chooseOption>("chooseOption")(name, option)
}

/** Returns the text currently displayed by an `AmbySelect` combobox. */
export function selectedText(name: string | RegExp): string {
  return getTestingExport<typeof selectedText>("selectedText")(name)
}

/** Builds a typed `DatabaseOperationError` matching the desktop adapter's failure shape. */
export function databaseFailure(
  reason: FailureReason,
  raw?: string,
  code?: string,
): DatabaseOperationErrorLike {
  return getTestingExport<typeof databaseFailure>("databaseFailure")(reason, raw, code)
}

/** Builds an unclassified `ProjectOperationError` (`kind: "failed"`). */
export function projectFailure(code?: string, raw?: string): ProjectOperationErrorLike {
  return getTestingExport<typeof projectFailure>("projectFailure")(code, raw)
}

/** Builds a `ProjectOperationError` with `kind: "revisionConflict"`. */
export function projectRevisionConflict(): ProjectOperationErrorLike {
  return getTestingExport<typeof projectRevisionConflict>("projectRevisionConflict")()
}

/** Switches the host test i18n language (e.g. `"ru"`, `"en"`). */
export function setTestLanguage(lang: string): Promise<void> {
  return getTestingExport<typeof setTestLanguage>("setTestLanguage")(lang)
}

/** Registers a plugin's translation bundles into the host test i18n instance under `namespace`. */
export function registerPluginResources(
  namespace: string,
  bundles: Record<string, Record<string, unknown>>,
): void {
  return getTestingExport<typeof registerPluginResources>("registerPluginResources")(
    namespace,
    bundles,
  )
}

/** Removes a plugin's translation bundles from the host test i18n instance. */
export function removePluginResources(namespace: string, languages?: readonly string[]): void {
  return getTestingExport<typeof removePluginResources>("removePluginResources")(
    namespace,
    languages,
  )
}

/** Returns a fixed-language translator scoped to `[namespace, "translation"]` for unit tests. */
export function getFixedTestT(namespace: string, lang: string): TFunction {
  return getTestingExport<typeof getFixedTestT>("getFixedTestT")(namespace, lang)
}

/** Formats a keyboard shortcut string for platform-aware assertions (e.g. `"Mod+Z"`). */
export function formatShortcut(combo: string): string {
  return getTestingExport<typeof formatShortcut>("formatShortcut")(combo)
}

/** Formats the platform-aware Redo shortcut label for assertions. */
export function formatRedoShortcut(): string {
  return getTestingExport<typeof formatRedoShortcut>("formatRedoShortcut")()
}
