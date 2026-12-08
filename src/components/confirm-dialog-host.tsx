import * as React from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useConfirmStore, type ConfirmCheckboxOption, type PendingConfirm } from "@/lib/confirm"
import { isEnterKey } from "@/lib/keyboard"
import { cn } from "@/lib/utils"

function initialCheckboxState(items: ConfirmCheckboxOption[] | undefined): Record<string, boolean> {
  if (!items) return {}
  const state: Record<string, boolean> = {}
  for (const item of items) {
    state[item.id] = item.defaultChecked
  }
  for (const item of items) {
    if (item.parentId && !state[item.parentId]) {
      state[item.id] = false
    }
  }
  return state
}

function ConfirmDialog({ question }: { question: PendingConfirm }) {
  const { t } = useTranslation()
  const settle = useConfirmStore((state) => state.settle)
  const cancelRef = React.useRef<HTMLButtonElement>(null)
  const confirmRef = React.useRef<HTMLButtonElement>(null)
  const destructive = Boolean(question.destructive)
  // An irreversible action that asks for the exact name first (Л10): nothing is confirmed until it matches.
  const [typed, setTyped] = React.useState("")
  const required = question.requiredText
  const secret = question.secret
  const checkboxes = question.checkboxes
  const [hidden, setHidden] = React.useState("")
  const [checked, setChecked] = React.useState<Record<string, boolean>>(() =>
    initialCheckboxState(checkboxes?.items),
  )
  const allowed = (!required || typed === required.value) && (!secret || hidden !== "")
  const toggleCheckbox = (id: string, next: boolean) => {
    setChecked((prev) => {
      const updated: Record<string, boolean> = { ...prev, [id]: next }
      if (!next && checkboxes) {
        for (const item of checkboxes.items) {
          if (item.parentId === id) {
            updated[item.id] = false
          }
        }
      }
      return updated
    })
  }
  const choose = () => {
    if (secret) secret.onSubmit?.(hidden)
    if (checkboxes) {
      const normalized: Record<string, boolean> = {}
      for (const item of checkboxes.items) {
        normalized[item.id] = item.parentId
          ? Boolean(checked[item.parentId] && checked[item.id])
          : Boolean(checked[item.id])
      }
      checkboxes.onSubmit?.(normalized)
    }
    settle(question.id, "yes")
  }
  // What had the focus when the question came; it gets it back (Radix returns it only to a trigger, and there is none).
  const [opener] = React.useState(() =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  )

  return (
    <Dialog open onOpenChange={(open) => !open && settle(question.id, "dismissed")}>
      <DialogContent
        role="alertdialog"
        data-destructive={destructive ? "true" : "false"}
        showCloseButton={false}
        // The focus starts on the safe button when the action is dangerous, so a stray Enter cancels.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          ;(destructive ? cancelRef : confirmRef).current?.focus()
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (opener?.isConnected) opener.focus()
        }}
        className={cn(
          "border-border bg-popover p-5 text-foreground",
          checkboxes ? "w-[28rem] max-w-[92vw]" : "w-96",
        )}
      >
        <DialogHeader>
          <DialogTitle className="text-base leading-snug">{question.title}</DialogTitle>
          {question.description ? (
            <DialogDescription>{question.description}</DialogDescription>
          ) : null}
        </DialogHeader>
        {question.details && question.details.length > 0 ? (
          <ul className="list-disc space-y-1 pl-5 text-[12px] leading-snug text-muted-foreground">
            {question.details.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        ) : null}
        {checkboxes ? (
          <div className="space-y-2.5 pt-1">
            {checkboxes.items.map((item) => {
              const parentDisabled = Boolean(item.parentId && !checked[item.parentId])
              const isChecked = !parentDisabled && Boolean(checked[item.id])
              const inputId = `confirm-checkbox-${question.id}-${item.id}`
              return (
                <label
                  key={item.id}
                  htmlFor={inputId}
                  className={cn(
                    "flex items-start gap-2.5 text-[13px] leading-snug",
                    item.parentId && "pl-6",
                    parentDisabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                  )}
                >
                  <input
                    id={inputId}
                    type="checkbox"
                    checked={isChecked}
                    disabled={parentDisabled}
                    onChange={(event) => toggleCheckbox(item.id, event.target.checked)}
                    className="mt-0.5 size-4 shrink-0 rounded border-border accent-primary"
                  />
                  <span className="min-w-0 space-y-0.5">
                    <span className="block font-medium text-foreground">{item.label}</span>
                    {item.hint ? (
                      <span className="block text-[12px] text-muted-foreground">{item.hint}</span>
                    ) : null}
                  </span>
                </label>
              )
            })}
          </div>
        ) : null}
        {question.footnote ? (
          <p className="text-[12px] leading-snug text-muted-foreground">{question.footnote}</p>
        ) : null}
        {required ? (
          <Input
            aria-label={required.label}
            placeholder={required.value}
            value={typed}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (isEnterKey(event) && allowed) choose()
            }}
          />
        ) : null}
        {secret ? (
          <div className="space-y-1">
            <Input
              type="password"
              aria-label={secret.label}
              placeholder={secret.label}
              value={hidden}
              autoComplete="current-password"
              onChange={(event) => setHidden(event.target.value)}
              onKeyDown={(event) => {
                if (isEnterKey(event) && allowed) choose()
              }}
            />
            {secret.error ? <p className="text-[12px] text-destructive">{secret.error}</p> : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button
            ref={cancelRef}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => settle(question.id, "no")}
          >
            {question.cancelLabel ?? t("common.cancel")}
          </Button>
          {question.alternativeLabel ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => settle(question.id, "alternative")}
            >
              {question.alternativeLabel}
            </Button>
          ) : null}
          <Button
            ref={confirmRef}
            type="button"
            variant={destructive ? "destructive" : "default"}
            size="sm"
            disabled={!allowed}
            onClick={choose}
          >
            {question.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Draws the question the application is asking (docs/notices.md, section 9): one at a time, over whatever else
 * is open. Mounted once in App, outside the workspace. Escape and a click beside the window are "Cancel".
 */
export function ConfirmDialogHost() {
  const question = useConfirmStore((state) => state.queue[0])
  if (!question) return null
  return <ConfirmDialog key={question.id} question={question} />
}
