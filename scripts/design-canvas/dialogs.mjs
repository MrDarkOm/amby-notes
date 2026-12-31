const PIC =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="560"><rect width="900" height="560" fill="#dbeafe"/><circle cx="680" cy="150" r="70" fill="#fbbf24"/><path d="M0 560L280 250L520 560ZM300 560L620 300L900 560Z" fill="#475569"/></svg>',
  )
// Imports the very module instance the running app uses (its address may carry a timestamp).
const appImport = (p, path) =>
  p.evaluate(async (path) => {
    const u =
      performance
        .getEntriesByType("resource")
        .map((e) => e.name)
        .find((u) => new URL(u).pathname === path) || path
    window.__m = await import(u)
  }, path)
const openNote = async (p) => {
  await p.getByRole("treeitem").getByText("План выпуска", { exact: true }).click()
  await p.waitForTimeout(900)
}
// Renders one component of the app over its main window, with the app's own React instance.
async function mount(p, spec) {
  await p.evaluate(async (spec) => {
    const urls = performance.getEntriesByType("resource").map((e) => e.name)
    const dep = (n) => urls.find((u) => new RegExp(`/deps/${n}\\.js`).test(u))
    const R = await import(dep("react")),
      D = await import(dep("react-dom_client"))
    const React = R.default || R
    const at = (path) => urls.find((u) => new URL(u).pathname === path) || path
    const mod = await import(at("/src/components/workspace/" + spec.file))
    const noop = () => {}
    const props = new Function("noop", "PIC", "return (" + spec.props + ")")(noop, spec.pic)
    if (spec.before) await new Function("at", "return (async () => {" + spec.before + "})()")(at)
    const host = document.body.appendChild(document.createElement("div"))
    host.setAttribute("style", spec.host || "position:fixed;left:0;top:0;z-index:40")
    ;(D.createRoot || D.default.createRoot)(host).render(React.createElement(mod[spec.name], props))
  }, spec)
  await p.waitForTimeout(1500)
}
const PANEL =
  "position:fixed;inset:0;z-index:100;background:var(--color-surface);overflow:auto;padding:32px 240px"
