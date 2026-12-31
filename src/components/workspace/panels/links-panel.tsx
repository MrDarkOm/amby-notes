"use client"

import { isMobileShell } from "@/lib/platform"
import { PanelEmpty } from "./panel-empty"
import * as React from "react"
import { ArrowRight, Link as LinkIcon, List, Link2 } from "lucide-react"
import { useTranslation } from "react-i18next"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { LinkGraphEdge, LinkGraphNode, PanelRenderProps } from "../panel-registry"
import { useLinkGraph } from "../use-link-graph-store"
import { PanelHeader, PanelSearch } from "./panel-header"

const EMPTY_NODES: LinkGraphNode[] = []
const EMPTY_EDGES: LinkGraphEdge[] = []

function filterEdges(
  list: LinkGraphEdge[],
  needle: string,
  nodeById: ReadonlyMap<string, LinkGraphNode>,
): LinkGraphEdge[] {
  if (!needle) return list
  return list.filter((edge) => {
    const from = nodeById.get(edge.source)?.label ?? edge.source
    const to = nodeById.get(edge.target)?.label ?? edge.label
    return `${from} ${to} ${edge.label}`.toLocaleLowerCase().includes(needle)
  })
}

interface LinkRowProps {
  edge: LinkGraphEdge
  direction: "out" | "in" | "all"
  nodeById: ReadonlyMap<string, LinkGraphNode>
  onSelectLink?: (id: string) => void
  onOpenInNewTab?: (id: string) => void
  unresolvedLabel: string
  backlinkLabel: string
  wikiLinkLabel: string
}

const LinkRow = React.memo(function LinkRow({
  edge,
  direction,
  nodeById,
  onSelectLink,
  onOpenInNewTab,
  unresolvedLabel,
  backlinkLabel,
  wikiLinkLabel,
}: LinkRowProps) {
  const source = nodeById.get(edge.source)
  const target = nodeById.get(edge.target)
  const clickableId = direction === "in" ? edge.source : edge.target
  const clickableNode = nodeById.get(clickableId)
  return (
    <button
      disabled={!clickableNode || clickableNode.unresolved}
      onClick={() => clickableNode && !clickableNode.unresolved && onSelectLink?.(clickableNode.id)}
      onMouseDown={(event) => {
        if (event.button === 1 && clickableNode && !clickableNode.unresolved && onOpenInNewTab) {
          event.preventDefault()
        }
      }}
      onAuxClick={(event) => {
        if (event.button !== 1 || !clickableNode || clickableNode.unresolved || !onOpenInNewTab) {
          return
        }
        event.preventDefault()
        event.stopPropagation()
        onOpenInNewTab(clickableNode.id)
      }}
      className={
        /* The link card is the hit area for both the title and context, with middle-click support. */ "flex w-full items-start gap-2 rounded px-2 py-1.5 text-left hover:bg-surface-hover disabled:cursor-default disabled:hover:bg-transparent"
      }
    >
      <LinkIcon
        className={cn(
          "mt-0.5 size-3.5 shrink-0",
          edge.unresolved ? "text-fg-muted" : "text-accent",
        )}
      />
      <div className="min-w-0 flex-1">
        <p
          className={cn(
            "text-xs leading-4 wrap-anywhere",
            edge.unresolved ? "text-fg-muted" : "text-fg",
          )}
        >
          {direction === "all"
            ? `${source?.label ?? edge.source} → ${target?.label ?? edge.label}`
            : (clickableNode?.label ?? edge.label)}
        </p>
        <p className="text-3xs leading-4 text-fg-muted wrap-anywhere">
          {edge.unresolved ? unresolvedLabel : direction === "in" ? backlinkLabel : wikiLinkLabel}
        </p>
      </div>
    </button>
  )
})

interface SectionProps {
  list: LinkGraphEdge[]
  direction: "out" | "in" | "all"
  nodeById: ReadonlyMap<string, LinkGraphNode>
  onSelectLink?: (id: string) => void
  onOpenInNewTab?: (id: string) => void
  emptyLabel: string
  unresolvedLabel: string
  backlinkLabel: string
  wikiLinkLabel: string
}

