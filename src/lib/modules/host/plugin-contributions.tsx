import { getExtensionField, type AnyExtension, type Node, type NodeConfig } from "@tiptap/core"
import type { ReactRenderer } from "@tiptap/react"
import { createElement, type ComponentType, type ReactNode } from "react"
import { PluginRoot, PluginScopeProvider } from "./plugin-root"
import type { EditorExtensionContribution, TabKindContribution } from "./sdk"

export function scopePluginRender<Args extends unknown[]>(
  pluginId: string,
  render: (...args: Args) => ReactNode,
): (...args: Args) => ReactNode {
  function Content({ args }: { args: Args }) {
    return render(...args)
  }
  return (...args) => (
    <PluginRoot pluginId={pluginId}>
      <Content args={args} />
    </PluginRoot>
  )
}

export function scopePluginComponent<Props extends object>(
  pluginId: string,
  Component: ComponentType<Props>,
): ComponentType<Props> {
  return (props) => (
    <PluginRoot pluginId={pluginId}>
      <Component {...props} />
    </PluginRoot>
  )
}

export function scopePluginTab(
  pluginId: string,
  contribution: TabKindContribution,
): TabKindContribution {
  return {
    ...contribution,
    render: scopePluginRender(pluginId, contribution.render.bind(contribution)),
  }
}

function scopeTiptapExtension(pluginId: string, extension: AnyExtension): AnyExtension {
  let scoped = extension
  if (getExtensionField(extension, "addExtensions")) {
    scoped = scoped.extend({
      addExtensions() {
        return (this.parent?.() ?? []).map((child) => scopeTiptapExtension(pluginId, child))
      },
    })
  }
  if (scoped.type !== "node" || !getExtensionField(scoped, "addNodeView")) return scoped
  return (scoped as Node).extend({
    addNodeView(): ReturnType<NonNullable<NodeConfig["addNodeView"]>> {
      const render = this.parent?.()
      if (!render) return null
      return (props) => {
        const nodeView = render(props)
        const dom = nodeView.dom
        if (dom.nodeType === 1) (dom as Element).setAttribute("data-amby-plugin", pluginId)

        // A plugin can bundle its own Tiptap React runtime.
        const { renderer } = nodeView as typeof nodeView & { renderer?: ReactRenderer }
        if (
          renderer?.element === dom &&
          renderer.component &&
          typeof renderer.render === "function"
        ) {
          // Keep the node view's first DOM child as Tiptap's NodeViewWrapper.
          // Its existing renderer element carries the DOM scope.
          const Component = renderer.component
          renderer.component = (componentProps: object) => (
            <PluginScopeProvider pluginId={pluginId}>
              {createElement(Component, componentProps)}
            </PluginScopeProvider>
          )
          renderer.render()
        }
        return nodeView
      }
    },
  })
}

export function scopePluginEditor(
  pluginId: string,
  contribution: EditorExtensionContribution,
): EditorExtensionContribution {
  const { TiptapPluginBridge, NoteProvider, EditorFrame, NoteTrail } = contribution
  return {
    ...contribution,
    tiptapExtensions: contribution.tiptapExtensions?.map((extension) =>
      scopeTiptapExtension(pluginId, extension),
    ),
    TiptapPluginBridge: TiptapPluginBridge && scopePluginComponent(pluginId, TiptapPluginBridge),
    NoteProvider: NoteProvider && scopePluginComponent(pluginId, NoteProvider),
    EditorFrame: EditorFrame && scopePluginComponent(pluginId, EditorFrame),
    NoteTrail: NoteTrail && scopePluginComponent(pluginId, NoteTrail),
  }
}
