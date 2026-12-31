import { listen } from "@tauri-apps/api/event"
import { loadGlobalJSON, saveGlobalJSON, takeCliOpen } from "../../src/lib/storage"
import { PLUGIN_REGISTRY_CACHE_FILE } from "../../src/lib/modules/package-manager/registry"
import { DesktopAdapter } from "../../src/lib/storage/desktop-adapter"
import { joinStoragePath } from "../../src/lib/storage/storage-path"
import { storageContractCases } from "../../src/lib/storage/storage-contract"
import { nativeDatabaseCases } from "./database-contract"
import { nativeCspCases } from "./csp-contract"
import { nativeNoteCases } from "./note-contract"
import { nativeBackupCases } from "./backup-contract"
import { nativeUpdaterCases } from "./updater-contract"
import { nativeDebugCases } from "./debug-contract"
import {
  loadSettings,
  saveSettingsPatch,
  SETTINGS_FILE,
} from "../../src/components/workspace/app-config"
import { nativeAiCases } from "./ai-contract"

const root = (window as unknown as { __AMBY_NATIVE_TEST_ROOT__: string }).__AMBY_NATIVE_TEST_ROOT__
if (!root || !("__TAURI_INTERNALS__" in window))
  throw new Error("A real native test runtime is required")
const adapter = new DesktopAdapter()
const results: Array<{ name: string; passed: boolean; error?: string }> = []
try {
  const request = await takeCliOpen()
  const next = await takeCliOpen()
  results.push({
    name: "CLI launch hands the main webview one validated note request",
    passed: request?.path === "Command line note.md" && next === null,
  })
  for (const [index, scenario] of [
    {
      name: "The desktop WebView accepts editor styles and blocks inline scripts",
      async run() {
        const probe = document.createElement("div")
        probe.id = "amby-native-csp-probe"
        probe.setAttribute("style", "--probe-attribute: applied")
        const style = document.createElement("style")
        style.textContent = "#amby-native-csp-probe { --probe-sheet: applied }"
        const script = document.createElement("script")
        script.textContent = 'document.getElementById("amby-native-csp-probe").dataset.ran = "yes"'
        try {
          document.body.append(probe)
          document.head.append(style, script)
          if (probe.dataset.ran) throw new Error("An inline script ran without a nonce")
          const css = getComputedStyle(probe)
          for (const key of ["--probe-attribute", "--probe-sheet"]) {
            if (css.getPropertyValue(key).trim() !== "applied") throw new Error(key + " blocked")
          }
        } finally {
          script.remove()
          style.remove()
          probe.remove()
        }
      },
    },
    ...nativeCspCases,
    {
      name: "Plugin Store registry cache round-trips through native app data",
      async run() {
        const cache = { schemaVersion: 1, fetchedAt: "2026-12-08T00:00:00.000Z", entries: [] }
        await saveGlobalJSON(PLUGIN_REGISTRY_CACHE_FILE, cache)
        const stored = await loadGlobalJSON<typeof cache | null>(PLUGIN_REGISTRY_CACHE_FILE, null)
        if (JSON.stringify(stored) !== JSON.stringify(cache)) throw new Error("Cache differs")
      },
    },
    {
      name: "Native theme migration backs up original settings and compare-publishes once",
      async run() {
        const previous = await adapter.readGlobalRaw(SETTINGS_FILE)
        const oldThemes = `[ { "format": "amby-theme", "version": 1, "id": "forest", "name": "Forest", "mode": "dark", "tokens": { "--background": "150 20% 8%", "--note-surface": "rebeccapurple" }, "extension": 9007199254740993 } ]`
        const original = `\uFEFF{ "defaultTheme": "forest", "themes": ${oldThemes} }\r\n`
        await adapter.writeGlobalRaw(SETTINGS_FILE, original)
        try {
          const loaded = await loadSettings()
          const migration = loaded.themeLibrary?.migration
          if (!migration || migration.converted !== 1 || migration.partial || migration.failed)
            throw new Error("Missing successful theme migration")
          if (
            loaded.prefs.theme !== "forest" ||
            loaded.themeLibrary?.themes[0].tokens["--color-surface"] !== "hsl(150 20% 8%)"
          )
            throw new Error("Migrated theme differs")
          if ((await adapter.readGlobalRaw(migration.backup)) !== original)
            throw new Error("Theme migration backup differs")
          await saveSettingsPatch({ prefs: { ...loaded.prefs, density: "compact" } })
          const persisted = await adapter.readGlobalRaw(SETTINGS_FILE)
          if (!persisted?.includes(`"themes": ${oldThemes}`))
            throw new Error("Legacy themes changed")
          if ((await loadSettings()).themeLibrary?.migration?.backup !== migration.backup)
            throw new Error("Completed theme migration ran again")
          if ((await adapter.readGlobalRaw(SETTINGS_FILE)) !== persisted)
            throw new Error("Completed theme migration rewrote settings")
        } finally {
          await adapter.writeGlobalRaw(SETTINGS_FILE, previous ?? "{}")
        }
      },
    },
    {
      name: "Native icon and favorite IPC uses portable keys and notifies the webview on folder rename",
      async run() {
        const { vaultPath, generation } = await adapter.loadActiveVaultData()
        const original = '{"icons":{"legacy":"📓"},"favorites":[],"future":90071992547409931234}\n'
        const sessionPath = joinStoragePath(vaultPath, ".amby/session.json")
        await adapter.writeFile(sessionPath, original)
        if ((await adapter.loadIconsFavorites(generation)).icons.legacy !== "📓") {
          throw new Error("The native legacy session did not migrate")
        }
        const backupPath = joinStoragePath(
          vaultPath,
          ".amby/migrations/icons-favorites-v1/backup.json",
        )
        if ((await adapter.readFile(backupPath)) !== original)
          throw new Error("Session backup differs")
        await adapter.writeVaultSession('{"activeFileId":"local"}', generation)
        const session = await adapter.readVaultRaw("session.json")
        if (session?.trim() !== '{"activeFileId":"local","future":90071992547409931234}') {
          throw new Error("A regular session write did not preserve the cleaned session")
        }
        const folder = await adapter.createFolder(vaultPath, "Old")
        await adapter.setVaultIcon(`folder:${folder}`, "🌿", generation)
        await adapter.setVaultFavorite(`folder:${folder}`, true, generation)
        const iconsPath = joinStoragePath(vaultPath, ".amby/icons.jsonl")
        const raw = await adapter.readFile(iconsPath)
        if (!raw.includes('{"id":"folder:Old","icon":"🌿"}\n'))
          throw new Error("Non-portable icon row")

        await adapter.startVaultWatcher(vaultPath)
        let changed = false
        const unsubscribe = await listen<number>("amby:icons-favorites-changed", ({ payload }) => {
          if (payload === generation) changed = true
        })
        try {
          const result = await adapter.renameItem(vaultPath, folder, "New")
          const key = `folder:${result.primaryPath}`
          for (let attempt = 0; attempt < 100 && !changed; attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, 25))
          }
          if (!changed) throw new Error("The native metadata watcher did not notify the webview")
          const metadata = await adapter.loadIconsFavorites(generation)
          if (metadata.icons[key] !== "🌿" || metadata.favorites.join() !== key) {
            throw new Error("The renamed folder's metadata differs")
          }
          const rejected = await adapter.setVaultFavorite(key, false, generation + 1).then(
            () => false,
            () => true,
          )
          if (!rejected) throw new Error("A stale vault generation was accepted")
        } finally {
          unsubscribe()
          await adapter.stopVaultWatcher()
        }
      },
    },
    ...storageContractCases,
    ...nativeDatabaseCases,
    ...nativeNoteCases,
    ...nativeAiCases,
    ...nativeDebugCases,
    ...nativeBackupCases,
    ...nativeUpdaterCases,
  ].entries()) {
    await adapter.loadVaultData(root)
    const vaultPath = await adapter.createFolder(root, `case-${index}`)
    await adapter.loadVaultData(vaultPath)
    try {
      await scenario.run({ adapter, vaultPath })
      results.push({ name: scenario.name, passed: true })
    } catch (error) {
      results.push({ name: scenario.name, passed: false, error: String(error) })
    }
  }
} catch (error) {
  results.push({ name: "harness", passed: false, error: String(error) })
}
const report = JSON.stringify({ passed: results.every((result) => result.passed), results })
document.getElementById("result")!.textContent = report
await adapter.loadVaultData(root)
await adapter.writeFile(joinStoragePath(root, "result.json"), report)
