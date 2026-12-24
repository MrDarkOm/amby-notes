// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import { moduleHost } from "@/lib/modules/host/module-host"
import type { PluginCommand } from "@/lib/modules/host/plugin-commands"
import { useAppNoticesStore } from "@/lib/notices/use-app-notices-store"
import { DEFAULT_SHORTCUTS } from "../keyboard-shortcuts"
import { useSettingsStore } from "../use-settings-store"
import { handlePluginShortcut, resolvePluginShortcuts, runPluginCommand } from "./plugin-commands"

const registry = moduleHost.pluginCommands
const add = (moduleId: string, command: Partial<PluginCommand> = {}) =>
  registry.register({ id: "go", title: "Go", run: vi.fn(), ...command }, moduleId)

afterEach(() => {
  for (const { moduleId } of registry.getAll()) registry.unregisterAllForModule(moduleId)
  document.body.innerHTML = ""
  useAppNoticesStore.setState({ notices: [] })
})

const resolve = (pluginShortcuts: Record<string, string> = {}, shortcuts = DEFAULT_SHORTCUTS) =>
  Object.fromEntries(resolvePluginShortcuts(registry.getAll(), { shortcuts, pluginShortcuts }))

it("gives keys to the app first, then to the person's choice, then to plugin wishes", () => {
  add("b.two", { defaultShortcut: "Mod+Shift+D" })
  add("a.one", { defaultShortcut: "Mod+Shift+D" })
  expect(resolve()).toEqual({ "a.one:go": "Mod+Shift+D" })
  expect(resolve({ "b.two:go": "Mod+Shift+D" })).toEqual({ "b.two:go": "Mod+Shift+D" })
  expect(resolve({ "a.one:go": "" })).toEqual({ "b.two:go": "Mod+Shift+D" })
  expect(resolve({}, { ...DEFAULT_SHORTCUTS, search: "Mod+Shift+D" })).toEqual({})
  expect(resolve({ "a.one:go": "Mod+P" })).toEqual({ "b.two:go": "Mod+Shift+D" })
})

it("runs the command once for its keys, and not over an open dialog", () => {
  const run = vi.fn()
  add("a.one", { defaultShortcut: "F6", run })
  expect(useSettingsStore.getState().prefs.pluginShortcuts).toEqual({})
  const press = (init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", {
      key: "F6",
      code: "F6",
      cancelable: true,
      ...init,
    })
    return { handled: handlePluginShortcut(event), prevented: event.defaultPrevented }
  }
  expect(press()).toEqual({ handled: true, prevented: true })
  expect(press({ repeat: true })).toEqual({ handled: true, prevented: true })
  expect(press({ key: "F7", code: "F7" })).toEqual({ handled: false, prevented: false })
  document.body.innerHTML = '<div role="dialog"></div>'
  expect(press().handled).toBe(false)
  expect(run).toHaveBeenCalledOnce()
})

it("shows a notice without the raw error when a command fails, and skips a disabled one", async () => {
  const disabled = vi.fn()
  add("a.one", { run: () => Promise.reject(new Error("raw text")) })
  add("b.two", { run: disabled, isEnabled: () => false })
  for (const command of registry.getAll()) await runPluginCommand(command)
  expect(disabled).not.toHaveBeenCalled()
  const { notices } = useAppNoticesStore.getState()
  expect(notices).toHaveLength(1)
  expect(notices[0]).toMatchObject({ level: "danger", params: { command: "Go" } })
  expect(JSON.stringify(notices)).not.toContain("raw text")
})
