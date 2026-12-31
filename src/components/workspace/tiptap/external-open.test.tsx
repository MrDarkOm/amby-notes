// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import "@/lib/i18n"
import i18n from "@/lib/i18n"
import { ExternalOpenError } from "@/lib/storage/external-error"
import { isKnownDebugEvent } from "@/lib/debug/event-codes"
import { useAppNoticesStore } from "../notices/use-app-notices-store"

/** The text of the one notice in the centre, as the person reads it. */
function noticeText() {
  const [notice] = useAppNoticesStore.getState().notices
  return notice ? i18n.t(notice.titleKey, notice.params ?? {}) : ""
}

const calls = vi.hoisted(() => ({
  openAttachment: vi.fn<(note: string, attachment: string) => Promise<void>>(),
  openWebAddress: vi.fn<(address: string) => Promise<void>>(),
}))

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  ...calls,
}))

import { AttachmentPlayer } from "./attachment-view"
import {
  attachmentFilePath,
  openAttachmentWithSystem,
  openErrorMessage,
  openWebAddressInBrowser,
} from "./external-open"

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  useAppNoticesStore.setState(useAppNoticesStore.getInitialState())
})

describe("the Open button of an attachment card", () => {
  it("hands the system the note and the file as the note wrote it, without an anchor", async () => {
    calls.openAttachment.mockResolvedValue()
    render(
      <AttachmentPlayer
        kind="pdf"
        candidates={["a"]}
        name="report.pdf"
        open={{ notePath: "/vault/Note.md", address: "assets/report.pdf#page=3" }}
      />,
    )
    fireEvent.click(screen.getByRole("button", { name: "Открыть" }))
    await waitFor(() =>
      expect(calls.openAttachment).toHaveBeenCalledWith("/vault/Note.md", "assets/report.pdf"),
    )
    expect(useAppNoticesStore.getState().notices).toEqual([])
  })

  it("has no button for an address outside the vault, nor where nothing can be opened", () => {
    const { rerender } = render(
      <AttachmentPlayer
        kind="pdf"
        candidates={[]}
        name="x.pdf"
        remote
        open={{ notePath: "/vault/Note.md", address: "https://example.com/x.pdf" }}
      />,
    )
    expect(screen.queryByRole("button")).toBeNull()
    rerender(<AttachmentPlayer kind="pdf" candidates={["a"]} name="x.pdf" open={null} />)
    expect(screen.queryByRole("button")).toBeNull()
  })
})

describe("a player", () => {
  it("is drawn without React warnings, and a new address rebuilds it", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const { container, rerender } = render(
      <AttachmentPlayer kind="audio" candidates={["a.mp3"]} name="a.mp3" />,
    )
    const first = container.querySelector("audio")
    rerender(<AttachmentPlayer kind="audio" candidates={["b.mp3"]} name="a.mp3" />)
    rerender(<AttachmentPlayer kind="video" candidates={["c.mp4"]} name="c.mp4" />)
    expect(container.querySelector("video")?.getAttribute("src")).toBe("c.mp4#t=0.001")
    expect(first?.isConnected).toBe(false)
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })
})

describe("a video", () => {
  it("asks for its first frame, so that a picture is shown before it is played", () => {
    const { container } = render(
      <AttachmentPlayer kind="video" candidates={["a/b.mp4"]} name="b.mp4" />,
    )
    expect(container.querySelector("video")?.getAttribute("src")).toBe("a/b.mp4#t=0.001")
    expect(container.querySelector("video")?.getAttribute("preload")).toBe("metadata")
  })
})

describe("a file card", () => {
  it("opens with Cmd or Ctrl and a click anywhere on it, and not with a plain click", async () => {
    calls.openAttachment.mockResolvedValue()
    render(
      <AttachmentPlayer
        kind="file"
        candidates={["a"]}
        name="x.zip"
        open={{ notePath: "/vault/Note.md", address: "assets/x.zip" }}
      />,
    )
    const card = screen.getByText("x.zip")
    fireEvent.click(card)
    expect(calls.openAttachment).not.toHaveBeenCalled()
    fireEvent.click(card, { metaKey: true })
    await waitFor(() =>
      expect(calls.openAttachment).toHaveBeenCalledWith("/vault/Note.md", "assets/x.zip"),
    )
  })
})

describe("a refusal", () => {
  it("is explained in words in the centre, as a warning that does not shout, not as a code or a path", async () => {
    calls.openAttachment.mockRejectedValue(
      new ExternalOpenError("AttachmentTypeNotAllowed", "/vault/tool.command"),
    )
    await openAttachmentWithSystem("/vault/Note.md", "assets/tool.command")
    const { notices } = useAppNoticesStore.getState()
    expect(notices).toHaveLength(1)
    // Nothing is lost and nobody waits: `warning`, so no toast (docs/notices.md, sections 2.1 and 4).
    expect(notices[0].level).toBe("warning")
    expect(noticeText()).toMatch(/программа или скрипт/u)
    expect(JSON.stringify(notices[0])).not.toContain("AttachmentTypeNotAllowed")
  })

  it("covers every code the backend can answer with", () => {
    const codes = [
      "AttachmentNotFound",
      "AttachmentOutsideAssets",
      "AttachmentTypeNotAllowed",
      "AddressNotAllowed",
      "OpenFailed",
    ] as const
    const texts = codes.map((code) => openErrorMessage(new ExternalOpenError(code)))
    expect(new Set(texts).size).toBe(texts.length)
    for (const text of texts) expect(text).not.toMatch(/Attachment|Address|OpenFailed/u)
  })

  it("is told by its code, never by words in a message, which may carry the name of a file", () => {
    const general = openErrorMessage(new ExternalOpenError("OpenFailed"))
    expect(openErrorMessage(new Error("cannot open PageTimeout.pdf"))).toBe(general)
    expect(openErrorMessage(new ExternalOpenError("OpenFailed", "PageTimeout.pdf"))).toBe(general)
  })

  it("is reported for a web address too, and never rejects", async () => {
    calls.openWebAddress.mockRejectedValue(new ExternalOpenError("AddressNotAllowed"))
    await expect(openWebAddressInBrowser("javascript:alert(1)")).resolves.toBeUndefined()
    expect(useAppNoticesStore.getState().notices).toHaveLength(1)
  })
})

describe("attachmentFilePath", () => {
  it("drops an anchor or a query after the file name", () => {
    expect(attachmentFilePath("assets/a.pdf#page=2")).toBe("assets/a.pdf")
    expect(attachmentFilePath("assets/a.mp4?t=5")).toBe("assets/a.mp4")
    expect(attachmentFilePath("assets/a.pdf")).toBe("assets/a.pdf")
  })
})

describe("diagnostics", () => {
  it("knows the events of a refused open, so they are not logged as invalid ones", () => {
    expect(isKnownDebugEvent("external_open.refused")).toBe(true)
    expect(isKnownDebugEvent("external_open.dialog_failed")).toBe(true)
  })
})
