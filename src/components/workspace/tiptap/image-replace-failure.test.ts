// @vitest-environment happy-dom
// Replacing a picture and copying one fail for different reasons and say different things.
import { beforeEach, describe, expect, it, vi } from "vitest"

const storage = vi.hoisted(() => ({ pickAssetFile: vi.fn(), importAsset: vi.fn() }))
vi.mock("@/lib/storage", () => ({ ...storage, isTauri: () => true }))
vi.mock("./asset-resolver", () => ({
  getAssetContext: () => ({ vaultPath: "/vault", notePath: "/vault/note.md" }),
}))
vi.mock("./image-actions", () => ({
  copyImageToClipboard: () => Promise.reject(new Error("refused")),
}))
vi.mock("./image-save", () => ({ saveNoteImage: vi.fn() }))

import { useAppNoticesStore } from "../notices/use-app-notices-store"
import { copyImageAt, replaceImageAt } from "./image-commands"

beforeEach(() => useAppNoticesStore.setState({ notices: [] }))

describe("the notice of a picture command", () => {
  it("says for a replacement that the picture was not added and the note is unchanged", async () => {
    storage.pickAssetFile.mockResolvedValue("picked-asset:1")
    storage.importAsset.mockRejectedValue(new Error("No space left on device"))
    await replaceImageAt({} as never, 0, "assets/x.png")
    const [notice] = useAppNoticesStore.getState().notices
    expect(notice).toMatchObject({
      level: "warning",
      titleKey: "editorToolbar.imageAddFailed",
      lineKey: "notices.app.notAddedLine",
    })
  })

  it("keeps its own words for copying", async () => {
    const image = document.createElement("div")
    image.append(document.createElement("img"))
    const editor = { view: { nodeDOM: () => image } } as never
    await expect(copyImageAt(editor, 0)).resolves.toBe(false)
    const [notice] = useAppNoticesStore.getState().notices
    expect(notice).toMatchObject({
      titleKey: "editorToolbar.imageFailed",
      lineKey: "notices.app.nothingChanged",
    })
  })
})
