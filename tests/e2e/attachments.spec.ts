import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import {
  expectEditorSettles,
  expectResponsive,
  liveEditor,
  openInLive,
  seedVault,
  storedMarkdown,
  waitForAutosaveWindow,
  test,
} from "./support"
import { caretKeys } from "./platform"

const text = localeResources.ru.translation.attachment

const NOTE = [
  "Intro line.",
  "",
  "![beep.wav](assets/beep.wav)",
  "",
  "![missing.mp4](assets/missing.mp4)",
  "",
  "![report.pdf](assets/report.pdf)",
  "",
  "![[beep.wav]]",
  "",
  "![[report.pdf#page=3]]",
  "",
  "![outside.mp4](https://example.com/outside.mp4)",
  "",
  "[plain.pdf](assets/plain.pdf)",
  "",
  "![tool.pdf.command](assets/tool.pdf.command)",
  "",
  "![photo](assets/photo.png)",
  "",
  "Closing line.",
  "",
].join("\n")

/** A picture with a size, so that there is room beside it on its line. */
const PICTURE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#888"/></svg>'

/** A half-second of silence as a WAV file: small, and every browser can play it. */
function silentWav(): Buffer {
  const samples = 4000
  const header = Buffer.alloc(44)
  header.write("RIFF", 0)
  header.writeUInt32LE(36 + samples, 4)
  header.write("WAVEfmt ", 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(8000, 24)
  header.writeUInt32LE(8000, 28)
  header.writeUInt16LE(1, 32)
  header.writeUInt16LE(8, 34)
  header.write("data", 36)
  header.writeUInt32LE(samples, 40)
  return Buffer.concat([header, Buffer.alloc(samples, 0x80)])
}

async function serveFiles(page: Page, requested: string[]) {
  await page.route("**/web-vault/**", (route) => {
    const path = new URL(route.request().url()).pathname
    requested.push(path)
    if (path.endsWith("/assets/photo.png")) {
      return route.fulfill({ status: 200, contentType: "image/svg+xml", body: PICTURE })
    }
    if (path.endsWith("/assets/beep.wav")) {
      return route.fulfill({ status: 200, contentType: "audio/wav", body: silentWav() })
    }
    return route.fulfill({ status: 404, body: "" })
  })
}

test("audio is played in place, a PDF is a card, and the note keeps its bytes", async ({
  page,
}) => {
  const requested: string[] = []
  const outside: string[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (/^https?:$/u.test(url.protocol) && url.hostname !== "localhost") outside.push(request.url())
  })
  await serveFiles(page, requested)
  await seedVault(page, { Files: NOTE })
  await openInLive(page, "Files")
  const editor = liveEditor(page)

  // `![beep.wav](assets/beep.wav)` and `![[beep.wav]]` both become a player that loaded the file.
  const players = editor.locator("audio")
  await expect(players).toHaveCount(2)
  for (const index of [0, 1]) {
    await expect
      .poll(() => players.nth(index).evaluate((audio: HTMLAudioElement) => audio.duration))
      .toBeGreaterThan(0.3)
    await expect(players.nth(index)).toHaveAttribute("controls", "")
  }

  // A PDF is a card with its name; so is the Obsidian embed of one.
  await expect(editor.locator('[data-attachment="pdf"]')).toHaveCount(2)
  await expect(editor.locator('[data-attachment="pdf"]').first()).toContainText("report.pdf")
  await expect(editor.locator('[data-attachment="pdf"]').first()).toContainText(text.pdf)

  // A video that cannot be loaded falls back to a card instead of a dead player.
  const missing = editor.locator('[data-attachment="video"]', { hasText: "missing.mp4" })
  await expect(missing).toContainText(text.unplayable)
  await expect(editor.locator("video")).toHaveCount(0)

  // An address outside the vault is not loaded at all.
  const remote = editor.locator('[data-attachment="video"]', { hasText: "outside.mp4" })
  await expect(remote).toContainText(text.remote)
  expect(outside).toEqual([])

  // Any other file in the vault is a card as well, not a broken picture; whether it may be
  // opened is decided when the button is pressed (and `.command` never is).
  const other = editor.locator('[data-attachment="file"]', { hasText: "tool.pdf.command" })
  await expect(other).toContainText(text.file)
  await expect(editor.locator(".amby-image-wrap img")).toHaveCount(1)

  // A plain link stays a link.
  await expect(editor.getByRole("link", { name: "plain.pdf" })).toBeVisible()
  await expect(editor.locator('[data-attachment="pdf"]', { hasText: "plain.pdf" })).toHaveCount(0)

  expect(requested.some((path) => path.endsWith("/assets/beep.wav"))).toBe(true)
  await expectEditorSettles(page)
  await waitForAutosaveWindow(page)
  expect(await storedMarkdown(page, "Files")).toBe(NOTE)
  await expectResponsive(page)
})

