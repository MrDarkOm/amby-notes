// @vitest-environment happy-dom
import { cleanup, render } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import "@/lib/i18n"
import { MobileFilesStart } from "./mobile-files-start"

vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("motion/react")>()),
  useReducedMotion: () => true,
}))

afterEach(cleanup)

it("under reduced motion the files start screen only fades, with no travel", () => {
  const { container } = render(<MobileFilesStart items={[]} onOpen={() => {}} />)
  const start = container.querySelector<HTMLElement>("[data-mobile-start]")!
  expect(start.style.transform).not.toContain("translateY")
})
