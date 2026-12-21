// @vitest-environment happy-dom
import { Editor, Extension, Mark, Node, type AnyExtension } from "@tiptap/core"
import StarterKit from "@tiptap/starter-kit"
import { Plugin, PluginKey } from "@tiptap/pm/state"
import { describe, expect, it, vi } from "vitest"
import {
  applyRuntimePluginExtensions,
  classifyPluginTiptapExtensions,
  createPluginBoundaryExtensions,
  disposeRuntimePluginExtensions,
  extensionNeedsSchemaRebuild,
} from "./plugin-extensions"

describe("plugin-extensions classification and dynamic reconfiguration", () => {
  it("distinguishes schema/editor-wiring extensions from runtime-only extensions", () => {
    const customNode = Node.create({
      name: "pluginCard",
      group: "block",
      atom: true,
      renderHTML: () => ["div"],
    })
    const customMark = Mark.create({
      name: "pluginBadge",
      renderHTML: () => ["span"],
    })
    const globalAttrExt = Extension.create({
      name: "pluginGlobalAttr",
      addGlobalAttributes() {
        return [{ types: ["paragraph"], attributes: { dataFlag: { default: null } } }]
      },
    })
    const commandExt = Extension.create({
      name: "pluginCmd",
      addCommands() {
        return {}
      },
    })
    const runtimePluginExt = Extension.create({
      name: "pluginRuntime",
      addProseMirrorPlugins() {
        return [new Plugin({ key: new PluginKey("runtime") })]
      },
      addKeyboardShortcuts() {
        return { "Mod-Shift-8": () => true }
      },
    })
    const compositeRuntime = Extension.create({
      name: "compositeRuntime",
      addExtensions() {
        return [
          Extension.create({
            name: "childRuntime",
            addProseMirrorPlugins() {
              return [new Plugin({ key: new PluginKey("childRuntime") })]
            },
          }),
        ]
      },
    })
    const compositeSchema = Extension.create({
      name: "compositeSchema",
      addExtensions() {
        return [
          Node.create({
            name: "childNode",
            group: "block",
            atom: true,
            renderHTML: () => ["div"],
          }),
        ]
      },
    })

    expect(extensionNeedsSchemaRebuild(customNode)).toBe(true)
    expect(extensionNeedsSchemaRebuild(customMark)).toBe(true)
    expect(extensionNeedsSchemaRebuild(globalAttrExt)).toBe(true)
    expect(extensionNeedsSchemaRebuild(commandExt)).toBe(true)
    expect(extensionNeedsSchemaRebuild(runtimePluginExt)).toBe(false)

    const classified = classifyPluginTiptapExtensions([
      customNode,
      customMark,
      globalAttrExt,
      commandExt,
      runtimePluginExt,
      compositeRuntime,
      compositeSchema,
    ])
    expect(classified.schemaExtensions).toEqual([
      customNode,
      customMark,
      globalAttrExt,
      commandExt,
      compositeSchema,
    ])
    expect(classified.runtimeExtensions.map((ext) => ext.name)).toContain("pluginRuntime")
    expect(classified.runtimeExtensions.map((ext) => ext.name)).toContain("childRuntime")
  })

  it("re-initializes a reloaded plugin sharing the same PluginKey while keeping unrelated plugin state and undo history", () => {
    const editor = new Editor({
      extensions: [StarterKit],
      content: "<p>Initial</p>",
    })

    const sharedKey = new PluginKey<string>("reloadedPlugin")
    const stableKey = new PluginKey<{ count: number }>("stablePlugin")
    const onCreateV1 = vi.fn()
    const onDestroyV1 = vi.fn()
    const onCreateV2 = vi.fn()

    const stableExt = Extension.create({
      name: "stableExt",
      addProseMirrorPlugins() {
        return [
          new Plugin({
            key: stableKey,
            state: {
              init: () => ({ count: 0 }),
              apply: (tr, value) => (tr.docChanged ? { count: value.count + 1 } : value),
            },
          }),
        ]
      },
    })

    const makeReloadable = (version: string, onCreate: () => void, onDestroy?: () => void) =>
      Extension.create({
        name: "reloadableExt",
        addStorage() {
          return { version }
        },
        onCreate,
        onDestroy,
        addProseMirrorPlugins() {
          return [
            new Plugin({
              key: sharedKey,
              state: {
                init: () => version,
                apply: (_tr, value) => value,
              },
            }),
          ]
        },
      })

    try {
      const v1 = makeReloadable("v1", onCreateV1, onDestroyV1)
      let applied = applyRuntimePluginExtensions(editor, [], [stableExt, v1])
      expect(onCreateV1).toHaveBeenCalledTimes(1)
      expect(sharedKey.getState(editor.state)).toBe("v1")
      expect(stableKey.getState(editor.state)).toEqual({ count: 0 })

      // Edit the document so both undo history and stableExt's plugin state advance.
      editor.commands.insertContent(" edit1")
      expect(stableKey.getState(editor.state)).toEqual({ count: 1 })
      expect(editor.getText()).toContain("edit1")

      // Reload reloadableExt from v1 -> v2 while keeping stableExt untouched.
      const v2 = makeReloadable("v2", onCreateV2)
      applied = applyRuntimePluginExtensions(editor, applied, [stableExt, v2])

      expect(onDestroyV1).toHaveBeenCalledTimes(1)
      expect(onCreateV2).toHaveBeenCalledTimes(1)
      // Reloaded plugin re-ran state.init() with v2!
      expect(sharedKey.getState(editor.state)).toBe("v2")
      // Unrelated plugin kept its state untouched!
      expect(stableKey.getState(editor.state)).toEqual({ count: 1 })
      // Undo history survived!
      expect(editor.commands.undo()).toBe(true)
      expect(editor.getText()).not.toContain("edit1")

      // Disable reloadableExt completely.
      applied = applyRuntimePluginExtensions(editor, applied, [stableExt])
      expect(sharedKey.getState(editor.state)).toBeUndefined()
      expect(stableKey.getState(editor.state)?.count).toBeGreaterThanOrEqual(1)

      disposeRuntimePluginExtensions(editor, applied)
      expect(stableKey.getState(editor.state)).toBeUndefined()
    } finally {
      editor.destroy()
    }
  })

  it("passes each runtime extension its own storage to onCreate when names collide", () => {
    const editor = new Editor({
      extensions: [StarterKit],
      content: "<p>Initial</p>",
    })
    const seenStorage: string[] = []
    const makeSameName = (label: string) =>
      Extension.create({
        name: "sharedNameExt",
        addStorage() {
          return { label }
        },
        onCreate() {
          seenStorage.push(String((this.storage as { label?: string }).label))
        },
      })
    try {
      const applied = applyRuntimePluginExtensions(
        editor,
        [],
        [makeSameName("first"), makeSameName("second")],
      )
      expect(seenStorage).toEqual(["first", "second"])
      disposeRuntimePluginExtensions(editor, applied)
    } finally {
      editor.destroy()
    }
  })

  describe("ProseMirror plugin precedence", () => {
    /** A shortcut extension that records its name in `calls` and handles the key. */
    const shortcut = (
      name: string,
      key: string,
      calls: string[],
      options: { priority?: number; handled?: boolean } = {},
    ) =>
      Extension.create({
        name,
        priority: options.priority,
        addKeyboardShortcuts() {
          return {
            [key]: () => {
              calls.push(name)
              return options.handled ?? true
            },
          }
        },
      })

    const press = (editor: Editor, key: string) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
      return Boolean(
        editor.view.someProp("handleKeyDown", (handler) => handler(editor.view, event)),
      )
    }

    /** `Mod` is Ctrl or Cmd by platform: the shortcut fires for one of the two. */
    const pressMod = (editor: Editor, key: string) => {
      for (const init of [{ ctrlKey: true }, { metaKey: true }]) {
        const event = new KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
          ...init,
        })
        editor.view.someProp("handleKeyDown", (handler) => handler(editor.view, event))
      }
    }

    const makeEditor = (builtIns: AnyExtension[]) =>
      new Editor({
        extensions: [...builtIns, ...createPluginBoundaryExtensions(builtIns)],
        content: "<p>Text</p>",
      })

    it("lets a runtime Enter shortcut win over the built-in one, enabled after mount", () => {
      const calls: string[] = []
      const editor = makeEditor([StarterKit])
      try {
        const before = editor.getHTML()
        const pluginEnter = shortcut("pluginEnter", "Enter", calls)
        applyRuntimePluginExtensions(editor, [], [pluginEnter])
        expect(press(editor, "Enter")).toBe(true)
        expect(calls).toEqual(["pluginEnter"])
        // The built-in Enter (split block) never ran.
        expect(editor.getHTML()).toBe(before)
      } finally {
        editor.destroy()
      }
    })

    it("keeps a built-in extension with higher priority ahead of a default-priority runtime one", () => {
      const calls: string[] = []
      const builtIn = shortcut("builtInTab", "Tab", calls, { priority: 200 })
      const editor = makeEditor([StarterKit, builtIn])
      try {
        applyRuntimePluginExtensions(editor, [], [shortcut("pluginTab", "Tab", calls)])
        expect(press(editor, "Tab")).toBe(true)
        expect(calls).toEqual(["builtInTab"])
      } finally {
        editor.destroy()
      }
    })

    it("puts a runtime extension ahead of built-ins with the same priority and behind lower-priority runtime ones in Tiptap order", () => {
      const calls: string[] = []
      const builtIn = shortcut("builtIn", "Mod-k", calls, { handled: false })
      const editor = makeEditor([StarterKit, builtIn])
      try {
        const first = shortcut("first", "Mod-k", calls, { handled: false })
        const second = shortcut("second", "Mod-k", calls, { handled: false })
        const high = shortcut("high", "Mod-k", calls, { handled: false, priority: 150 })
        const low = shortcut("low", "Mod-k", calls, { handled: false, priority: 50 })
        applyRuntimePluginExtensions(editor, [], [first, low, second, high])
        pressMod(editor, "k")
        // Tiptap order: priority first, then the later registration first.
        const seen = [...new Set(calls)]
        expect(seen).toEqual(["high", "second", "first", "builtIn", "low"])
      } finally {
        editor.destroy()
      }
    })

    it("keeps the order after a reload and after a runtime extension is removed", () => {
      const calls: string[] = []
      const editor = makeEditor([StarterKit])
      try {
        const a = shortcut("a", "Enter", calls)
        const b = shortcut("b", "Enter", calls)
        let applied = applyRuntimePluginExtensions(editor, [], [a, b])
        expect(press(editor, "Enter")).toBe(true)
        expect(calls.splice(0)).toEqual(["b"])

        // Developer reload of `a`: it is registered again after `b`.
        const a2 = shortcut("a2", "Enter", calls)
        applied = applyRuntimePluginExtensions(editor, applied, [b, a2])
        expect(press(editor, "Enter")).toBe(true)
        expect(calls.splice(0)).toEqual(["a2"])

        applied = applyRuntimePluginExtensions(editor, applied, [b])
        expect(press(editor, "Enter")).toBe(true)
        expect(calls.splice(0)).toEqual(["b"])

        applyRuntimePluginExtensions(editor, applied, [])
        const before = editor.getHTML()
        expect(press(editor, "Enter")).toBe(true) // the built-in split block again
        expect(calls).toEqual([])
        expect(editor.getHTML()).not.toBe(before)
      } finally {
        editor.destroy()
      }
    })

    it("appends only runtime extensions below the default priority when the editor has no boundary markers", () => {
      const calls: string[] = []
      const editor = new Editor({ extensions: [StarterKit], content: "<p>Text</p>" })
      try {
        const normal = shortcut("normal", "Mod-j", calls, { handled: false })
        const low = shortcut("low", "Mod-j", calls, { handled: false, priority: 10 })
        applyRuntimePluginExtensions(editor, [], [low, normal])
        const plugins = editor.state.plugins
        expect(plugins.length).toBeGreaterThan(2)
        pressMod(editor, "j")
        expect([...new Set(calls)]).toEqual(["normal", "low"])
      } finally {
        editor.destroy()
      }
    })
  })
})
