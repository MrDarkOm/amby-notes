// @vitest-environment happy-dom
import * as React from "react"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { ExtensionApi } from "@amby/plugin-api"
import { SUPPORTED_LANGUAGES } from "@/lib/i18n"
import { excalidrawLanguage } from "./excalidraw-language"
import { SketchNoteEmbeddable } from "./sketch-note-embeddable"
import { SKETCH_MODULE_DEFINITION } from "./sketch-module"

const Editor = vi.hoisted(() => vi.fn((_props: Record<string, unknown>) => null))
vi.mock("./sketch-editor", () => ({ SketchEditor: Editor }))

afterEach(cleanup)

it("gives the editor the file access of the plugin", async () => {
  const register = vi.fn()
  const readFile = vi.fn()
  await SKETCH_MODULE_DEFINITION.activate({
    documentEditors: { register },
    files: { register: vi.fn() },
    readFile,
  } as unknown as ExtensionApi)
  const loaded = await register.mock.calls[0][0].load()
  render(React.createElement(loaded.default, { value: "{}", onChange: vi.fn(), vault: "/v" }))
  expect(Editor.mock.calls[0][0]).toMatchObject({ value: "{}", vault: "/v", readFile })
})

it("shows a note on a card, read by its path in the vault", async () => {
  const readFile = vi.fn(async () => "---\nid: 1\n---\nBody of the **note**")
  render(<SketchNoteEmbeddable notePath="/v/a/My note.md" vault="/v" readFile={readFile} />)
  expect(await screen.findByText("note")).toBeTruthy()
  expect(screen.getByRole("heading").textContent).toBe("My note")
  expect(readFile).toHaveBeenCalledWith("a/My note.md")
})

it("knows the Excalidraw language of every language of Amby", () => {
  for (const { code } of SUPPORTED_LANGUAGES) {
    expect(excalidrawLanguage(code).split("-")[0]).toBe(code.split("-")[0])
  }
  expect(excalidrawLanguage("xx")).toBe("en")
})
