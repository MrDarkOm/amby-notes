// @vitest-environment happy-dom
import { Editor } from "@tiptap/core"
import { beforeEach, describe, expect, it, vi } from "vitest"

const storage = vi.hoisted(() => ({
  pickAssetFile: vi.fn(),
  importAsset: vi.fn(),
}))
vi.mock("@/lib/storage", () => storage)

import { useAppNoticesStore } from "../notices/use-app-notices-store"
import { getSlashItems } from "./block-insert-items"
import { schemaExtensions } from "./schema"

const ctx = { vaultPath: "/vault", notePath: "/vault/note.md" } as never
const item = (id: string) => getSlashItems().find((candidate) => candidate.id === id)!

function notices() {
  return useAppNoticesStore.getState().notices
}

describe("picking a file or an image from the block menu", () => {
  beforeEach(() => {
    storage.pickAssetFile.mockReset()
    storage.importAsset.mockReset()
    useAppNoticesStore.setState({ notices: [] })
  })

  it.each([
    ["image-local", "editorToolbar.imageAddFailed"],
    ["file-local", "editorToolbar.fileFailed"],
  ])("%s does not claim to know why it failed", async (id, titleKey) => {
    const editor = new Editor({ extensions: schemaExtensions, content: "<p>text</p>" })
    storage.pickAssetFile.mockResolvedValue("picked-asset:1")
    storage.importAsset.mockRejectedValue(new Error("No space left on device"))
    await item(id).inline(editor, ctx)
    const [notice] = notices()
    expect(notice).toMatchObject({
      level: "warning",
      titleKey,
      lineKey: "notices.app.notAddedLine",
    })
    editor.destroy()
  })

  it.each([
    ["image-local", "image-failed"],
    ["file-local", "file-failed"],
  ])("%s reports a failed import as one warning and leaves the note alone", async (id, notice) => {
    const editor = new Editor({ extensions: schemaExtensions, content: "<p>text</p>" })
    storage.pickAssetFile.mockResolvedValue("picked-asset:1")
    storage.importAsset.mockRejectedValue(new Error("Attachment exceeds maximum allowed limit"))
    const before = editor.getHTML()
    await expect(item(id).inline(editor, ctx)).resolves.toBeUndefined()
    expect(editor.getHTML()).toBe(before)
    const posted = notices().filter((entry) => entry.id === notice)
    expect(posted).toHaveLength(1)
    expect(JSON.stringify(posted)).not.toContain("exceeds")
    editor.destroy()
  })

  it.each(["image-local", "file-local"])(
    "%s stays silent when the picker is cancelled",
    async (id) => {
      const editor = new Editor({ extensions: schemaExtensions, content: "<p>text</p>" })
      storage.pickAssetFile.mockResolvedValue(null)
      await item(id).inline(editor, ctx)
      expect(storage.importAsset).not.toHaveBeenCalled()
      expect(notices()).toHaveLength(0)
      editor.destroy()
    },
  )
})