const Section = React.memo(function Section({
  list,
  direction,
  nodeById,
  onSelectLink,
  onOpenInNewTab,
  emptyLabel,
  unresolvedLabel,
  backlinkLabel,
  wikiLinkLabel,
}: SectionProps) {
  return list.length ? (
    list.map((edge, i) => (
      <LinkRow
        key={`${edge.source}-${edge.target}-${direction}-${i}`}
        edge={edge}
        direction={direction}
        nodeById={nodeById}
        onSelectLink={onSelectLink}
        onOpenInNewTab={onOpenInNewTab}
        unresolvedLabel={unresolvedLabel}
        backlinkLabel={backlinkLabel}
        wikiLinkLabel={wikiLinkLabel}
      />
    ))
  ) : (
    <p className="px-2 py-1 text-2xs text-fg-muted">{emptyLabel}</p>
  )
})

export function LinksPanel({ currentDocId, onSelectLink, onOpenInNewTab }: PanelRenderProps) {
  const linkGraph = useLinkGraph()
  const { t } = useTranslation()
  const [query, setQuery] = React.useState("")
  const [allOpen, setAllOpen] = React.useState(false)
  const [allQuery, setAllQuery] = React.useState("")
  const [activeTab, setActiveTab] = React.useState("outgoing")

  const nodes = linkGraph?.nodes ?? EMPTY_NODES
  const edges = linkGraph?.edges ?? EMPTY_EDGES
  const nodeById = React.useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes])
  const outgoing = React.useMemo(
    () => (currentDocId ? edges.filter((e) => e.source === currentDocId) : EMPTY_EDGES),
    [edges, currentDocId],
  )
  const backlinks = React.useMemo(
    () => (currentDocId ? edges.filter((e) => e.target === currentDocId) : EMPTY_EDGES),
    [edges, currentDocId],
  )

  const q = query.trim().toLocaleLowerCase()
  const visibleOutgoing = React.useMemo(
    () => filterEdges(outgoing, q, nodeById),
    [outgoing, q, nodeById],
  )
  const visibleBacklinks = React.useMemo(
    () => filterEdges(backlinks, q, nodeById),
    [backlinks, q, nodeById],
  )

  const allSearch = allQuery.trim().toLocaleLowerCase()
  const allLinks = React.useMemo(
    () => (allOpen ? filterEdges(edges, allSearch, nodeById) : EMPTY_EDGES),
    [allOpen, edges, allSearch, nodeById],
  )

  const emptyLabel = t("graph.noLinks")
  const unresolvedLabel = t("linksPanel.unresolved")
  const backlinkLabel = t("linksPanel.backlink")
  const wikiLinkLabel = t("linksPanel.wikiLink")

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title={t("panels.links")}
        count={outgoing.length + backlinks.length}
        actions={
          <Button
            variant="ghost"
            size="icon-sm"
            title={t("linksPanel.all")}
            aria-label={t("linksPanel.all")}
            onClick={() => setAllOpen(true)}
          >
            <List className="size-4" />
          </Button>
        }
      />
      {isMobileShell() && outgoing.length + backlinks.length === 0 && (
        <PanelEmpty
          icon={Link2}
          title={t("mobile.empty.linksTitle")}
          hint={t("mobile.empty.linksHint")}
        />
      )}
      <PanelSearch value={query} onChange={setQuery} placeholder={t("linksPanel.search")} />
      <Tabs
        data-empty={outgoing.length + backlinks.length === 0 ? "" : undefined}
        value={activeTab}
        onValueChange={setActiveTab}
        className="min-h-0 flex-1 gap-0"
      >
        <TabsList className="mx-4 mb-3 grid h-8 w-[calc(100%-2rem)] grid-cols-2">
          <TabsTrigger
            value="outgoing"
            title={t("linksPanel.outgoing")}
            aria-label={t("linksPanel.outgoing")}
            className="min-w-0 px-2 text-2xs leading-none"
          >
            <span className="truncate">{t("linksPanel.outgoing")}</span>
          </TabsTrigger>
          <TabsTrigger
            value="incoming"
            title={t("linksPanel.backlinks")}
            aria-label={t("linksPanel.backlinks")}
            className="min-w-0 px-2 text-2xs leading-none"
          >
            <span className="truncate">{t("linksPanel.backlinks")}</span>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="outgoing" className="min-h-0">
          <ScrollArea className="h-full">
            <div className="space-y-1 px-4 pb-4">
              <Section
                list={visibleOutgoing}
                direction="out"
                nodeById={nodeById}
                onSelectLink={onSelectLink}
                onOpenInNewTab={onOpenInNewTab}
                emptyLabel={emptyLabel}
                unresolvedLabel={unresolvedLabel}
                backlinkLabel={backlinkLabel}
                wikiLinkLabel={wikiLinkLabel}
              />
            </div>
          </ScrollArea>
        </TabsContent>
        <TabsContent value="incoming" className="min-h-0">
          <ScrollArea className="h-full">
            <div className="space-y-1 px-4 pb-4">
              <Section
                list={visibleBacklinks}
                direction="in"
                nodeById={nodeById}
                onSelectLink={onSelectLink}
                onOpenInNewTab={onOpenInNewTab}
                emptyLabel={emptyLabel}
                unresolvedLabel={unresolvedLabel}
                backlinkLabel={backlinkLabel}
                wikiLinkLabel={wikiLinkLabel}
              />
            </div>
          </ScrollArea>
        </TabsContent>
      </Tabs>
      <Dialog open={allOpen} onOpenChange={setAllOpen}>
        <DialogContent
          className="flex h-[min(76vh,720px)] min-h-0 flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-4xl"
          aria-describedby={undefined}
        >
          <div className="border-b px-5 pb-4 pt-5 pr-12">
            <DialogTitle className="text-xl tracking-tight">{t("linksPanel.all")}</DialogTitle>
            <Input
              className="mt-4"
              value={allQuery}
              onChange={(event) => setAllQuery(event.target.value)}
              placeholder={t("linksPanel.search")}
              aria-label={t("linksPanel.search")}
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {allLinks.length === 0 ? (
              <p className="py-8 text-center text-sm text-fg-muted">{t("graph.noLinks")}</p>
            ) : (
              <div className="space-y-1">
                {allLinks.map((edge, index) => {
                  const source = nodeById.get(edge.source)
                  const target = nodeById.get(edge.target)
                  const select = (id: string) => {
                    setAllOpen(false)
                    onSelectLink?.(id)
                  }
                  return (
                    <div
                      key={`${edge.source}-${edge.target}-${index}`}
                      className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-2 hover:bg-surface-sunken/50"
                    >
                      <Button
                        variant={null}
                        size={null}
                        className="block min-w-0 flex-1 truncate rounded text-left font-normal hover:text-accent focus-visible:outline-solid focus-visible:outline-1 disabled:pointer-events-auto disabled:opacity-100"
                        disabled={!source || source.unresolved}
                        onClick={() => source && select(source.id)}
                      >
                        {source?.label ?? edge.source}
                      </Button>
                      <ArrowRight className="size-4 shrink-0 text-fg-muted" />
                      <Button
                        variant={null}
                        size={null}
                        className="block min-w-0 flex-1 truncate rounded text-left font-normal hover:text-accent focus-visible:outline-solid focus-visible:outline-1 disabled:pointer-events-auto disabled:opacity-100 disabled:text-fg-muted"
                        disabled={!target || target.unresolved}
                        onClick={() => target && select(target.id)}
                      >
                        {target?.label ?? edge.label}
                      </Button>
                      {edge.unresolved && (
                        <span className="shrink-0 text-xs text-fg-muted">
                          {t("linksPanel.unresolved")}
                        </span>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
