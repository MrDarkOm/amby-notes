import { afterEach, expect, it, vi } from "vitest"
import { commands } from "../bindings"
import { DesktopAdapter } from "./desktop-adapter"

afterEach(() => vi.restoreAllMocks())

it("gives the refusal of the backend by its code and keeps the detail out of the message", async () => {
  vi.spyOn(commands, "openAttachment").mockResolvedValue({
    status: "error",
    error: { code: "AttachmentNotFound", detail: "/v/PageTimeout.pdf" },
  })
  await expect(
    new DesktopAdapter().openAttachment("/v/N.md", "assets/x.pdf"),
  ).rejects.toMatchObject({
    name: "ExternalOpenError",
    code: "AttachmentNotFound",
    message: "AttachmentNotFound",
  })
})

it("says that opening failed when the call itself broke", async () => {
  vi.spyOn(commands, "openWebAddress").mockRejectedValue(new Error("ipc"))
  await expect(new DesktopAdapter().openWebAddress("https://a.b")).rejects.toMatchObject({
    code: "OpenFailed",
  })
})
