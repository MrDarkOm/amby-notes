import * as React from "react"
import { BarChart3 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import {
  aggregateDatabase,
  type DatabaseAggregateResult,
  type DatabaseFieldRef,
  type DatabaseFilterNode,
} from "@/lib/storage"
import { useDatabaseStore } from "./database-store"
import { EMPTY_BOARD_LANE } from "./layouts/board-model"
import { reportOperationError } from "@/lib/operation-errors"

/** The most groups the backend returns in one aggregate. */
const MAX_CHART_GROUPS = 256

interface ChartViewProps {
  databaseId: string
  expectedGeneration: number | null
  enabled: boolean
  category?: DatabaseFieldRef
  /** The view's filter and the toolbar search: the chart counts what the table shows. */
  filter?: DatabaseFilterNode
  search?: string
}

export function ChartView({
  databaseId,
  expectedGeneration,
  enabled,
  category,
  filter,
  search = "",
}: ChartViewProps) {
  const invalidationSeq = useDatabaseStore((state) => state.invalidationSeq)
  const requestToken = React.useRef(0)
  const { t } = useTranslation()
  const [result, setResult] = React.useState<DatabaseAggregateResult | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(false)

  const load = React.useCallback(async () => {
    if (!enabled || expectedGeneration === null) return
    const mine = ++requestToken.current
    setLoading(true)
    setError(null)
    try {
      const next = await aggregateDatabase({
        expectedGeneration,
        databaseId,
        source: { kind: "inline", spec: { filter, sorts: [] } },
        category,
        aggregation: "count",
        search: search.trim() || undefined,
        limit: MAX_CHART_GROUPS,
      })
      // An older answer must not replace the result for the current filter.
      if (mine === requestToken.current) setResult(next)
    } catch (reason) {
      if (mine === requestToken.current) {
        setError(reportOperationError(reason))
      }
    } finally {
      if (mine === requestToken.current) setLoading(false)
    }
    // `invalidationSeq` reloads the chart whenever the projection changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, databaseId, enabled, expectedGeneration, filter, search, invalidationSeq])

  React.useEffect(() => {
    void load()
  }, [load])

  const maxCount = Math.max(...(result?.groups.map((group) => group.count) ?? [0]), 1)
  // A chart groups by Select or Status only, so a row is in one group and the rest is exact.
  const hiddenCount = result
    ? result.totalCount - result.groups.reduce((sum, group) => sum + group.count, 0)
    : 0

  // The key says what a group is: an option's name may look empty, and a removed one has none.
  function groupLabel(key: string, label: string) {
    if (key === EMPTY_BOARD_LANE) {
      return t(category ? "databaseBoard.empty" : "databaseBoard.noGroup")
    }
    return label || t("databaseValue.unknownOption")
  }

  return (
    <div
      className="min-h-0 min-w-0 flex-1 overflow-auto p-3 sm:p-6"
      style={{ paddingBottom: "calc(var(--amby-db-bottom, 0px) + 1.25rem)" }}
    >
      <div className="mx-auto max-w-4xl rounded-xl border border-line/70 bg-surface-raised/40 p-3 sm:p-5">
        <div className="mb-5 flex items-center gap-2">
          <BarChart3 className="size-5 text-accent" />
          <div>
            <h2 className="text-sm font-medium">{t("databaseChart.title")}</h2>
            <p className="text-xs text-fg-muted">{t("databaseChart.description")}</p>
          </div>
        </div>
        {loading && (
          <p className="py-10 text-center text-xs text-fg-muted">{t("databaseChart.loading")}</p>
        )}
        {!loading && error && (
          <div
            className="flex items-center justify-center gap-2 py-10 text-xs text-danger"
            role="alert"
          >
            <span>{error}</span>
            <Button variant="ghost" size="sm" onClick={() => void load()}>
              {t("databaseTable.retry")}
            </Button>
          </div>
        )}
        {!loading && !error && result && result.groups.length === 0 && (
          <p className="py-10 text-center text-xs text-fg-muted">{t("databaseChart.empty")}</p>
        )}
        {!loading && !error && result && result.groups.length > 0 && (
          <div className="space-y-3">
            {result.groups.map((group) => {
              const label = groupLabel(group.key, group.label)
              return (
                <div
                  key={group.key}
                  className="grid grid-cols-[minmax(4.5rem,10rem)_minmax(3rem,1fr)_auto] items-center gap-3 text-xs"
                >
                  <span className="truncate" title={label}>
                    {label}
                  </span>
                  <div className="h-6 overflow-hidden rounded bg-surface-sunken">
                    <div
                      className="h-full rounded bg-accent"
                      style={{ width: `${Math.max((group.count / maxCount) * 100, 2)}%` }}
                    />
                  </div>
                  <span className="w-10 text-right font-mono text-fg-muted">{group.count}</span>
                </div>
              )
            })}
            {hiddenCount > 0 && (
              <p className="pt-2 text-right text-xs text-fg-muted">
                {t("databaseChart.hiddenRows", { count: hiddenCount })}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
