// @vitest-environment happy-dom
import { render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  isMobileShell: vi.fn(() => false),
  loadEmojiPicker: vi.fn(() => Promise.resolve([{ warmEmojiPicker: vi.fn() }, []] as const)),
  warmEmojiPicker: vi.fn(),
}))

vi.mock("@/lib/platform", () => ({
  isMobileShell: mocks.isMobileShell,
}))

vi.mock("@/lib/emoji/load-picker", () => ({
  loadEmojiPicker: mocks.loadEmojiPicker,
}))

vi.mock("next-themes", () => ({
  useTheme: () => ({ resolvedTheme: "dark" }),
}))

import { EmojiPickerWarmup } from "./emoji-picker-warmup"

describe("EmojiPickerWarmup", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mocks.isMobileShell.mockReset()
    mocks.isMobileShell.mockReturnValue(false)
    mocks.loadEmojiPicker.mockReset()
    mocks.loadEmojiPicker.mockResolvedValue([{ warmEmojiPicker: mocks.warmEmojiPicker }, []])
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("skips idle emoji picker warmup on mobile shells", () => {
    mocks.isMobileShell.mockReturnValue(true)

    render(<EmojiPickerWarmup />)
    vi.runAllTimers()

    expect(mocks.loadEmojiPicker).not.toHaveBeenCalled()
  })

  it("warms the emoji picker on desktop shells", () => {
    mocks.isMobileShell.mockReturnValue(false)

    render(<EmojiPickerWarmup />)
    vi.runAllTimers()

    expect(mocks.loadEmojiPicker).toHaveBeenCalledTimes(1)
    expect(mocks.loadEmojiPicker).toHaveBeenCalledWith("ru")
  })
})
