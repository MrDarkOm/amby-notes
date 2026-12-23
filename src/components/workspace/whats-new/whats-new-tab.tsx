import * as React from "react"
import { Sparkles } from "lucide-react"
import i18n from "@/lib/i18n"
import { getCurrentAppVersion } from "@/lib/app-updater"
import { flushEditorSerializations } from "../tiptap/editor-serialization-lifecycle"
import { moduleHost } from "@/lib/modules/host/module-host"
import { isTauri } from "@/lib/storage"
import { WhatsNewPage } from "../orchestration/lazy-surfaces"
import { useSettingsStore } from "../use-settings-store"
import { useTabsStore } from "../use-tabs-store"
import { useVaultStore } from "../use-vault-store"
import { decideWhatsNew } from "./releases"

export const WHATS_NEW_TAB_FILE_ID = "__whats_new__"

const target = (title: string) => ({
  kind: "whatsNew" as const,
  fileId: WHATS_NEW_TAB_FILE_ID,
  title,
})

/** The page is a tab kind of the application itself, registered like the ones of the modules. */
function registerWhatsNewTab(): () => void {
  return moduleHost.tabKinds.register(
    {
      kind: "whatsNew",
      isVirtual: true,
      resolveHistoryTarget: (fileId, t) =>
        fileId === WHATS_NEW_TAB_FILE_ID ? target(t("whatsNew.tab")) : null,
      getTabIcon: () => ({ Icon: Sparkles }),
      render: () => <WhatsNewPage />,
    },
    "amby.whats-new",
  )
}

/** Turns to the page if any pane has it open, and opens it in a new tab otherwise. */
export function openWhatsNew(): void {
  flushEditorSerializations()
  const { tabs, setActiveTabKey, openItem } = useTabsStore.getState()
  const opened = tabs.find((tab) => tab.fileId === WHATS_NEW_TAB_FILE_ID)
  if (opened) setActiveTabKey(opened.key)
  else openItem(target(i18n.t("whatsNew.tab")), true)
}

/**
 * Keeps the page available, and with `offer` opens it once after an update: when the vault and its
 * tabs are there, so the page is added to them.
 */
export function useWhatsNew(offer: boolean): void {
  React.useEffect(registerWhatsNewTab, [])
  const ready = useVaultStore((s) => Boolean(s.vault) && !s.switching)
  const hydrated = useSettingsStore((s) => s.hydrated)
  const asked = React.useRef(false)
  React.useEffect(() => {
    if (!offer || !ready || !hydrated || asked.current || !isTauri()) return
    asked.current = true
    void getCurrentAppVersion().then((installed) => {
      const { prefs, setPrefs } = useSettingsStore.getState()
      const decision = decideWhatsNew(installed, prefs.whatsNew)
      if (decision.prefs) {
        void setPrefs({ whatsNew: decision.prefs }).catch(() => {
          // The settings writer already reports this save failure.
        })
      }
      if (decision.open) openWhatsNew()
    })
  }, [offer, ready, hydrated])
}
