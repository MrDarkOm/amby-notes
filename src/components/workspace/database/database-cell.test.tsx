import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import "@/lib/i18n"
import { DatabaseCell } from "./database-cell"

describe("DatabaseCell", () => {
  it("shows a stored relation as a loading chip, never as its raw note ID", () => {
    const noteId = "01J00000000000000000000002"
    const html = renderToStaticMarkup(
      <DatabaseCell
        property={{
          propertyId: "01J00000000000000000000000",
          name: "Related",
          propertyType: "relation",
          configJson: "{}",
          options: [],
        }}
        valuesJson={JSON.stringify({
          "01J00000000000000000000000": { type: "relation", targetNoteIds: [noteId] },
        })}
        pending={false}
        onCommit={async () => undefined}
      />,
    )

    expect(html).not.toContain(noteId)
    expect(html).toContain("aria-busy")
    // Unlinking stays possible while the title is still loading.
    expect(html).toContain("<button")
  })

  it.each([
    ["relation", '{"targetDatabaseId":"db"}'],
    ["checkbox", "{}"],
  ])("says in a %s cell why the change was refused", (propertyType, configJson) => {
    const markup = renderToStaticMarkup(
      <DatabaseCell
        property={{
          propertyId: "p",
          name: "P",
          propertyType,
          configJson,
          options: [],
        }}
        valuesJson="{}"
        pending={false}
        error="Refused"
        onCommit={async () => undefined}
      />,
    )
    expect(markup).toContain('role="img"')
    expect(markup).toContain('aria-label="Refused"')
  })

  describe("files cells", () => {
    const files = {
      propertyId: "f",
      name: "Attachments",
      propertyType: "files",
      configJson: "{}",
      options: [],
    }
    const render = (valuesJson: string, wrap = false) =>
      renderToStaticMarkup(
        <DatabaseCell
          property={files}
          valuesJson={valuesJson}
          wrap={wrap}
          pending={false}
          onCommit={async () => undefined}
        />,
      )
    const filled = (items: unknown[]) => JSON.stringify({ f: { type: "files", items } })

    it("names the stored files, read only", () => {
      const html = render(filled([{ name: "map.png" }, { name: "notes.pdf" }]))
      expect(html).toContain("map.png")
      expect(html).toContain("notes.pdf")
      expect(html).not.toContain("—")
      expect(html).not.toContain("<input")
      expect(html).not.toContain("<button")
    })

    it("names a file without a stored name by its path", () => {
      expect(render(filled([{ name: "", relativePath: "assets/c.png" }]))).toContain("c.png")
    })

    it("keeps one line unless the column wraps", () => {
      const value = filled([{ name: "map.png" }])
      expect(render(value)).toContain("flex-nowrap")
      expect(render(value, true)).not.toContain("flex-nowrap")
    })

    it("shows a dash for no files", () => {
      expect(render("{}")).toContain("—")
      expect(render(filled([]))).toContain("—")
    })
  })

  describe("computed cells", () => {
    const rollup = {
      propertyId: "r",
      name: "Progress",
      propertyType: "rollup",
      configJson: JSON.stringify({ aggregation: "percentChecked" }),
      options: [],
    }
    const render = (valuesJson: string, computedError?: string) =>
      renderToStaticMarkup(
        <DatabaseCell
          property={rollup}
          valuesJson={valuesJson}
          pending={false}
          computedError={computedError}
          onCommit={async () => undefined}
        />,
      )

    it("shows the value, with a percent sign for a share", () => {
      expect(render(JSON.stringify({ r: { type: "number", decimal: "60.00" } }))).toContain("60%")
    })

    it("shows zero as zero and an empty rollup as no data", () => {
      expect(render(JSON.stringify({ r: { type: "number", decimal: "0" } }))).toContain(">0%<")
      expect(render(JSON.stringify({ r: { type: "null" } }))).toContain("нет данных")
    })

    it("shows an error only when the calculation failed, not for an unset cell", () => {
      expect(render("{}", "overflow")).toContain("Ошибка вычисления")
      expect(render("{}")).not.toContain("Ошибка")
    })
  })

  describe("text cells", () => {
    const text = {
      propertyId: "t",
      name: "Notes",
      propertyType: "text",
      configJson: "{}",
      options: [],
    }
    const render = (props: { wrap?: boolean; compact?: boolean; flush?: boolean }) =>
      renderToStaticMarkup(
        <DatabaseCell
          property={text}
          valuesJson={JSON.stringify({ t: { type: "text", text: "A long note" } })}
          pending={false}
          onCommit={async () => undefined}
          {...props}
        />,
      )

    it("ends a single-line text cell with an ellipsis, not mid-letter", () => {
      expect(render({})).toContain("text-ellipsis")
    })

    it("lets a wrapped text cell wrap instead", () => {
      expect(render({ wrap: true })).not.toContain("text-ellipsis")
    })

    it("starts a flush compact wrapped value at the same inset as the other values", () => {
      const flush = render({ wrap: true, compact: true, flush: true })
      expect(flush).toContain("px-0")
      expect(flush).not.toContain("py-0.5")
      expect(render({ wrap: true, compact: true })).toContain("py-0.5")
    })
  })
})
