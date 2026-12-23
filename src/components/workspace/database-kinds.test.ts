import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import i18n from "@/lib/i18n"
import {
  DATABASE_KINDS,
  kindLabels,
  nameAfterKindChange,
  TASK_BOARD_LABEL_KEYS,
} from "./database-kinds"

describe("database kinds", () => {
  it("offers Empty first", () => {
    expect(DATABASE_KINDS[0].kind).toBe("empty")
    expect(DATABASE_KINDS.map((entry) => entry.kind)).toContain("taskBoard")
  })

  it("names exactly the parts the core builds", () => {
    const source = readFileSync("crates/amby-core/src/database/mutations/kinds.rs", "utf8")
    const block = source.slice(source.indexOf("const TASK_BOARD_LABELS"))
    const keys = [
      ...block.slice(0, block.indexOf("];")).matchAll(/\("([a-zA-Z]+:[a-zA-Z]+)"/g),
    ].map((match) => match[1])
    expect([...TASK_BOARD_LABEL_KEYS]).toEqual(keys)
  })

  it("has a name for every part in every language", async () => {
    for (const language of ["ru", "en"]) {
      const t = i18n.getFixedT(language)
      const labels = kindLabels("taskBoard", t)
      expect(Object.keys(labels)).toHaveLength(TASK_BOARD_LABEL_KEYS.length)
      for (const [key, value] of Object.entries(labels)) {
        expect(value.trim(), `${language} ${key}`).not.toBe("")
        expect(value, `${language} ${key}`).not.toContain("databaseKinds")
      }
    }
    expect(kindLabels("empty", i18n.t.bind(i18n))).toEqual({})
  })

  it("gives the real names, not the last part of the key", () => {
    const ru = kindLabels("taskBoard", i18n.getFixedT("ru"))
    const en = kindLabels("taskBoard", i18n.getFixedT("en"))
    expect(ru["property:status"]).toBe("Статус")
    expect(ru["status:todo"]).toBe("К выполнению")
    expect(ru["heading:criteria"]).toBe("Критерии приёмки")
    expect(ru["item:criterion"]).toBe("Что должно быть готово")
    expect(en["property:status"]).toBe("Status")
    expect(en["status:inProgress"]).toBe("In Progress")
    expect(en["view:board"]).toBe("Board")
  })

  it("changes the offered name with the kind only while nobody typed one", () => {
    const t = i18n.getFixedT("en")
    expect(nameAfterKindChange("Untitled", "empty", "taskBoard", t)).toBe("Tasks")
    expect(nameAfterKindChange("Tasks", "taskBoard", "empty", t)).toBe("Untitled")
    expect(nameAfterKindChange("Roadmap", "empty", "taskBoard", t)).toBe("Roadmap")
  })
})
