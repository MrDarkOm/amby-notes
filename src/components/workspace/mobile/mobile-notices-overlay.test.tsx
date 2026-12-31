// @vitest-environment happy-dom
// The bell of the phone opens the same cards as the bell of the dock, not only their number.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { useNoticeJournalStore } from "@/lib/notices/use-notice-journal-store"
import { useAppNoticesStore } from "../notices/use-app-notices-store"
import { useNoticesStackStore } from "../notices/use-notices-stack-store"
import { NoticesStack } from "../notices/notices-stack"
import { createFakePort } from "../sync/fake-sync-port"
import { reportImageFailure } from "../tiptap/image-failure"
import { MobileNotices } from "./mobile-notices-overlay"

vi.mock("@/lib/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/platform")>()),
  isMobileShell: () => true,
}))

const run = vi.fn(async () => {})

function mount(onClose = vi.fn()) {
  render(
    <MobileNotices
      port={createFakePort()}
      syncState="local"
      onClose={onClose}
      onOpenSync={vi.fn()}
    />,
  )
  return onClose
}

beforeEach(async () => {
  await i18n.changeLanguage("en")
  run.mockClear()
  useAppNoticesStore.setState(useAppNoticesStore.getInitialState())
  useNoticeJournalStore.setState(useNoticeJournalStore.getInitialState())
  useNoticesStackStore.setState(useNoticesStackStore.getInitialState())
})
afterEach(cleanup)

it("says what happened and lets the person close it", () => {
  act(() => reportImageFailure())
  mount()
  fireEvent.click(screen.getByText(i18n.t("editorToolbar.imageFailed")))
  const close = screen.getAllByRole("button", { name: i18n.t("notices.centre.close") })
  fireEvent.click(close[close.length - 1])
  expect(screen.queryByText(i18n.t("editorToolbar.imageFailed"))).toBeNull()
  expect(screen.getByTestId("notices-empty")).toBeTruthy()
})

it("closes the layer when a card leads somewhere else", () => {
  act(() =>
    useAppNoticesStore.getState().post({
      id: "x",
      level: "warning",
      titleKey: "editorToolbar.imageFailed",
      lineKey: "notices.app.nothingChanged",
      action: { labelKey: "notices.centre.show", busy: false, run },
    }),
  )
  const onClose = mount()
  fireEvent.click(screen.getByText(i18n.t("editorToolbar.imageFailed")))
  fireEvent.click(screen.getByRole("button", { name: i18n.t("notices.centre.show") }))
  expect(run).toHaveBeenCalledTimes(1)
  expect(onClose).toHaveBeenCalledTimes(1)
})

it("draws no floating stack of the desktop on the phone", () => {
  act(() => useNoticesStackStore.getState().open())
  render(<NoticesStack port={createFakePort()} />)
  expect(screen.queryByTestId("notices-centre")).toBeNull()
})