test("a drag that starts on a player's controls is not a drag of the node", async ({ page }) => {
  await serveFiles(page, [])
  await seedVault(page, { Files: NOTE })
  await openInLive(page, "Files")
  const audio = liveEditor(page).locator("audio").first()
  await expect(audio).toBeVisible()
  // The node view's element is draggable, so a press and a move on the controls started a
  // drag of the whole node, which took the mouse and left the scrubber glued to it.
  await liveEditor(page).evaluate((editor) => {
    const seen: string[] = []
    ;(window as unknown as { __seen: string[] }).__seen = seen
    for (const type of ["mousedown", "dragstart"]) {
      editor.addEventListener(type, () => seen.push(type))
    }
  })
  const box = (await audio.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 4 })
  await page.mouse.up()
  const seen = () => page.evaluate(() => (window as unknown as { __seen: string[] }).__seen)
  expect((await seen()).filter((type) => type === "dragstart")).toEqual([])
  // A press beside the player still reaches the editor.
  await liveEditor(page).getByText("Intro line.").click()
  expect(await seen()).toContain("mousedown")
  await waitForAutosaveWindow(page)
  expect(await storedMarkdown(page, "Files")).toBe(NOTE)
})

test("typing next to attachments rewrites only the edited paragraph", async ({ page }) => {
  await serveFiles(page, [])
  await seedVault(page, { Files: NOTE })
  await openInLive(page, "Files")
  await liveEditor(page).getByText("Closing line.").click()
  await page.keyboard.press(caretKeys.lineEnd)
  await page.keyboard.type(" Typed.")
  await expect
    .poll(() => storedMarkdown(page, "Files"))
    .toBe(NOTE.replace("Closing line.", "Closing line. Typed."))
  await expect(liveEditor(page).locator("audio")).toHaveCount(2)
})

test("text typed beside a picture alone on its line goes to a new line", async ({ page }) => {
  await serveFiles(page, [])
  await seedVault(page, { Files: NOTE })
  await openInLive(page, "Files")
  await liveEditor(page).getByText("Closing line.").click()
  await page.keyboard.press(caretKeys.lineStart)
  // From the start of the last line the cursor goes up beside the picture.
  await page.keyboard.press("ArrowUp")
  // The cursor is not drawn there.
  const caret = () =>
    page.evaluate(() => {
      const node = getSelection()!.anchorNode!
      const element = node instanceof Element ? node : node.parentElement!
      return getComputedStyle(element).caretColor
    })
  await expect.poll(caret).toBe("rgba(0, 0, 0, 0)")
  await page.keyboard.type("Typed.")
  await expect
    .poll(() => storedMarkdown(page, "Files"))
    .toBe(NOTE.replace("![photo](assets/photo.png)\n", "![photo](assets/photo.png)\n\nTyped.\n"))
})

test("a click beside a picture alone on its line places the caret there; a click on it selects it", async ({
  page,
}) => {
  await serveFiles(page, [])
  await seedVault(page, { Files: NOTE })
  await openInLive(page, "Files")
  const editor = liveEditor(page)
  const picture = editor.locator(".amby-image-wrap", { has: page.locator("img") })
  await expect(picture.locator("img")).toHaveJSProperty("naturalWidth", 200)
  await editor.getByText("Intro line.").click()
  const anchorText = () => page.evaluate(() => getSelection()!.anchorNode?.textContent ?? "")
  expect(await anchorText()).toBe("Intro line.")

  // In the middle of the window: at its bottom the floating toolbar covers the room beside it.
  await picture.evaluate((element) => element.scrollIntoView({ block: "center" }))
  const box = (await picture.locator("img").boundingBox())!
  await page.mouse.click(box.x + box.width + 120, box.y + box.height / 2)
  await expect(editor.locator(".amby-image-line--caret-after")).toHaveCount(1)
  expect(await anchorText()).not.toBe("Intro line.")
  await expect(picture).not.toHaveClass(/is-selected/)

  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(picture).toHaveClass(/is-selected/)
  // The selection is seen, the picture shows no text pointer and the room beside it does.
  const style = (property: "cursor") =>
    picture.locator("img").evaluate((img, name) => getComputedStyle(img)[name], property)
  // Selected like selected text: one tinted layer with rounded corners, no outline.
  const tint = await picture.locator(".amby-image-container").evaluate((container) => {
    const layer = getComputedStyle(container, "::after")
    return { color: layer.backgroundColor, radius: layer.borderRadius }
  })
  expect(tint.color).not.toBe("rgba(0, 0, 0, 0)")
  expect(tint.radius).toBe("8px")
  expect(await picture.locator("img").evaluate((img) => getComputedStyle(img).outlineStyle)).toBe(
    "none",
  )
  expect(await style("cursor")).toBe("default")
  expect(await picture.evaluate((wrap) => getComputedStyle(wrap.closest("p")!).cursor)).toBe("text")
  await waitForAutosaveWindow(page)
  expect(await storedMarkdown(page, "Files")).toBe(NOTE)
})
