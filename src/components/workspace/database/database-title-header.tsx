import { AnchoredPanel } from "@/components/ui/fitted-panel"
import { MotionIconButton } from "@/components/ui/icon-button"
import * as React from "react"

import { Database } from "lucide-react"
import { useTranslation } from "react-i18next"

import { motionTransitions } from "@/lib/motion-config"

import { EmojiPickerPanel } from "../tiptap/EmojiPickerPanel"
import { IconValue } from "../icon-value"
import { RenameHint } from "../notices/rename-hint"
import { isEnterKey } from "@/lib/keyboard"

interface DatabaseTitleHeaderProps {
  iconTriggerRef: React.RefObject<HTMLButtonElement | null>
  setIconPickerOpen: React.Dispatch<React.SetStateAction<boolean>>
  displayedDatabaseIcon: string | undefined
  iconPickerOpen: boolean
  setDatabaseIcon: React.Dispatch<React.SetStateAction<string>>
  onIconChange: ((icon: string) => void) | undefined
  databaseTitle: string
  editingDatabaseTitle: boolean
  readOnly?: boolean
  setEditingDatabaseTitle: React.Dispatch<React.SetStateAction<boolean>>
  setDatabaseTitle: (value: string) => void
  commitDatabaseTitle: () => void
  cancelDatabaseTitle: () => void
  /** Why the typed name was refused, to show under the field. */
  titleHint: string | null
  title: string
}

export function DatabaseTitleHeader({
  iconTriggerRef,
  setIconPickerOpen,
  displayedDatabaseIcon,
  iconPickerOpen,
  setDatabaseIcon,
  onIconChange,
  databaseTitle,
  editingDatabaseTitle,
  readOnly = false,
  setEditingDatabaseTitle,
  setDatabaseTitle,
  commitDatabaseTitle,
  cancelDatabaseTitle,
  titleHint,
}: DatabaseTitleHeaderProps) {
  const { t } = useTranslation()
  return (
    <header className="flex shrink-0 items-center gap-3 px-0 py-4">
      <div className="relative shrink-0">
        <MotionIconButton
          variant={null}
          size="icon-sm"
          ref={iconTriggerRef}
          label={t("databaseWorkspace.changeIcon")}
          // Hidden from the accessibility tree and inert: the icon is only shown.
          {...(readOnly ? { tabIndex: -1, "aria-hidden": true, disabled: true } : {})}
          className="size-auto text-3xl leading-none focus:outline-hidden dark:text-fg"
          whileTap={{ scale: 0.96 }}
          transition={motionTransitions.default}
          onClick={() => setIconPickerOpen((open) => !open)}
        >
          <IconValue
            value={displayedDatabaseIcon}
            fallback={<Database className="size-8" strokeWidth={1.7} />}
            className="size-8 rounded-md"
          />
        </MotionIconButton>
        {iconPickerOpen && (
          <AnchoredPanel className="absolute z-dropdown">
            <EmojiPickerPanel
              triggerRef={iconTriggerRef}
              onSelect={(next) => {
                setDatabaseIcon(next.native)
                onIconChange?.(next.native)
                setIconPickerOpen(false)
              }}
              onClear={() => {
                setDatabaseIcon("")
                onIconChange?.("")
                setIconPickerOpen(false)
              }}
              onClose={() => setIconPickerOpen(false)}
            />
          </AnchoredPanel>
        )}
      </div>
      <div className="relative flex min-w-0 flex-1 items-center">
        <input
          value={databaseTitle}
          readOnly={readOnly || !editingDatabaseTitle}
          aria-label={t("databaseWorkspace.renameTitle")}
          aria-invalid={titleHint ? true : undefined}
          aria-describedby={titleHint ? "database-title-rename-hint" : undefined}
          onFocus={() => {
            if (!readOnly && !editingDatabaseTitle) setEditingDatabaseTitle(true)
          }}
          onChange={(event) => setDatabaseTitle(event.target.value)}
          onBlur={commitDatabaseTitle}
          onKeyDown={(event) => {
            if (isEnterKey(event)) commitDatabaseTitle()
            if (event.key === "Escape") cancelDatabaseTitle()
          }}
          className="h-8 min-w-0 w-full cursor-text border-0 bg-transparent p-0 text-ellipsis text-2xl font-semibold leading-none tracking-tight text-fg outline-hidden sm:h-10 sm:text-3xl"
        />
        {titleHint && (
          <RenameHint
            id="database-title-rename-hint"
            text={titleHint}
            className="absolute left-0 top-full z-10 mt-1 max-w-full"
          />
        )}
      </div>
    </header>
  )
}
