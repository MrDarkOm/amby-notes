import { describe, expect, it } from "vitest"
import { callCommand, unwrapCommandResult } from "./ipc-result"
import { desktopOperationError } from "./operation-error"

describe("unwrapCommandResult", () => {
  it("exposes stable storage error categories without relying on OS language", () => {
    for (const [message, code] of [
      ["Path not found: Note.md", "notFound"],
      ["Системе не удается найти указанный файл. (os error 2)", "notFound"],
      ["File already exists: Note.md", "alreadyExists"],
      ["Path escapes vault: ../Note.md", "invalidPath"],
      ["Disk unavailable", "operationFailed"],
    ])
      expect(desktopOperationError(message).code).toBe(code)
  })
  it("does not read a category out of the user's own folder name (IPC-06)", () => {
    for (const [message, code] of [
      [
        "Failed to write /vault/Collision notes/a.md: Permission denied (os error 13)",
        "permissionDenied",
      ],
      [
        "Path not accessible (/vault/Already exists/x): Permission denied (os error 13)",
        "permissionDenied",
      ],
      ["Failed to read /vault/Not found/a.md: Access is denied. (os error 5)", "permissionDenied"],
      ["Path escapes vault: /vault/Does not exist/../x", "invalidPath"],
      ["Disk error in /vault/Already exists notes/a.md", "operationFailed"],
    ])
      expect(desktopOperationError(message).code, message).toBe(code)
  })

  it("keeps the recovery code of a held file or database, typed and as a bare word", () => {
    expect(desktopOperationError("recoveryRequired").code).toBe("recoveryRequired")
    expect(desktopOperationError("Disk error in /vault/recoveryRequired/a.md").code).toBe(
      "operationFailed",
    )
    expect(() =>
      unwrapCommandResult({
        status: "error",
        error: { code: "recoveryRequired", detail: "recoveryRequired" },
      } as never),
    ).toThrowError(expect.objectContaining({ code: "recoveryRequired" }))
  })

  it("knows a property name the note has already by its code alone", () => {
    for (const code of ["propertyExists", "notFound"])
      expect(() =>
        unwrapCommandResult({
          status: "error",
          error: { code, detail: "No such property: propertyExists" },
        } as never),
      ).toThrowError(expect.objectContaining({ code }))
  })

  it("takes the category from the typed code when the command sends one", () => {
    expect(() =>
      unwrapCommandResult({
        status: "error",
        error: { code: "permissionDenied", detail: "Collision already exists" },
      } as never),
    ).toThrowError(expect.objectContaining({ code: "permissionDenied" }))
  })

  it("returns successful generated command data", () => {
    expect(unwrapCommandResult({ status: "ok", data: "note" })).toBe("note")
  })

  it("turns generated command errors into rejected caller errors", () => {
    expect(() => unwrapCommandResult({ status: "error", error: "No vault open" })).toThrow(
      "No vault open",
    )
  })
})

describe("callCommand", () => {
  const failure = (error: { code: string } | null) => new Error(error?.code ?? "broken")

  it("gives the data, or the port's own error for a refusal and for a broken call", async () => {
    expect(await callCommand(Promise.resolve({ status: "ok", data: 1 }), failure)).toBe(1)
    await expect(
      callCommand(Promise.resolve({ status: "error", error: { code: "busy" } }), failure),
    ).rejects.toThrow("busy")
    await expect(callCommand(Promise.reject(new Error("ipc")), failure)).rejects.toThrow("broken")
  })
})