/** Windows that need a prepared state: opened on the dev server, partly by mounting the component. */
export function dialogs(add2) {
  const comp =
    (file, name, props, extra = {}) =>
    async (p) => {
      await openNote(p)
      await mount(p, { file, name, props, pic: PIC, ...extra })
    }
  add2("dialogs", "Conflict", "Конфликт внешнего изменения", {}, async (p) => {
    await openNote(p)
    await appImport(p, "/src/components/workspace/use-doc-store.ts")
    await p.evaluate(async () => {
      const { useDocStore } = window.__m
      const s = useDocStore.getState()
      const id = Object.keys(s.openDocs)[0]
      const d = s.openDocs[id]
      s.setExternalConflict({
        fileId: id,
        path: id,
        localContent: d.content,
        externalContent:
          "# План выпуска\n\nТекст, изменённый другой программой.\n\n- [x] Собрать сборку\n",
        externalRevision: "r2",
      })
      s.openConflictDialog(id)
    })
    await p.waitForTimeout(1200)
  })
  add2(
    "dialogs",
    "Logs",
    "Журнал и диагностика",
    {},
    comp("settings/log-viewer-dialog.tsx", "LogViewerDialog", "{open:true,onOpenChange:noop}"),
  )
  add2(
    "dialogs",
    "TemplateNote",
    "Заметка из шаблона",
    {},
    comp(
      "note-modules/template-note-dialog.tsx",
      "TemplateNoteDialog",
      "{onCreate:noop,onCreateTemplate:noop}",
      {
        before:
          'const m = await import(at("/src/components/workspace/note-modules/note-modules-store.ts")); m.useNoteModulesStore.setState({ open: true, parentPath: null })',
      },
    ),
  )
  add2(
    "dialogs",
    "TemplatePage",
    "Страница из шаблона",
    {},
    comp(
      "note-modules/template-page-dialog.tsx",
      "TemplatePageDialog",
      '{initialName:"Страница",onCreate:noop,onClose:noop}',
    ),
  )
  add2(
    "dialogs",
    "PresetName",
    "Сохранение пресета",
    {},
    comp(
      "preset-name-dialog.tsx",
      "PresetNameDialog",
      '{open:true,initialName:"Мой пресет",onClose:noop,onConfirm:noop}',
    ),
  )
  add2("dialogs", "PluginInstall", "Установка плагина", {}, async (p) => {
    await comp(
      "settings/settings-community-plugin-dialog.tsx",
      "AddCommunityPluginDialog",
      "{onInstalled:noop}",
      { host: "position:fixed;left:600px;top:380px;z-index:99" },
    )(p)
    await p.locator("body > div").last().getByRole("button").first().click()
    await p.waitForTimeout(800)
  })
  add2(
    "dialogs",
    "SortReset",
    "Сброс сортировки",
    {},
    comp(
      "database/sort-reset-dialog.tsx",
      "SortResetDialog",
      "{open:true,onOpenChange:noop,onConfirm:noop}",
    ),
  )
  add2(
    "dialogs",
    "Mermaid",
    "Импорт Mermaid в холст",
    {},
    comp(
      "canvas/canvas-mermaid-dialog.tsx",
      "CanvasMermaidDialog",
      "{open:true,onOpenChange:noop,onInsert:noop,getCenter:()=>({x:0,y:0}),focusCanvas:noop}",
    ),
  )
  add2(
    "dialogs",
    "ImageCrop",
    "Обрезка картинки",
    {},
    comp("tiptap/ImageCropDialog.tsx", "ImageCropDialog", "{src:PIC,onCancel:noop,onApply:noop}"),
  )
  add2(
    "dialogs",
    "Lightbox",
    "Просмотр картинки",
    {},
    comp(
      "tiptap/ImageLightbox.tsx",
      "ImageLightbox",
      '{editor:{view:{},state:{},commands:{},on:noop,off:noop,isEditable:true},pictures:[{src:PIC,shownSrc:PIC,alt:"Горы",caption:"Горы",pos:0}],start:0,onClose:noop}',
    ),
  )
  const fakePort =
    'new Proxy({}, { get: (_, k) => k === "then" ? undefined : k === "available" ? true : k === "readConflictVersions" ? async () => ({ original: "# План выпуска\\n\\nСобрать сборку в понедельник.\\n", copy: "# План выпуска\\n\\nСобрать сборку во вторник.\\n", stamp: "s" }) : k === "list" ? async () => ({ vault: "web-vault", generation: 1, backups: [{ id: "a", createdMs: 1798300000000, bytes: 1482000, files: 42, status: "verified", expiresMs: 1799500000000, origin: "appData", deletable: true }, { id: "b", createdMs: 1797600000000, bytes: 1390000, files: 39, status: "unchecked", expiresMs: null, origin: "appData", deletable: true }] }) : String(k).startsWith("on") || String(k).startsWith("subscribe") ? () => noop : async () => null })'
  add2(
    "sync",
    "SyncConnect",
    "Синхронизация: подключение",
    {},
    comp(
      "sync/connect-wizard.tsx",
      "ConnectWizard",
      `{port:${fakePort},onConnected:noop,defaultDeviceName:"MacBook"}`,
      { host: PANEL },
    ),
  )
  add2(
    "sync",
    "SyncCompare",
    "Синхронизация: сравнение версий",
    {},
    comp(
      "sync/sync-compare-dialog.tsx",
      "SyncCompareDialog",
      `{port:${fakePort},conflict:{id:"1",originalPath:"План выпуска.md",copyPath:"План выпуска (конфликт).md",kind:"text"},onClose:noop}`,
    ),
  )
  add2(
    "sync",
    "Backup",
    "Резервные копии",
    {},
    comp("backup/backup-panel.tsx", "BackupPanel", `{vault:"web-vault",port:${fakePort}}`, {
      host: PANEL,
    }),
  )
  add2("start", "WhatsNew", "Что нового", {}, async (p) => {
    await openNote(p)
    await appImport(p, "/src/components/workspace/whats-new/whats-new-tab.tsx")
    await p.evaluate(() => window.__m.openWhatsNew())
    await p.waitForTimeout(1500)
  })
  add2("start", "Welcome", "Первый запуск", { seed: false }, async () => {})
  add2("start", "Vaults", "Управление хранилищами", {}, async (p) => {
    await openNote(p)
    await p
      .getByRole("button", { name: /Рабочая область/ })
      .first()
      .click()
    await p.waitForTimeout(500)
    await p
      .getByRole("button", { name: /Управл/ })
      .last()
      .click()
    await p.waitForTimeout(1200)
  })
  add2(
    "start",
    "Canvas",
    "Холст",
    {
      notes: { "Проект/Проект": "Заметка проекта" },
      files: {
        "amby:vmeta:workspace.json": JSON.stringify({
          profile: { id: "custom", catalogRevision: "2026-11-21" },
          enabledModules: ["amby.supernotes", "amby.canvas"],
          layout: { activePresetId: "c" },
          customPresets: [
            {
              id: "c",
              name: "Canvas",
              activeModules: ["supernotes", "canvas"],
              layout: [],
              activeBySide: { left: "files", right: null },
            },
          ],
        }),
        "amby:file:web-vault/Проект/Проект.canvas": JSON.stringify({
          nodes: [
            { id: "a", type: "text", text: "Идея", x: 0, y: 0, width: 220, height: 90 },
            { id: "b", type: "text", text: "Задача", x: 340, y: 120, width: 220, height: 90 },
          ],
          edges: [{ id: "e", fromNode: "a", toNode: "b", fromSide: "right", toSide: "left" }],
        }),
      },
    },
    async (p) => {
      await p.locator('[data-tree-item-id="web-vault/Проект/Проект.md"]').click()
      await p.waitForTimeout(1200)
      await p
        .getByRole("group", { name: "Слои" })
        .getByRole("button", { name: "Холст", exact: true })
        .click()
      await p.waitForTimeout(2500)
    },
  )
  const PH = { phone: true }
  const mnote = async (p) => {
    const n = p.getByText("План выпуска", { exact: true }).first()
    if (await n.isVisible().catch(() => false)) await n.tap()
    await p.waitForTimeout(900)
  }
  add2("android", "AndroidSettings", "Android: настройки", PH, async (p) => {
    await mnote(p)
    await p.locator('[data-mobile-action="menu"]').tap()
    await p.waitForTimeout(600)
    await p.getByRole("button", { name: "Настройки", exact: true }).last().tap()
    await p.waitForTimeout(1500)
  })
  add2("android", "AndroidSettingsLook", "Android: оформление", PH, async (p) => {
    await mnote(p)
    await p.locator('[data-mobile-action="menu"]').tap()
    await p.waitForTimeout(600)
    await p.getByRole("button", { name: "Настройки", exact: true }).last().tap()
    await p.waitForTimeout(1000)
    await p.getByText("Оформление", { exact: true }).first().tap()
    await p.waitForTimeout(1000)
  })
}
