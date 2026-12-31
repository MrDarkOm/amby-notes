import { useTranslation } from "react-i18next"
import { Maximize2, Minimize2, X } from "lucide-react"
import { DialogClose } from "@/components/ui/dialog"

/** Settings' own window buttons on macOS. Settings cannot be minimized, so that one is only drawn. */
export function SettingsTrafficLights({
  maximized,
  onToggleMaximize,
}: {
  maximized: boolean
  onToggleMaximize: () => void
}) {
  const { t } = useTranslation()
  const closeLabel = t("settings.window.close")
  const sizeLabel = t(maximized ? "settings.window.restore" : "settings.window.maximize")
  const SizeIcon = maximized ? Minimize2 : Maximize2
  return (
    <div data-settings-traffic-lights="" className="settings-traffic-lights">
      <DialogClose asChild>
        <button
          type="button"
          data-light="close"
          aria-label={closeLabel}
          data-amby-tooltip={closeLabel}
        >
          <X aria-hidden="true" />
        </button>
      </DialogClose>
      <span data-light="minimize" aria-hidden="true" />
      <button
        type="button"
        data-light="maximize"
        aria-label={sizeLabel}
        data-amby-tooltip={sizeLabel}
        onClick={onToggleMaximize}
      >
        <SizeIcon aria-hidden="true" />
      </button>
    </div>
  )
}
