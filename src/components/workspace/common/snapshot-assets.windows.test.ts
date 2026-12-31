import { describe, expect, it } from "vitest"

import { snapshotImagePaths } from "./snapshot-assets"

describe("snapshot images of a Windows vault", () => {
  it("keeps the verbatim prefix of the vault path", () => {
    expect(
      snapshotImagePaths("assets/photo.png", {
        vaultPath: "\\\\?\\C:\\Vault",
        notePath: "\\\\?\\C:\\Vault/.amby/archive/note.md",
      }),
    ).toEqual(["//?/C:/Vault/.amby/archive/assets/photo.png", "//?/C:/Vault/assets/photo.png"])
  })

  it("still refuses an address that leaves the vault", () => {
    expect(
      snapshotImagePaths("../secret.png", {
        vaultPath: "\\\\?\\C:\\Vault",
        notePath: "\\\\?\\C:\\Vault/note.md",
      }),
    ).toEqual([])
  })
})
