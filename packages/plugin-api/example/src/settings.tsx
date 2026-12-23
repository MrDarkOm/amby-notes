import { useState } from "react"
import { Button, createPluginI18n } from "@amby/plugin-api"
import manifestJson from "../manifest.json"

const { useT } = createPluginI18n(manifestJson.id)

export function HelloSettings() {
  const { t } = useT()
  const [count, setCount] = useState(0)

  return (
    <div className="example-hello-world-card flex flex-col gap-2 bg-plugin-example-hello-world-card-bg">
      <p className="example-hello-world-title">{t("title")}</p>
      <p className="example-hello-world-body">{t("body")}</p>
      <div>
        <Button size="sm" variant="outline" onClick={() => setCount((c) => c + 1)}>
          {t("clicks", { count })}
        </Button>
      </div>
    </div>
  )
}
