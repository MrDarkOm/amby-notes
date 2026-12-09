"use client"

import * as React from "react"
import { useTranslation } from "react-i18next"
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react"

import { attachmentKind } from "./attachment-kind"
import { EmbeddedAttachment } from "./attachment-view"
import { markdownToSafeReadonlyHtml, type SafeReadonlyHtml } from "./markdown"
import { getTransclusionFetcher } from "./transclusion-context"

type LoadState = "idle" | "loading" | "done" | "error"

/**
 * Renders an Obsidian-compatible transclusion as a read-only preview. `![[file.mp3]]`
 * embeds a file, not a note: it is played (or shown as a card) and no note is looked up.
 */
export function TransclusionView(props: NodeViewProps) {
  const target = props.node.attrs.target as string
  const kind = attachmentKind(target)
  if (!kind) return <TransclusionNote {...props} />
  return (
    <NodeViewWrapper
      as="div"
      data-type="transclusion"
      data-target={target}
      contentEditable={false}
      className="my-2 select-none"
    >
      <EmbeddedAttachment kind={kind} editor={props.editor ?? null} target={target} />
    </NodeViewWrapper>
  )
}

function TransclusionNote({ node, editor }: NodeViewProps) {
  const { t } = useTranslation()
  const target = node.attrs.target as string
  const [html, setHtml] = React.useState<SafeReadonlyHtml | null>(null)
  const [state, setState] = React.useState<LoadState>("idle")

  React.useEffect(() => {
    if (!target) return
    const fetch = getTransclusionFetcher(editor)
    if (!fetch) {
      setState("error")
      return
    }
    setState("loading")
    setHtml(null)
    let cancelled = false
    fetch(target)
      .then((content) => {
        if (cancelled) return
        if (content === null) {
          setState("error")
        } else {
          setHtml(markdownToSafeReadonlyHtml(content))
          setState("done")
        }
      })
      .catch(() => {
        if (!cancelled) setState("error")
      })
    return () => {
      cancelled = true
    }
  }, [editor, target])

  return (
    <NodeViewWrapper
      as="div"
      data-type="transclusion"
      data-target={target}
      contentEditable={false}
      className="transclusion-embed my-2 overflow-hidden rounded border border-line bg-surface-raised/40 select-none"
    >
      <div className="flex items-center gap-1.5 border-b border-line px-3 py-1.5 text-[11px] text-fg-muted">
        <svg viewBox="0 0 16 16" fill="none" className="size-3 shrink-0" aria-hidden>
          <rect
            x="1"
            y="3"
            width="10"
            height="10"
            rx="1.5"
            stroke="currentColor"
            strokeWidth="1.2"
          />
          <rect
            x="5"
            y="1"
            width="10"
            height="10"
            rx="1.5"
            stroke="currentColor"
            strokeWidth="1.2"
            fill="none"
          />
        </svg>
        <span className="truncate font-medium">{target}</span>
      </div>

      <div className="px-3 py-2 text-[13px] leading-relaxed text-fg">
        {state === "idle" || state === "loading" ? (
          <span className="italic text-fg-muted">{t("dbBlock.loading")}</span>
        ) : state === "error" ? (
          <span className="italic text-fg-muted">
            {t("transclusion.notFound")}{" "}
            <code className="rounded bg-surface-sunken px-1 py-0.5 text-[11px]">{target}</code>
          </span>
        ) : (
          <div
            className="prose prose-sm dark:prose-invert max-w-none pointer-events-none
              [&_h1]:text-base [&_h1]:font-semibold [&_h1]:mt-0 [&_h1]:mb-1
              [&_h2]:text-sm  [&_h2]:font-semibold [&_h2]:mt-2 [&_h2]:mb-1
              [&_h3]:text-sm  [&_h3]:font-medium  [&_h3]:mt-1 [&_h3]:mb-0.5
              [&_p]:my-1 [&_ul]:my-1 [&_ol]:my-1
              [&_blockquote]:border-l-2 [&_blockquote]:border-surface-sunken [&_blockquote]:pl-2 [&_blockquote]:my-1
              [&_pre]:bg-surface-sunken [&_pre]:rounded [&_pre]:p-1 [&_pre]:my-1 [&_pre]:text-[11px] [&_pre]:overflow-auto"
            // `html` is branded by markdownToSafeReadonlyHtml, whose renderer
            // disables raw HTML and escapes it as inert text.
            dangerouslySetInnerHTML={{ __html: html! }}
          />
        )}
      </div>
    </NodeViewWrapper>
  )
}
