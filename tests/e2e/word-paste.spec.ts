import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import {
  PNG_URL,
  wordPicture,
  wordText,
} from "../../src/components/workspace/tiptap/fixtures/word-pictures"
import { WORD_STRUCTURE } from "../../src/components/workspace/tiptap/fixtures/word-structure"
import {
  liveEditor,
  openInLive,
  seedVault,
  storedMarkdown,
  test,
  waitForAutosaveWindow,
} from "./support"

const ru = localeResources.ru.translation

async function pasteHtml(page: Page, html: string) {
  await liveEditor(page).getByText("Intro line.").click()
  await page.keyboard.press("End")
  await liveEditor(page).evaluate((element, markup) => {
    const data = new DataTransfer()
    data.setData("text/html", markup)
    data.setData("text/plain", "pasted")
    element.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    )
  }, html)
}

// The browser build has nowhere to put a file, which is the path where the person is told.
// The stored path is covered by pasted-pictures.test.ts.
test("a picture that cannot be stored is said, and the text around it is pasted", async ({
  page,
}) => {
  await seedVault(page, { Paste: "Intro line.\n" })
  await openInLive(page, "Paste")
  await pasteHtml(page, wordText("Before") + wordPicture(PNG_URL) + wordText("After"))

  await expect(liveEditor(page)).toContainText("Before")
  await expect(liveEditor(page)).toContainText("After")
  await expect(liveEditor(page).locator("img[src^='data:']")).toHaveCount(0)
  // Said in the note itself; the person does not have to open the notification centre.
  const strip = page.getByTestId("note-notices-strip")
  await expect(strip).toContainText(ru.editorToolbar.pastedPicturesFailed)
  await expect(strip.getByText(ru.editorToolbar.pastedPicturesFailed)).toBeVisible()
  await strip.click()
  await expect(page.getByTestId("note-notice-media-refused")).toContainText(
    ru.notices.app.pastedPicturesLine,
  )
  await waitForAutosaveWindow(page)
  const markdown = await storedMarkdown(page, "Paste")
  expect(markdown).toContain("Before")
  expect(markdown).toContain("After")
  expect(markdown).not.toContain("data:")
})

test("headings and nested lists keep their structure", async ({ page }) => {
  await seedVault(page, { Paste: "Intro line.\n" })
  await openInLive(page, "Paste")
  await pasteHtml(page, WORD_STRUCTURE)

  await expect(liveEditor(page).locator("h2")).toHaveText("Part")
  await expect(liveEditor(page).locator("ul ul li")).toHaveText("inner")
  await waitForAutosaveWindow(page)
  const markdown = await storedMarkdown(page, "Paste")
  expect(markdown).toMatch(/^- two *\n {2}- inner *\n- three/mu)
})
