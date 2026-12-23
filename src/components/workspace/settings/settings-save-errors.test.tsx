// @vitest-environment happy-dom
import { cleanup, renderHook } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"
import { SETTINGS_SAVE_ERROR_EVENT } from "../app-config"
import { installSettingsSaveErrorListener, useSettingsSaveError } from "./settings-save-errors"

afterEach(cleanup)

it("retains save errors emitted before any Settings UI subscribes", () => {
  const dispose = installSettingsSaveErrorListener()
  try {
    window.dispatchEvent(
      new CustomEvent(SETTINGS_SAVE_ERROR_EVENT, { detail: { text: "Save failed" } }),
    )
    window.dispatchEvent(new CustomEvent(SETTINGS_SAVE_ERROR_EVENT, { detail: { text: 42 } }))
    const { result } = renderHook(useSettingsSaveError)
    expect(result.current).toBe("Save failed")
  } finally {
    dispose()
  }
})
