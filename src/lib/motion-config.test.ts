import { describe, expect, it } from "vitest"
import {
  mobileFadeSlideUp,
  mobileIslandMotion,
  mobileTransition,
  mobileTransitions,
  motionTransitions,
} from "./motion-config"

describe("mobile motion presets", () => {
  it("match the prototype tokens (160 / 210 / 270 ms, ease-out)", () => {
    expect(mobileTransitions.fast.duration).toBe(0.16)
    expect(mobileTransitions.std.duration).toBe(0.21)
    expect(mobileTransitions.sheet.duration).toBe(0.27)
    for (const preset of Object.values(mobileTransitions)) {
      expect(preset.ease).toEqual([0.22, 1, 0.36, 1])
    }
  })

  it("leave the desktop presets as they were", () => {
    expect(motionTransitions.fast.duration).toBe(0.08)
    expect(motionTransitions.default.duration).toBe(0.12)
    expect(motionTransitions.enter.duration).toBe(0.14)
    expect(motionTransitions.panel.duration).toBe(0.22)
    expect(motionTransitions.slow.duration).toBe(0.24)
  })

  it("resolve to the instant preset under reduced motion", () => {
    expect(mobileTransition("sheet", true)).toBe(motionTransitions.instant)
    expect(mobileTransition("sheet", false)).toBe(mobileTransitions.sheet)
    expect(mobileTransition("fast", null)).toBe(mobileTransitions.fast)
  })

  it("describe the prototype's fadeSlideUp and island entrance", () => {
    expect(mobileFadeSlideUp.initial).toEqual({ opacity: 0, y: 6 })
    expect(mobileFadeSlideUp.animate).toEqual({ opacity: 1, y: 0 })
    const island = mobileIslandMotion("left")
    expect(island.initial).toEqual({ opacity: 0, scale: 0.86, x: 8 })
    expect(island.exit).toEqual(island.initial)
    expect(mobileIslandMotion("right").initial.x).toBe(-8)
  })
})
