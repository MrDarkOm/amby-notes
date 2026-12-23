// @vitest-environment happy-dom
import { Node } from "@tiptap/core"
import StarterKit from "@tiptap/starter-kit"
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor } from "@tiptap/react"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it } from "vitest"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { ModuleHost } from "./module-host"
import { applyPluginThemeOverrides } from "@/components/workspace/theme-application"
import { usePluginPortalContainer } from "./plugin-portals"
import { PluginRoot } from "./plugin-root"
import { createPortal } from "react-dom"

it("scopes registered plugin output and portals and removes tokens and overrides with the plugin", async () => {
  const id = "test.presentation"
  const token = "--color-plugin-test-presentation-card"
  const mount = document.body.appendChild(document.createElement("div"))
  const root = createRoot(mount)
  const host = new ModuleHost()
  const palette = {
    plugins: { [id]: { [token]: "#123", "--color-plugin-test-presentation-unknown": "#456" } },
  }
  const unsubscribe = host.subscribePluginTokens(() => {
    applyPluginThemeOverrides(document.documentElement.style, palette, host.getActivePluginTokens())
  })
  function Panel() {
    const portal = usePluginPortalContainer()
    return (
      <>
        <div id="plugin-panel" />
        {portal && createPortal(<div id="plugin-dialog" />, portal)}
      </>
    )
  }
  const definition = {
    manifest: {
      formatVersion: 1,
      id,
      name: "Presentation",
      version: "1.0.0",
      publisher: "Test",
      kind: "community" as const,
      minAppVersion: "0.1.5",
      permissions: [],
      tokens: {
        card: { kind: "color" as const, light: "var(--color-surface-raised)", dark: "#234" },
      },
    },
    activate(api: Parameters<Parameters<ModuleHost["registerModule"]>[0]["activate"]>[0]) {
      api.panels.register({
        id: "tags",
        kind: "view",
        labelKey: "test",
        icon: () => null,
        render: () => <Panel />,
      })
    },
  }
  const style = () => document.querySelector(`style[data-amby-module-tokens="${id}"]`)
  const portal = () => document.querySelector(`[data-amby-plugin="${id}"][data-amby-plugin-portal]`)
  try {
    host.setThirdPartyPluginsEnabled(true)
    host.registerModule(definition)
    expect(await host.activateModule(id, "/vault")).toBe(true)
    expect(style()?.textContent).toContain("@layer theme")
    expect(style()?.textContent).toContain(`${token}:var(--color-surface-raised)`)
    expect(style()?.textContent).toContain(`.dark{${token}:#234`)
    expect(document.documentElement.style.getPropertyValue(token)).toBe("#123")
    expect(
      document.documentElement.style.getPropertyValue("--color-plugin-test-presentation-unknown"),
    ).toBe("")
    expect(portal()).toBeNull()
    await act(async () => root.render(host.panels.getPanel("tags")?.render({} as never)))
    expect(mount.querySelector("#plugin-panel")?.closest(`[data-amby-plugin="${id}"]`)).toBeTruthy()
    expect(portal()?.querySelector("#plugin-dialog")).toBeTruthy()
    await host.deactivateModule(id)
    expect(style()).toBeNull()
    expect(portal()).toBeNull()
    expect(document.documentElement.style.getPropertyValue(token)).toBe("")
    expect(await host.activateModule(id, "/vault")).toBe(true)
    await host.disposeInstalledModule(id)
    expect(style()).toBeNull()
    host.registerModule(definition)
    await host.activateModule(id, "/vault")
    host.setThirdPartyPluginsEnabled(false)
    await host.syncWithWorkspace([id], "/vault")
    expect(style()).toBeNull()
    expect(document.documentElement.style.getPropertyValue(token)).toBe("")
    expect(palette.plugins[id][token]).toBe("#123")
  } finally {
    await act(async () => root.unmount())
    await host.disposeAll()
    unsubscribe()
    mount.remove()
  }
})

it("routes a shared Radix dialog to the plugin portal and keeps host dialogs on body", async () => {
  const mount = document.body.appendChild(document.createElement("div"))
  const root = createRoot(mount)
  function TestDialog() {
    return (
      <Dialog defaultOpen modal={false}>
        <DialogContent>
          <DialogTitle>Portal target</DialogTitle>
          <DialogDescription>Dialog with shared primitives</DialogDescription>
        </DialogContent>
      </Dialog>
    )
  }
  try {
    await act(async () =>
      root.render(
        <PluginRoot pluginId="test.dialog">
          <TestDialog />
        </PluginRoot>,
      ),
    )
    const portal = document.querySelector(
      '[data-amby-plugin="test.dialog"][data-amby-plugin-portal]',
    )
    expect(portal?.querySelector('[role="dialog"]')).toBeTruthy()
    await act(async () => root.render(<TestDialog />))
    expect(portal?.isConnected).toBe(false)
    expect(document.querySelector('[role="dialog"]')?.closest("[data-amby-plugin]")).toBeNull()
  } finally {
    await act(async () => root.unmount())
    mount.remove()
  }
})

it("scopes Tiptap React node views and gives them the plugin portal context", async () => {
  const id = "test.nodes"
  const host = new ModuleHost()
  const mount = document.body.appendChild(document.createElement("div"))
  const root = createRoot(mount)
  const card = Node.create({
    name: "testCard",
    group: "block",
    atom: true,
    renderHTML: () => ["div"],
    addNodeView: () =>
      ReactNodeViewRenderer(() => {
        const portal = usePluginPortalContainer()
        return (
          <NodeViewWrapper>
            <span data-testid="node-body" />
            {portal && createPortal(<span data-testid="node-portal" />, portal)}
          </NodeViewWrapper>
        )
      }),
  })

  host.registerModule({
    manifest: {
      formatVersion: 1,
      id,
      name: "Node Views",
      version: "1.0.0",
      publisher: "Test",
      kind: "official",
      minAppVersion: "0.1.5",
      permissions: [],
    },
    activate(api) {
      api.editorExtensions.register({ id: "cards", tiptapExtensions: [card] })
    },
  })
  function TestEditor() {
    const editor = useEditor({
      extensions: [StarterKit, ...host.editorExtensions.getTiptapExtensions()],
      content: { type: "doc", content: [{ type: "testCard" }] },
    })
    return <EditorContent editor={editor} />
  }
  try {
    expect(await host.activateModule(id, null)).toBe(true)
    await act(async () => root.render(<TestEditor />))
    expect(
      mount.querySelector('[data-testid="node-body"]')?.closest(`[data-amby-plugin="${id}"]`),
    ).toBeTruthy()
    expect(
      document
        .querySelector('[data-testid="node-portal"]')
        ?.closest(`[data-amby-plugin="${id}"][data-amby-plugin-portal]`),
    ).toBeTruthy()
  } finally {
    await act(async () => root.unmount())
    await host.disposeAll()
    mount.remove()
  }
})
