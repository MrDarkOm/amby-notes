import * as React from "react"
import { ArrowLeft, ChevronRight, Eye, EyeOff, Info, Plus, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"

/** The card the round button opens over the note's properties. */
export function MobilePropertiesMenu({
  hidden,
  metadataShown,
  onToggleMetadata,
  onShow,
  onAdd,
  onClose,
}: {
  hidden: { id: string; name: string }[]
  metadataShown: boolean
  onToggleMetadata: () => void
  onShow: (id: string) => void
  onAdd?: () => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [onHidden, setOnHidden] = React.useState(false)

  return (
    <div className="amby-mobile-properties-menu" data-mobile-properties-menu="">
      <div className="amby-mobile-panel-card">
        {onHidden && hidden.length > 0 ? (
          <>
            <p className="amby-mobile-menu-title">{t("infoPanel.hiddenProperties")}</p>
            {hidden.map((property) => (
              <Button
                variant="custom"
                type="button"
                key={property.id}
                className="amby-mobile-menu-row"
                aria-label={`${t("infoPanel.showProperty")}: ${property.name}`}
                onClick={() => onShow(property.id)}
              >
                <span className="amby-mobile-menu-row-label">{property.name}</span>
                <Eye aria-hidden="true" />
              </Button>
            ))}
          </>
        ) : (
          <>
            <Button
              variant="custom"
              type="button"
              className="amby-mobile-menu-row"
              aria-pressed={metadataShown}
              onClick={() => {
                onToggleMetadata()
                onClose()
              }}
            >
              <Info aria-hidden="true" />
              <span className="amby-mobile-menu-row-label">{t("infoPanel.metadata")}</span>
            </Button>
            {hidden.length > 0 && (
              <Button
                variant="custom"
                type="button"
                className="amby-mobile-menu-row"
                onClick={() => setOnHidden(true)}
              >
                <EyeOff aria-hidden="true" />
                <span className="amby-mobile-menu-row-label">
                  {t("infoPanel.hiddenProperties")}
                </span>
                <span className="amby-mobile-menu-row-value">
                  {hidden.length}
                  <ChevronRight aria-hidden="true" />
                </span>
              </Button>
            )}
            {onAdd && (
              <Button
                variant="custom"
                type="button"
                className="amby-mobile-menu-row"
                onClick={() => {
                  onClose()
                  onAdd()
                }}
              >
                <Plus aria-hidden="true" />
                <span className="amby-mobile-menu-row-label">{t("infoPanel.addProperty")}</span>
              </Button>
            )}
          </>
        )}
      </div>
      <Button
        variant="custom"
        type="button"
        className="amby-mobile-panel-round"
        aria-label={onHidden ? t("databaseSettings.back") : t("common.close")}
        onClick={() => (onHidden && hidden.length > 0 ? setOnHidden(false) : onClose())}
      >
        {onHidden && hidden.length > 0 ? (
          <ArrowLeft aria-hidden="true" />
        ) : (
          <X aria-hidden="true" />
        )}
      </Button>
    </div>
  )
}
