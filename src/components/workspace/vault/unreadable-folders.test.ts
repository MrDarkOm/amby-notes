import { beforeEach, expect, it } from "vitest"
import { useAppNoticesStore } from "../notices/use-app-notices-store"
import {
  forgetUnreadableFolders,
  reportUnreadableFolders,
  touchesUnreadableFolder,
} from "./unreadable-folders"

const notices = () => useAppNoticesStore.getState().notices

beforeEach(() => {
  forgetUnreadableFolders()
  useAppNoticesStore.setState({ notices: [] })
})

it("names the folders that could not be read and goes away once they can be", () => {
  reportUnreadableFolders(["something else", "closed-folder:Work/Private", "closed-folder:Old"])
  expect(notices()).toMatchObject([
    {
      id: "unreadable-folders",
      level: "warning",
      params: { count: 2, names: "«Work/Private», «Old»" },
    },
  ])
  reportUnreadableFolders([])
  expect(notices()).toEqual([])
})

it("does not bring back a notice the person closed until the folders change", () => {
  reportUnreadableFolders(["closed-folder:Old"])
  useAppNoticesStore.getState().dismiss("unreadable-folders", { byUser: true })
  reportUnreadableFolders(["closed-folder:Old"])
  expect(notices()).toEqual([])
  reportUnreadableFolders(["closed-folder:Old", "closed-folder:New"])
  expect(notices()).toHaveLength(1)
})

it("knows which changes need a full scan", () => {
  reportUnreadableFolders(["closed-folder:Work/Private"])
  expect(touchesUnreadableFolder("/v", ["/v/Work/Private"])).toBe(true)
  expect(touchesUnreadableFolder("/v", ["/v/Work/Private/A.md"])).toBe(true)
  expect(touchesUnreadableFolder("/v", ["/v/Work"])).toBe(true)
  expect(touchesUnreadableFolder("C:\\v", ["C:\\v\\Work\\Private"])).toBe(true)
  expect(touchesUnreadableFolder("/v", ["/v/Work/Private notes.md", "/v/A.md"])).toBe(false)
})
