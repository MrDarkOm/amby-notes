import { useTranslation } from "react-i18next"

import { useVaultStore } from "./use-vault-store"

/** Fewer notes than this are ready before a person could read the text. */
const SHOW_FROM_NOTES = 100

/** Shown while a large vault gets its note IDs before the first opening. It cannot be closed. */
export function VaultPreparing() {
  const { t } = useTranslation()
  const preparing = useVaultStore((state) => state.preparing)
  if (!preparing || preparing.total < SHOW_FROM_NOTES) return null
  const { done, total } = preparing
  return (
    <div className="fixed inset-0 z-dialog flex items-center justify-center bg-surface/80 p-6">
      <section
        aria-labelledby="vault-preparing-title"
        className="w-full max-w-md space-y-3 rounded-lg border border-line bg-surface-overlay p-6 text-fg shadow-3"
      >
        <h2 id="vault-preparing-title" role="status" className="text-base font-semibold">
          {t("vaultPreparing.title")}
        </h2>
        <p className="text-sm text-fg-muted">{t("vaultPreparing.description")}</p>
        <div
          role="progressbar"
          aria-labelledby="vault-preparing-title"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
          className="h-1.5 overflow-hidden rounded-full bg-surface-sunken"
        >
          <div className="h-full bg-accent" style={{ width: `${(done / total) * 100}%` }} />
        </div>
        <p className="text-sm tabular-nums text-fg-muted">
          {t("vaultPreparing.progress", { done, total })}
        </p>
      </section>
    </div>
  )
}
