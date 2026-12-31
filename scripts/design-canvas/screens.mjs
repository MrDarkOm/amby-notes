/** Screens reached through the interface itself. `env`: web build, desktop imitation or dev server. */
export function screens(add) {
  const act = (k) => (p) => p.locator(`[data-activity-button="${k}"]`).first().click()
  const btn = (name, p) => p.getByRole("button", { name, exact: true }).first().click()
  const note = async (p) => {
    await p.getByRole("treeitem").getByText("План выпуска", { exact: true }).click()
    await p.waitForTimeout(900)
  }
  const then =
    (...f) =>
    async (p) => {
      for (const s of f) {
        await s(p)
        await p.waitForTimeout(450)
      }
    }
  const tabs = [
    "Общие",
    "Оформление",
    "Интерфейс",
    "Редактор",
    "Сочетания клавиш",
    "Встроенные модули",
    "Плагины",
    "Синхронизация",
    "О программе",
  ]
  const settingsTab = (name) =>
    then(act("settings"), (p) =>
      p.getByRole("dialog").getByRole("tab", { name, exact: true }).click(),
    )
  add("main", "Main", "Главное окно", {}, note)
  add("main", "Empty", "Без открытой заметки", {}, async () => {})
  add(
    "main",
    "Focus",
    "Режим фокуса",
    {},
    then(note, (p) => btn("Режим фокуса", p)),
  )
  add(
    "main",
    "ReadView",
    "Режим просмотра",
    {},
    then(note, (p) => btn("Режим просмотра", p)),
  )
  add(
    "main",
    "Slash",
    "Меню «/»",
    { keepFocus: true },
    then(note, async (p) => {
      await p.locator(".ProseMirror p").first().click()
      await p.keyboard.press("End")
      await p.keyboard.press("Enter")
      await p.keyboard.type("/")
    }),
  )
  for (const [k, id, t] of [
    ["tags", "Tags", "Теги"],
    ["favorites", "Favorites", "Избранное"],
    ["databases", "Databases", "Базы данных"],
    ["archive", "Archive", "Архив"],
  ])
    add("panels", id, t, {}, then(note, act(k)))
  for (const [k, id, t] of [
    ["attachments", "Attachments", "Вложения"],
    ["history", "History", "История"],
    ["links", "Links", "Ссылки"],
    ["ai", "Ai", "AI"],
  ])
    add("panels", id, t, {}, then(note, act(k)))
  add(
    "panels",
    "Graph",
    "Граф связей",
    {},
    then(note, act("network"), (p) => p.waitForTimeout(1500)),
  )
  add("modals", "Search", "Поиск", { keepFocus: true }, then(note, act("search")))
  add(
    "modals",
    "QuickOpen",
    "Быстрое открытие",
    { keepFocus: true },
    then(note, (p) => p.keyboard.press("Meta+p")),
  )
  add("modals", "Presets", "Зоны и пресеты", {}, then(note, act("presets")))
  add("modals", "Help", "Справка", {}, then(note, act("help")))
  add("modals", "Notices", "Уведомления", {}, then(note, act("notices")))
  add(
    "modals",
    "NewItem",
    "Создание",
    {},
    then(note, (p) => btn("Создать", p)),
  )
  add(
    "modals",
    "TreeMenu",
    "Контекстное меню файла",
    { keepFocus: true },
    then(note, (p) => p.getByRole("treeitem").getByText("Идеи").click({ button: "right" })),
  )
  add(
    "modals",
    "DeleteConfirm",
    "Подтверждение удаления",
    {},
    then(
      note,
      (p) => p.getByRole("treeitem").getByText("Идеи").click({ button: "right" }),
      (p) =>
        p
          .getByRole("menuitem", { name: /Удалить|корзин/i })
          .first()
          .click(),
    ),
  )
  add(
    "modals",
    "MoreMenu",
    "Меню заметки",
    { keepFocus: true },
    then(note, (p) => btn("Другие действия", p)),
  )
  add(
    "modals",
    "TabMenu",
    "Меню вкладок",
    { keepFocus: true },
    then(note, (p) => btn("Меню вкладок", p)),
  )
  add(
    "modals",
    "IconPicker",
    "Выбор иконки",
    {},
    then(note, (p) => btn("Изменить иконку", p)),
  )
  add(
    "modals",
    "AddProperty",
    "Добавление свойства",
    { keepFocus: true },
    then(note, (p) => btn("Добавить свойство", p)),
  )
  add(
    "modals",
    "VaultPicker",
    "Выбор хранилища",
    {},
    then(note, (p) =>
      p
        .getByRole("button", { name: /Рабочая область/ })
        .first()
        .click(),
    ),
  )
  add(
    "modals",
    "TreeSort",
    "Сортировка и вид дерева",
    { keepFocus: true },
    then(note, (p) => btn("Сортировка, фильтр и вид дерева", p)),
  )
  tabs.forEach((t, i) => add("settings", "Settings" + i, "Настройки: " + t, {}, settingsTab(t)))
  add(
    "settings",
    "ThemeEditor",
    "Редактор темы",
    {},
    then(settingsTab("Оформление"), (p) =>
      p
        .getByRole("button", { name: /Новая тема|Создать тему/ })
        .first()
        .click(),
    ),
  )
  add(
    "settings",
    "PluginStore",
    "Магазин плагинов",
    {},
    then(settingsTab("Плагины"), (p) =>
      p
        .getByRole("button", { name: /Магазин|Обзор/ })
        .first()
        .click(),
    ),
  )
  const view = (name) =>
    then(
      (p) => p.getByRole("button", { name: "Table", exact: true }).click(),
      (p) => p.getByRole("menuitem", { name, exact: true }).click(),
    )
  for (const v of ["Table", "Board", "Gallery", "Chart", "List"])
    add(
      "database",
      "Db" + v,
      "База: " + v,
      { env: "desk", lights: true },
      v === "Table" ? async () => {} : view(v),
    )
  add(
    "database",
    "DbFilter",
    "База: поиск по записям",
    { env: "desk", lights: true, keepFocus: true },
    (p) => p.getByRole("button", { name: "Поиск", exact: true }).last().click(),
  )
  add(
    "database",
    "DbSettings",
    "База: настройки представления",
    { env: "desk", lights: true },
    (p) => p.getByRole("button", { name: "Настройки", exact: true }).nth(1).click(),
  )
  add(
    "database",
    "DbViewMenu",
    "База: меню представлений",
    { env: "desk", lights: true, keepFocus: true },
    (p) => p.getByRole("button", { name: "Table", exact: true }).click(),
  )
  add(
    "database",
    "DbPeek",
    "База: боковой просмотр записи",
    { env: "desk", lights: true },
    async (p) => {
      await p.getByRole("row").nth(1).hover()
      await p
        .getByRole("button", { name: /Открыть|Развернуть/ })
        .first()
        .click()
    },
  )
  add("platforms", "MacMain", "macOS: рамка окна", { env: "desk", lights: true }, async () => {})
  add(
    "platforms",
    "WinMain",
    "Windows и Linux: рамка окна",
    { env: "desk", os: "win" },
    async () => {},
  )
  add(
    "platforms",
    "WinSettings",
    "Windows и Linux: окно настроек",
    { env: "desk", os: "win" },
    act("settings"),
  )
  const D = { theme: "dark" }
  add("dark", "DarkMain", "Тёмная: главное окно", D, note)
  add("dark", "DarkSettings", "Тёмная: настройки", D, then(note, settingsTab("Оформление")))
  add("dark", "DarkSearch", "Тёмная: поиск", { ...D, keepFocus: true }, then(note, act("search")))
  add(
    "dark",
    "DarkGraph",
    "Тёмная: граф",
    D,
    then(note, act("network"), (p) => p.waitForTimeout(1500)),
  )
  const M = { phone: true }
  const m = (k) => (p) => p.locator(`[data-mobile-action="${k}"]`).tap()
  const mnote = async (p) => {
    const n = p.getByText("План выпуска", { exact: true }).first()
    if (await n.isVisible().catch(() => false)) await n.tap()
    await p.waitForTimeout(900)
  }
  add("android", "Android", "Android: редактор", M, mnote)
  add("android", "AndroidMenu", "Android: меню", M, then(mnote, m("menu")))
  add("android", "AndroidTabs", "Android: вкладки", M, then(mnote, m("tabs")))
  add("android", "AndroidCreate", "Android: создание", M, then(mnote, m("create")))
  add(
    "android",
    "AndroidSearch",
    "Android: поиск",
    { ...M, keepFocus: true },
    then(mnote, m("search")),
  )
  add(
    "android",
    "AndroidTree",
    "Android: файлы",
    M,
    then(mnote, m("menu"), (p) =>
      p.getByRole("button", { name: "Левая панель", exact: true }).tap(),
    ),
  )
  add(
    "android",
    "AndroidRight",
    "Android: правая панель",
    M,
    then(mnote, m("menu"), (p) =>
      p.getByRole("button", { name: "Правая панель", exact: true }).tap(),
    ),
  )
  // Every other section of the two side panels, reached through the section switcher.
  for (const [, button, sections] of [
    ["Left", "Левая панель", ["tags", "favorites", "databases", "archive", "creative", "daily"]],
    ["Right", "Правая панель", ["attachments", "history", "links"]],
  ])
    for (const id of sections)
      add(
        "android",
        `AndroidSec${id[0].toUpperCase()}${id.slice(1)}`,
        `Android: ${id}`,
        M,
        then(
          mnote,
          m("menu"),
          (p) => p.getByRole("button", { name: button, exact: true }).tap(),
          (p) => p.locator("[data-panel-switch]").tap(),
          (p) => p.locator(`[data-section="${id}"]`).tap({ timeout: 3000 }),
        ),
      )
  add(
    "android",
    "AndroidSwipe",
    "Android: заголовок и уведомления",
    M,
    then(mnote, (p) =>
      p
        .locator("[data-mobile-notif-island] button, button[data-mobile-notif-island]")
        .first()
        .tap(),
    ),
  )
  const left = then(mnote, m("menu"), (p) =>
    p.getByRole("button", { name: "Левая панель", exact: true }).tap(),
  )
  const vaultCard = then(left, (p) => p.locator("[data-mobile-vault]").tap())
  add("android", "AndroidWorkspace", "Android: выбор хранилища", M, vaultCard)
  add(
    "android",
    "AndroidVaults",
    "Android: управление хранилищем",
    M,
    then(vaultCard, (p) => p.locator('[data-mobile-action="manage-vaults"]').tap()),
  )
  add(
    "android",
    "AndroidRightMenu",
    "Android: меню свойств",
    M,
    then(
      mnote,
      m("menu"),
      (p) => p.getByRole("button", { name: "Правая панель", exact: true }).tap(),
      (p) => p.locator('[data-mobile-action="section-tools"]').tap(),
    ),
  )
  for (const id of ["general", "interface", "editor", "modules", "about"])
    add(
      "android",
      `AndroidSettings${id[0].toUpperCase()}${id.slice(1)}`,
      `Android: настройки, ${id}`,
      M,
      then(
        mnote,
        m("menu"),
        async (p) => {
          await p.waitForTimeout(600)
          await p.getByRole("button", { name: "Настройки", exact: true }).last().tap()
          await p.waitForTimeout(1200)
        },
        (p) => p.locator(`[data-mobile-settings-item="${id}"]`).tap(),
      ),
    )
  add("android", "AndroidDark", "Android: тёмная тема", { ...M, theme: "dark" }, mnote)
  add("system", "DesignSystem", "Дизайн-система", { env: "dev", h: 8000 }, async (p) => {
    await p.goto("/?ambyView=design-reference")
    await p.waitForTimeout(3000)
  })
}
