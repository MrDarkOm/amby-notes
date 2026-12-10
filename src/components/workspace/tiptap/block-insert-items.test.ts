// @vitest-environment happy-dom
import { Editor } from "@tiptap/core"
import { describe, expect, it, vi } from "vitest"

import { loadLocale, localeResources, SUPPORTED_LANGUAGES } from "@/locales/resources"
import { filterBlockItems, getSlashItems } from "./block-insert-items"
import { schemaExtensions } from "./schema"

const strings = localeResources.ru.translation.blockItems as Record<
  string,
  { title: string; hint: string }
>
const filter = (query: string) =>
  filterBlockItems(
    getSlashItems(),
    query,
    (item) => strings[item.id].title,
    (item) => strings[item.id].hint,
  )

describe("the slash menu list", () => {
  it("finds Date and inserts today's local ISO date at the cursor", () => {
    const editor = new Editor({ extensions: schemaExtensions, content: "<p>before after</p>" })
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      vi.setSystemTime(new Date(2026, 0, 2, 0, 5))
      const [date] = filter("дата")
      expect(date?.id).toBe("date")
      expect(filter("гггг").map((item) => item.id)).toContain("date")
      editor.commands.setTextSelection(8)
      date.inline(editor)
      expect(editor.state.doc.firstChild?.firstChild?.toJSON()).toEqual({
        type: "text",
        text: "before 2026-01-02after",
      })
    } finally {
      vi.useRealTimers()
      editor.destroy()
    }
  })

  it("shows every block, group after group, when nothing is typed", () => {
    const all = filter("")
    expect(all).toHaveLength(getSlashItems().length)
    const groups = all.map((item) => item.category)
    const order = groups.filter((group, index) => group !== groups[index - 1])
    expect(order).toEqual(["text", "list", "media", "embed"])
  })

  it("narrows as the name is typed, in either case", () => {
    expect(filter("заг").map((item) => item.id)).toEqual(["h1", "h2", "h3", "h4", "h5", "h6"])
    expect(filter("ЗАГОЛОВОК 2").map((item) => item.id)).toEqual(["h2"])
    // "Список задач" starts with the query; the other two only contain the word.
    expect(filter("спис").map((item) => item.id)).toEqual(["task", "bullet", "ordered"])
  })

  it("puts a name that starts with the query before one that only contains it", () => {
    const ids = filter("код").map((item) => item.id)
    expect(ids[0]).toBe("code")
  })

  it("finds a block by its Markdown form and by its id", () => {
    expect(filter("```").map((item) => item.id)).toContain("code")
    expect(filter("h3").map((item) => item.id)).toEqual(["h3"])
  })

  it("has a title and a hint for every item in every language", async () => {
    await Promise.all(
      SUPPORTED_LANGUAGES.map(async ({ code }) => {
        const { blockItems } = await loadLocale(code)
        const table = blockItems as Record<string, { title: string; hint: string }>
        for (const item of getSlashItems()) {
          expect(table[item.id]?.title, `${code} ${item.id}`).toBeTruthy()
          expect(table[item.id]?.hint, `${code} ${item.id}`).toBeTruthy()
        }
      }),
    )
  })

  it("leaves nothing for text that names no block", () => {
    expect(filter("qwertyzz")).toEqual([])
  })
})
