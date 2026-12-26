import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { liveEditor, openInLive, openNote, storedMarkdown, seedVault, test } from "./support"

// The published bundle keeps the plugin host to itself; the dev server lets a test reach it.
test.skip(process.env.AMBY_E2E_DEV !== "1", "needs AMBY_E2E_DEV=1")

/** Adds a line to a note through the API plugins get. */
const addLine = (page: Page, title: string, line: string) =>
  page.evaluate(
    async ([title, line]) => {
      const load = (path: string) => import(/* @vite-ignore */ path)
      const { moduleHost } = await load("/src/lib/modules/host/module-host.ts")
      const id = "test.notes"
      const api = moduleHost.createExtensionApi(
        { manifest: { id }, activate: () => {} },
        { moduleId: id, vault: "/vault", isSafeMode: false },
      )
      const note = (await api.notes.list()).find((note: { title: string }) => note.title === title)
      const result = await api.notes.edit(
        note.id,
        (text: string) => `${text.trimEnd()}\n\n${line}\n`,
      )
      return { result, text: await api.notes.read(note.id) }
    },
    [title, line],
  )

test("a plugin edits the open note after the text just typed, and a closed one", async ({
  page,
}) => {
  await seedVault(page, { Draft: "First\n", Other: "Second\n" })
  await openInLive(page, "Draft")
  await liveEditor(page).getByText("First", { exact: true }).click()
  await page.keyboard.press("End")
  await page.keyboard.type(" typed")

  const open = await addLine(page, "Draft", "From the plugin")
  expect(open.result).toBe("saved")
  expect(open.text).toBe("First typed\n\nFrom the plugin\n")
  await expect(liveEditor(page)).toContainText("First typed")
  await expect(liveEditor(page)).toContainText("From the plugin")

  // The editor goes on from the new text: the next words do not end in a conflict.
  await liveEditor(page).getByText("From the plugin", { exact: true }).click()
  await page.keyboard.press("End")
  await page.keyboard.type(" and me")
  const again = await addLine(page, "Draft", "Again")
  expect(again).toEqual({
    result: "saved",
    text: "First typed\n\nFrom the plugin and me\n\nAgain\n",
  })

  expect((await addLine(page, "Other", "Closed")).text).toBe("Second\n\nClosed\n")
  await page.locator(".amby-tree-row", { hasText: "Other" }).first().click()
  await expect(liveEditor(page)).toContainText("Closed")
})

for (const restore of [true, false]) {
  test(`plugin waits for draft ${restore ? "restore" : "discard"} and edits the chosen text`, async ({
    page,
  }) => {
    await seedVault(page, { Draft: "Disk\n" })
    await expect(page.getByRole("tree")).toBeVisible()
    const id = "web-vault/Draft.md"
    const key = "amby:recovery-draft:" + encodeURIComponent(["web-vault", "0", id].join("\u0000"))
    const record = JSON.stringify({
      content: "Recovered",
      savedAt: Date.now(),
      id,
      documentKind: "markdown",
      pathHint: id,
    })
    await page.evaluate(({ key, record }) => localStorage.setItem(key, record), { key, record })
    await page.reload()
    await openNote(page, "Draft")
    const offer = page.getByTestId("note-notice-draft")
    await expect(offer).toBeVisible()
    expect(await addLine(page, "Draft", "Blocked")).toEqual({ result: "conflict", text: "Disk\n" })
    expect(await storedMarkdown(page, "Draft")).toBe("Disk\n")
    expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBe(record)
    const messages = localeResources.ru.translation.noteNotices
    await offer
      .getByRole("button", {
        name: restore ? messages.draftRestore : messages.draftDiscard,
        exact: true,
      })
      .click()
    await expect(offer).toBeHidden()
    const expected = (restore ? "Recovered" : "Disk") + "\n\nPlugin\n"
    expect(await addLine(page, "Draft", "Plugin")).toEqual({ result: "saved", text: expected })
    expect(await storedMarkdown(page, "Draft")).toBe(expected)
  })
}
