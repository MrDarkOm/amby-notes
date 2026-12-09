"use client"

import { RenameHint } from "../notices/rename-hint"
import { AmbySelect } from "@/components/ui/amby-select"
import { RollupWizard } from "./rollup-wizard"
import { isDraftComplete, type RollupDraft } from "./rollup-model"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { DatabaseSummary } from "@/lib/storage"
import { isEnterKey } from "@/lib/keyboard"

const PROPERTY_TYPE_IDS = [
  "text",
  "number",
  "checkbox",
  "date",
  "url",
  "select",
  "multiSelect",
  "status",
  "formula",
  "relation",
  "rollup",
]

export interface DatabaseViewDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: "create" | "edit" | "rename"
  viewName: string
  onViewNameChange: (name: string) => void
  viewLayout: "table" | "board" | "list" | "gallery" | "chart"
  onViewLayoutChange: (layout: "table" | "board" | "list" | "gallery" | "chart") => void
  mutationBusy: boolean
  mutationError: string | null
  onSave: () => void
}

export function DatabaseViewDialog({
  open,
  onOpenChange,
  mode,
  viewName,
  onViewNameChange,
  viewLayout,
  onViewLayoutChange,
  mutationBusy,
  mutationError,
  onSave,
}: DatabaseViewDialogProps) {
  const { t } = useTranslation()

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {mode === "create"
              ? t("databaseWorkspace.viewCreate")
              : mode === "edit"
                ? t("databaseWorkspace.editView")
                : t("databaseWorkspace.renameView")}
          </DialogTitle>
          <DialogDescription>{t("databaseWorkspace.views")}</DialogDescription>
        </DialogHeader>
        <Input
          autoFocus
          value={viewName}
          placeholder={t("databaseWorkspace.viewNamePlaceholder")}
          aria-label={t("databaseWorkspace.viewName")}
          onChange={(event) => onViewNameChange(event.target.value)}
          onKeyDown={(event) => {
            if (isEnterKey(event)) void onSave()
          }}
        />
        {(mode === "create" || mode === "edit") && (
          <div className="space-y-1 text-xs text-fg-muted">
            <span>{t("databaseWorkspace.viewLayout")}</span>
            <AmbySelect
              value={viewLayout}
              aria-label={t("databaseWorkspace.viewLayout")}
              options={(["table", "board", "list", "gallery", "chart"] as const).map((layout) => ({
                value: layout,
                label: t(`databaseLayouts.${layout}`),
              }))}
              onValueChange={(layout) =>
                onViewLayoutChange(layout as "table" | "board" | "list" | "gallery" | "chart")
              }
            />
          </div>
        )}
        {mutationError && <RenameHint text={mutationError} />}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">{t("common.cancel")}</Button>
          </DialogClose>
          <Button disabled={!viewName.trim() || mutationBusy} onClick={() => void onSave()}>
            {mode === "create" ? t("common.create") : t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export interface DatabaseRowDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  rowTitle: string
  onRowTitleChange: (title: string) => void
  mutationBusy: boolean
  mutationError: string | null
  onCreate: () => void
}

export function DatabaseRowDialog({
  open,
  onOpenChange,
  rowTitle,
  onRowTitleChange,
  mutationBusy,
  mutationError,
  onCreate,
}: DatabaseRowDialogProps) {
  const { t } = useTranslation()

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("databaseWorkspace.newPage")}</DialogTitle>
          <DialogDescription>{t("databaseWorkspace.newPageDescription")}</DialogDescription>
        </DialogHeader>
        <Input
          autoFocus
          value={rowTitle}
          placeholder={t("databaseWorkspace.pageTitle")}
          aria-label={t("databaseWorkspace.pageTitle")}
          onChange={(event) => onRowTitleChange(event.target.value)}
          onKeyDown={(event) => {
            if (isEnterKey(event)) void onCreate()
          }}
        />
        {mutationError && <RenameHint text={mutationError} />}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">{t("common.cancel")}</Button>
          </DialogClose>
          <Button disabled={!rowTitle.trim() || mutationBusy} onClick={() => void onCreate()}>
            {t("common.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export interface DatabasePropertyDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  propertyName: string
  onPropertyNameChange: (name: string) => void
  propertyType: string
  onPropertyTypeChange: (type: string) => void
  formulaExpression: string
  onFormulaExpressionChange: (expression: string) => void
  relationTargetDatabaseId: string
  onRelationTargetDatabaseIdChange: (id: string) => void
  relationMaxItems: number | null
  onRelationMaxItemsChange: (maxItems: number | null) => void
  relationSelfDual: boolean
  onRelationSelfDualChange: (dual: boolean) => void
  relationTwoWay: boolean
  onRelationTwoWayChange: (twoWay: boolean) => void
  relationInversePropertyName: string
  onRelationInversePropertyNameChange: (name: string) => void
  currentDatabaseId: string
  currentDatabaseTitle: string
  databases: DatabaseSummary[]
  rollupDraft: RollupDraft
  onRollupDraftChange: (draft: RollupDraft) => void
  mutationBusy: boolean
  mutationError: string | null
  onCreate: () => void
}

export function DatabasePropertyDialog({
  open,
  onOpenChange,
  propertyName,
  onPropertyNameChange,
  propertyType,
  onPropertyTypeChange,
  formulaExpression,
  onFormulaExpressionChange,
  relationTargetDatabaseId,
  onRelationTargetDatabaseIdChange,
  relationMaxItems,
  onRelationMaxItemsChange,
  relationSelfDual,
  onRelationSelfDualChange,
  relationTwoWay,
  onRelationTwoWayChange,
  relationInversePropertyName,
  onRelationInversePropertyNameChange,
  currentDatabaseId,
  currentDatabaseTitle,
  databases,
  rollupDraft,
  onRollupDraftChange,
  mutationBusy,
  mutationError,
  onCreate,
}: DatabasePropertyDialogProps) {
  const { t } = useTranslation()

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("databaseWorkspace.addProperty")}</DialogTitle>
          <DialogDescription>{t("databaseWorkspace.addPropertyDescription")}</DialogDescription>
        </DialogHeader>
        <Input
          autoFocus
          value={propertyName}
          placeholder={t("databaseWorkspace.propertyName")}
          aria-label={t("databaseWorkspace.propertyName")}
          onChange={(event) => onPropertyNameChange(event.target.value)}
        />
        <label className="space-y-1 text-xs text-fg-muted">
          <span>{t("databaseWorkspace.propertyType")}</span>
          <AmbySelect
            value={propertyType}
            aria-label={t("databaseWorkspace.propertyType")}
            options={PROPERTY_TYPE_IDS.map((type) => ({
              value: type,
              label: t(`databaseWorkspace.propertyTypes.${type}`),
            }))}
            onValueChange={onPropertyTypeChange}
          />
        </label>
        {propertyType === "formula" && (
          <label className="space-y-1 text-xs text-fg-muted">
            <span>{t("databaseWorkspace.formulaExpression")}</span>
            <Input
              value={formulaExpression}
              placeholder={t("databaseWorkspace.formulaExpressionHint")}
              aria-label={t("databaseWorkspace.formulaExpression")}
              onChange={(event) => onFormulaExpressionChange(event.target.value)}
            />
          </label>
        )}
        {propertyType === "rollup" && (
          <RollupWizard
            draft={rollupDraft}
            onChange={onRollupDraftChange}
            database={databases.find((candidate) => candidate.databaseId === currentDatabaseId)}
            databases={databases}
            currentDatabaseId={currentDatabaseId}
          />
        )}
        {propertyType === "relation" && (
          <div className="space-y-3 pt-1">
            <label className="space-y-1 text-xs text-fg-muted block">
              <span>{t("databaseWorkspace.relationTarget")}</span>
              <AmbySelect
                value={relationTargetDatabaseId}
                aria-label={t("databaseWorkspace.relationTarget")}
                options={databases.map((candidate) => ({
                  value: candidate.databaseId,
                  label:
                    candidate.databaseId === currentDatabaseId
                      ? `${candidate.title} (${t("databaseWorkspace.relationSelfSingle")})`
                      : candidate.title,
                }))}
                onValueChange={(nextId) => {
                  onRelationTargetDatabaseIdChange(nextId)
                  if (!relationInversePropertyName) {
                    onRelationInversePropertyNameChange(currentDatabaseTitle || "Related")
                  }
                }}
              />
            </label>

            {/* Limit */}
            <div className="space-y-1.5">
              <span className="text-xs text-fg-muted block">
                {t("databaseWorkspace.relationLimit")}
              </span>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant={null}
                  size={null}
                  type="button"
                  className={`h-auto min-w-0 shrink border px-3 py-1.5 text-left text-xs font-normal whitespace-normal ${
                    relationMaxItems === null
                      ? "border-accent bg-accent/10 text-accent font-semibold"
                      : "border-line-strong bg-surface text-fg-muted hover:bg-surface-hover/50"
                  }`}
                  onClick={() => onRelationMaxItemsChange(null)}
                >
                  {t("databaseWorkspace.relationLimitNoLimit")}
                </Button>
                <Button
                  variant={null}
                  size={null}
                  type="button"
                  className={`h-auto min-w-0 shrink border px-3 py-1.5 text-left text-xs font-normal whitespace-normal ${
                    relationMaxItems === 1
                      ? "border-accent bg-accent/10 text-accent font-semibold"
                      : "border-line-strong bg-surface text-fg-muted hover:bg-surface-hover/50"
                  }`}
                  onClick={() => onRelationMaxItemsChange(1)}
                >
                  {t("databaseWorkspace.relationLimitSingle")}
                </Button>
              </div>
            </div>

            {/* Two-way relation */}
            {relationTargetDatabaseId === currentDatabaseId ? (
              <div className="space-y-2 rounded-lg border border-line/80 bg-surface-sunken/20 p-2.5">
                <span className="text-xs font-medium text-fg block">
                  {t("databaseWorkspace.relationSelfDirection")}
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant={null}
                    size={null}
                    type="button"
                    className={`h-auto min-w-0 shrink justify-start border p-2 text-left text-xs font-normal whitespace-normal ${
                      relationSelfDual
                        ? "border-accent bg-accent/10 text-accent font-semibold"
                        : "border-line-strong bg-surface text-fg-muted hover:bg-surface-hover/50"
                    }`}
                    onClick={() => onRelationSelfDualChange(true)}
                  >
                    <div>{t("databaseWorkspace.relationSelfDual")}</div>
                  </Button>
                  <Button
                    variant={null}
                    size={null}
                    type="button"
                    className={`h-auto min-w-0 shrink justify-start border p-2 text-left text-xs font-normal whitespace-normal ${
                      !relationSelfDual
                        ? "border-accent bg-accent/10 text-accent font-semibold"
                        : "border-line-strong bg-surface text-fg-muted hover:bg-surface-hover/50"
                    }`}
                    onClick={() => onRelationSelfDualChange(false)}
                  >
                    <div>{t("databaseWorkspace.relationSelfSingle")}</div>
                  </Button>
                </div>
                {relationSelfDual && (
                  <label className="space-y-1 text-xs text-fg-muted block pt-1">
                    <span>{t("databaseWorkspace.relationTwoWayTargetName")}</span>
                    <Input
                      value={relationInversePropertyName}
                      placeholder={t("databaseWorkspace.relationSelfDual")}
                      onChange={(e) => onRelationInversePropertyNameChange(e.target.value)}
                    />
                  </label>
                )}
              </div>
            ) : (
              <div className="space-y-2 rounded-lg border border-line/80 bg-surface-sunken/20 p-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-fg">
                    {t("databaseWorkspace.relationTwoWay")}
                  </span>
                  <Switch checked={relationTwoWay} onCheckedChange={onRelationTwoWayChange} />
                </div>
                {relationTwoWay && (
                  <label className="space-y-1 text-xs text-fg-muted block pt-1">
                    <span>{t("databaseWorkspace.relationTwoWayTargetName")}</span>
                    <Input
                      value={relationInversePropertyName}
                      placeholder={currentDatabaseTitle || t("databaseWorkspace.relationTarget")}
                      onChange={(e) => onRelationInversePropertyNameChange(e.target.value)}
                    />
                  </label>
                )}
              </div>
            )}
          </div>
        )}
        {mutationError && <RenameHint text={mutationError} />}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">{t("common.cancel")}</Button>
          </DialogClose>
          <Button
            disabled={
              !propertyName.trim() ||
              mutationBusy ||
              (propertyType === "rollup" && !isDraftComplete(rollupDraft))
            }
            onClick={() => void onCreate()}
          >
            {t("common.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
