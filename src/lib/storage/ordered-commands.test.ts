import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import {
  orderCommands,
  RECOVERY_MUTATION_COMMANDS,
  VAULT_MUTATION_COMMANDS,
} from "./ordered-commands"

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => (resolve = done))
  return { promise, resolve }
}
const tick = () => new Promise((done) => setTimeout(done, 0))

function fake() {
  const gates: Record<string, ReturnType<typeof deferred>> = {}
  const calls: string[] = []
  const command = (name: string) => (tag: string) => {
    calls.push(`${name}:${tag}`)
    gates[tag] = deferred()
    return gates[tag].promise
  }
  const commands = orderCommands({
    setNotePropertyValue: command("set"),
    writeNote: command("write"),
    loadVault: command("load"),
    readNote: command("read"),
    reindexVault: command("reindex"),
    saveRecovery: command("saveDraft"),
    deleteRecovery: command("deleteDraft"),
  })
  return { commands, gates, calls }
}

describe("ordered vault commands", () => {
  it("sends a write only after the previous one answered, and reads at once", async () => {
    const { commands, gates, calls } = fake()
    void commands.setNotePropertyValue("first")
    void commands.writeNote("second")
    void commands.readNote("read")
    expect(calls).toEqual(["set:first", "read:read"])
    gates.first.resolve()
    await tick()
    expect(calls).toEqual(["set:first", "read:read", "write:second"])
  })

  it("does not hold writeNote or saveRecovery behind an in-flight reindexVault", async () => {
    const { commands, gates, calls } = fake()
    void commands.reindexVault("idx")
    void commands.saveRecovery("draft")
    void commands.writeNote("first")
    void commands.writeNote("second")
    expect(calls).toEqual(["reindex:idx", "saveDraft:draft", "write:first"])
    gates.first.resolve()
    await tick()
    expect(calls).toEqual(["reindex:idx", "saveDraft:draft", "write:first", "write:second"])
    gates.idx.resolve()
    gates.draft.resolve()
    gates.second.resolve()
  })

  it("orders recovery draft commands independently of vault writes", async () => {
    const { commands, gates, calls } = fake()
    void commands.writeNote("save")
    void commands.saveRecovery("draft")
    void commands.deleteRecovery("drop")
    expect(calls).toEqual(["write:save", "saveDraft:draft"])
    gates.draft.resolve()
    await tick()
    expect(calls).toEqual(["write:save", "saveDraft:draft", "deleteDraft:drop"])
    gates.save.resolve()
    gates.drop.resolve()
  })

  it("lets earlier draft commands finish before the vault is switched", async () => {
    // Sent together, the switch can win and the backend refuses to remove the obsolete draft.
    const { commands, gates, calls } = fake()
    void commands.saveRecovery("draft")
    void commands.deleteRecovery("drop")
    void commands.loadVault("other")
    expect(calls).toEqual(["saveDraft:draft"])
    gates.draft.resolve()
    await tick()
    expect(calls).toEqual(["saveDraft:draft", "deleteDraft:drop"])
    gates.drop.resolve()
    await tick()
    expect(calls).toEqual(["saveDraft:draft", "deleteDraft:drop", "load:other"])
  })

  it("lets an earlier write finish before the vault is switched", async () => {
    const { commands, gates, calls } = fake()
    void commands.writeNote("edit")
    void commands.loadVault("other")
    expect(calls).toEqual(["write:edit"])
    gates.edit.resolve()
    await tick()
    expect(calls).toEqual(["write:edit", "load:other"])
  })

  it("does not hold a write made during a switch until the new vault is open", async () => {
    // Sent at once, the backend refuses it; held back, it would land in the new vault.
    const { commands, gates, calls } = fake()
    void commands.loadVault("other")
    void commands.writeNote("late")
    expect(calls).toEqual(["load:other", "write:late"])
    gates.other.resolve()
    gates.late.resolve()
    await tick()
    void commands.writeNote("next")
    expect(calls[calls.length - 1]).toBe("write:next")
  })

  it("keeps going after a failed command", async () => {
    const writeNote = vi
      .fn()
      .mockRejectedValueOnce(new Error("disk"))
      .mockResolvedValueOnce("saved")
    const commands = orderCommands({ writeNote })
    await expect(commands.writeNote()).rejects.toThrow("disk")
    await expect(commands.writeNote()).resolves.toBe("saved")
  })

  it("lists every command the backend serializes", () => {
    const root = join(__dirname, "..", "..", "..", "src-tauri", "src")
    const files = [
      "app_data.rs",
      ...readdirSync(join(root, "commands"), { recursive: true, encoding: "utf8" })
        .filter((name) => name.endsWith(".rs") && !/test|mutation_queue/u.test(name))
        .map((name) => `commands/${name}`),
    ]
    const found: string[] = []
    const foundRecovery: string[] = []
    for (const file of files) {
      const source = readFileSync(join(root, file), "utf8")
        .replace(/\r\n/g, "\n")
        .split("#[cfg(test)]\nmod ")[0]
      for (const block of source.split("#[tauri::command").slice(1)) {
        const name = /fn (\w+)/u.exec(block)?.[1]
        const body = block.split("\n}\n")[0]
        if (!name) continue
        const camel = name.replace(/_(\w)/gu, (_, letter: string) => letter.toUpperCase())
        if (/vault_mutation\w*[!(]|ordered_mutation\w*\(|_mutation!\(/u.test(body))
          found.push(camel)
        if (/recovery_mutation\w*\(/u.test(body)) foundRecovery.push(camel)
      }
    }
    expect(found.length).toBeGreaterThan(80)
    expect([...VAULT_MUTATION_COMMANDS].sort()).toEqual(found.sort())
    expect([...RECOVERY_MUTATION_COMMANDS].sort()).toEqual(foundRecovery.sort())
  })
})
