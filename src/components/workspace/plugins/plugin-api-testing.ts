/**
 * Host test-harness implementation of `@amby/plugin-api/testing`.
 */

import type { TFunction } from "i18next"
import i18n, { setLanguage, SUPPORTED_LANGUAGES } from "@/lib/i18n"
import { chooseOption, selectedText } from "@/lib/test-utils/amby-select"
import { databaseFailure, projectFailure, projectRevisionConflict } from "@/lib/test-utils/errors"
import { formatRedoShortcut, formatShortcut } from "@/components/workspace/keyboard-shortcuts"

export {
  chooseOption,
  selectedText,
  databaseFailure,
  projectFailure,
  projectRevisionConflict,
  formatShortcut,
  formatRedoShortcut,
}

export async function setTestLanguage(lang: string): Promise<void> {
  await setLanguage(lang)
}

export function registerPluginResources(
  namespace: string,
  bundles: Record<string, Record<string, unknown>>,
): void {
  for (const [lang, bundle] of Object.entries(bundles)) {
    i18n.addResourceBundle(lang, namespace, bundle, true, true)
  }
}

export function removePluginResources(
  namespace: string,
  languages: readonly string[] = SUPPORTED_LANGUAGES.map((entry) => entry.code),
): void {
  for (const lang of languages) {
    i18n.removeResourceBundle(lang, namespace)
  }
}

export function getFixedTestT(namespace: string, lang: string): TFunction {
  return i18n.getFixedT(lang, [namespace, "translation"])
}
