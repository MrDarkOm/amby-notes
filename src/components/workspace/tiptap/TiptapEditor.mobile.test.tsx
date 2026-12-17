// @vitest-environment happy-dom
import { act, cleanup, render } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { TiptapEditor } from "./TiptapEditor"

vi.mock("./BlockHandles", () => ({
  BlockHandles: () => <div data-testid="block-handles" className="amby-block-handles" />,
}))
vi.mock("./BubbleToolbar", () => ({ BubbleToolbar: () => null }))
vi.mock("./BlockInsertPanel", () => ({ BlockInsertPanel: () => null }))
vi.mock("./WikiLinkContextMenu", () => ({ WikiLinkContextMenu: () => null }))

const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36"
const DESKTOP_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function mount(userAgent: string) {
  vi.useFakeTimers()
  vi.stubGlobal("navigator", { ...navigator, userAgent })
  const view = render(<TiptapEditor value={"One\n\nTwo"} onChange={() => {}} />)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20)
  })
  return view
}

it("mounts no block handles, draggable blocks or active-block frame in a mobile shell", async () => {
  const { container } = await mount(ANDROID_UA)
  const prose = container.querySelector<HTMLElement>(".ProseMirror")!
  act(() => {
    prose.querySelector("p")!.dispatchEvent(new MouseEvent("click", { bubbles: true }))
  })
  expect(document.querySelector(".amby-block-handles")).toBeNull()
  expect(prose.querySelector('[draggable="true"]')).toBeNull()
  expect(document.querySelector(".amby-block-active, .is-active-block")).toBeNull()
})

it("keeps the block handles on desktop", async () => {
  await mount(DESKTOP_UA)
  expect(document.querySelector(".amby-block-handles")).not.toBeNull()
})
