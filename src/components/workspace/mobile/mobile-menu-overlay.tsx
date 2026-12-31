import { useTranslation } from "react-i18next"
import {
  HelpCircle,
  Lock,
  LockOpen,
  PanelLeft,
  PanelRight,
  RefreshCw,
  Settings,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { useMobileChromeStore } from "./mobile-chrome-store"
import type { Side } from "../panel-registry"

export interface MobileMenuProps {
  isNoteScreen: boolean
  sides: readonly Side[]
  refreshBusy: boolean
  onOpenSide: (side: Side) => void
  onOpenSettings: () => void
  onRefresh: () => void
  onOpenHelp: () => void
  onClose: () => void
}

const phoneActions = new Set(["favorite", "open-in-new-tab", "rename", "archive"])

/** The note's actions in a card above the bottom chrome, which turns into the app's own buttons. */
export function MobileMenu({
  isNoteScreen,
  sides,
  refreshBusy,
  onOpenSide,
  onOpenSettings,
  onRefresh,
  onOpenHelp,
  onClose,
}: MobileMenuProps) {
  const { t } = useTranslation()
  const run = (action: () => void) => () => {
    onClose()
    action()
  }
  return (
    <>
      {isNoteScreen && <MobileNoteActions close={onClose} />}
      <nav className="amby-mobile-unified-island amby-mobile-menu-nav" data-side="left">
        {sides.includes("left") && (
          <NavButton
            action="open-left"
            label={t("mobile.menu.leftPanel")}
            onClick={() => onOpenSide("left")}
          >
            <PanelLeft />
          </NavButton>
        )}
        <NavButton
          action="open-settings"
          label={t("common.settings")}
          onClick={run(onOpenSettings)}
        >
          <Settings />
        </NavButton>
        <NavButton action="close-menu" label={t("common.close")} onClick={onClose}>
          <X />
        </NavButton>
      </nav>
      <nav className="amby-mobile-unified-island amby-mobile-menu-nav" data-side="right">
        <NavButton
          action="refresh-vault"
          label={t("actions.refresh")}
          disabled={refreshBusy}
          onClick={run(onRefresh)}
        >
          <RefreshCw />
        </NavButton>
        <NavButton action="open-help" label={t("actions.help")} onClick={onOpenHelp}>
          <HelpCircle />
        </NavButton>
        {sides.includes("right") && (
          <NavButton
            action="open-right"
            label={t("mobile.menu.rightPanel")}
            onClick={() => onOpenSide("right")}
          >
            <PanelRight />
          </NavButton>
        )}
      </nav>
    </>
  )
}

function NavButton({
  action,
  label,
  disabled,
  onClick,
  children,
}: {
  action: string
  label: string
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="amby-mobile-unified-btn"
      data-mobile-action={action}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}

function MobileNoteActions({ close }: { close: () => void }) {
  const { t } = useTranslation()
  const groups = useMobileChromeStore((state) => state.menuGroups)
  const items = groups.flat()
  const readItem = items.find((item) => item.id === "view-read")
  const liveItem = items.find((item) => item.id === "view-live")
  const isReading = Boolean(readItem?.checked)
  const canToggleRead = Boolean(isReading ? liveItem?.onSelect : readItem?.onSelect)
  const rest = items.filter((item) => phoneActions.has(item.id) && item.onSelect)

  if (!canToggleRead && rest.length === 0) return null
  return (
    <div className="amby-mobile-menu-card">
      {canToggleRead ? (
        <Button
          variant="custom"
          type="button"
          role="switch"
          aria-checked={isReading}
          data-note-action={isReading ? "view-live" : "view-read"}
          className="amby-mobile-menu-row"
          onClick={() => {
            close()
            if (isReading) liveItem?.onSelect?.()
            else readItem?.onSelect?.()
          }}
        >
          {isReading ? <Lock /> : <LockOpen />}
          <span className="amby-mobile-menu-row-label">{t("mobile.menu.readingMode")}</span>
          <span className="amby-mobile-switch-track" data-checked={isReading ? "true" : "false"}>
            <span className="amby-mobile-switch-thumb" />
          </span>
        </Button>
      ) : null}
      {rest.map((item) => (
        <Button
          key={item.id}
          variant="custom"
          type="button"
          data-note-action={item.id}
          disabled={item.disabled}
          className="amby-mobile-menu-row"
          onClick={() => {
            close()
            item.onSelect?.()
          }}
        >
          {item.icon}
          <span className="amby-mobile-menu-row-label">{item.label}</span>
        </Button>
      ))}
    </div>
  )
}
