import { PLUGIN_API_VERSION, type ModuleDefinition } from "@amby/plugin-api"
import manifestJson from "../manifest.json"
import { HelloSettings } from "./settings"

const RESOURCES = {
  en: {
    title: "Hello from a community plugin",
    body: "This settings card is styled by styles.css and loaded through @amby/plugin-api.",
    clicks: "Clicks: {{count}}",
  },
  ru: {
    title: "Привет от стороннего плагина",
    body: "Эта карточка настроек оформлена через styles.css и загружена через @amby/plugin-api.",
    clicks: "Нажатий: {{count}}",
  },
} as const

const definition: ModuleDefinition = {
  manifest: {
    formatVersion: 1,
    id: manifestJson.id,
    name: manifestJson.name,
    version: manifestJson.version,
    publisher: manifestJson.author,
    kind: "community",
    apiVersion: PLUGIN_API_VERSION,
    minAppVersion: manifestJson.minAppVersion,
    permissions: [],
  },
  settings: HelloSettings,
  resources: RESOURCES,
  activate(api) {
    api.i18n.addResources("en", RESOURCES.en)
    api.i18n.addResources("ru", RESOURCES.ru)
  },
}

export default definition
