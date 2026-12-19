/* Amby Notes Mobile Prototype — clickable Android phone prototype (new navigation).
 * Zero network requests, zero build step, pure offline JS. */
;(function () {
  "use strict"

  const ICONS = window.AMBY_ICONS || {}

  function icon(name, cls = "") {
    const inner = ICONS[name] || ""
    return `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`
  }

  function esc(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
  }

  // ── Prototype Data ────────────────────────────────────────────────────────
  const FRAMES = [
    { id: "first-launch", num: "01", label: "Первый запуск" },
    { id: "files", num: "02", label: "Файлы" },
    { id: "note", num: "03", label: "Заметка: чтение и правка" },
    { id: "panel-left", num: "04", label: "Левая панель" },
    { id: "panel-right", num: "05", label: "Правая панель" },
    { id: "search", num: "06", label: "Поиск" },
    { id: "conflict", num: "07", label: "Конфликт версий" },
    { id: "sync-status", num: "08", label: "Состояние и уведомления" },
    { id: "settings", num: "09", label: "Настройки" },
    { id: "sync-settings", num: "10", label: "Синхронизация (настройки)" },
    { id: "database", num: "А", label: "База данных (просмотр)" },
    { id: "graph", num: "Б", label: "Граф (полный экран)" },
    { id: "desktop-only", num: "В", label: "Только на компьютере" },
  ]

  const SECTION_META = {
    files: { id: "files", label: "Файлы", icon: "folder" },
    tags: { id: "tags", label: "Теги", icon: "hash" },
    favorites: { id: "favorites", label: "Избранное", icon: "star" },
    databases: { id: "databases", label: "Базы данных", icon: "table-2" },
    archive: { id: "archive", label: "Архив", icon: "archive" },
    graph: { id: "graph", label: "Граф", icon: "share-2" },
    properties: { id: "properties", label: "Свойства", icon: "sliders-horizontal" },
    links: { id: "links", label: "Ссылки", icon: "link-2" },
    attachments: { id: "attachments", label: "Вложения", icon: "paperclip" },
    history: { id: "history", label: "История", icon: "clock-arrow-left" },
  }

  const FILE_TREE = [
    {
      id: "dir-inbox",
      type: "folder",
      name: "Входящие",
      createdAt: 10,
      modifiedAt: 95,
      manualOrder: 1,
      children: [
        {
          id: "file-inbox-1",
          type: "file",
          fileKind: "note",
          name: "Идея офлайн-поиска",
          noteId: "inbox-idea",
          createdAt: 85,
          modifiedAt: 88,
          manualOrder: 1,
        },
        {
          id: "file-inbox-2",
          type: "file",
          fileKind: "sketch",
          name: "Набросок навигации",
          action: "open-desktop-only",
          badge: "Набросок",
          createdAt: 92,
          modifiedAt: 95,
          manualOrder: 2,
        },
      ],
    },
    {
      id: "dir-projects",
      type: "folder",
      name: "Проекты",
      createdAt: 20,
      modifiedAt: 100,
      manualOrder: 2,
      children: [
        {
          id: "dir-android",
          type: "folder",
          name: "Android",
          createdAt: 25,
          modifiedAt: 100,
          manualOrder: 1,
          children: [
            {
              id: "file-plan",
              type: "file",
              fileKind: "note",
              name: "План релиза 0.1.11",
              noteId: "plan-0111",
              createdAt: 70,
              modifiedAt: 100,
              manualOrder: 1,
            },
            {
              id: "file-offline",
              type: "file",
              fileKind: "note",
              name: "Чек-лист офлайн-режима",
              noteId: "offline-checklist",
              createdAt: 60,
              modifiedAt: 80,
              manualOrder: 2,
            },
            {
              id: "file-db",
              type: "file",
              fileKind: "database",
              name: "Задачи релиза",
              action: "open-database",
              badge: "База",
              createdAt: 50,
              modifiedAt: 75,
              manualOrder: 3,
            },
            {
              id: "file-canvas",
              type: "file",
              fileKind: "canvas",
              name: "Карта архитектуры",
              action: "open-desktop-only",
              badge: "Холст",
              createdAt: 40,
              modifiedAt: 65,
              manualOrder: 4,
            },
          ],
        },
        {
          id: "dir-web",
          type: "folder",
          name: "Веб",
          createdAt: 15,
          modifiedAt: 55,
          manualOrder: 2,
          children: [
            {
              id: "file-docs",
              type: "file",
              fileKind: "note",
              name: "Документация синхронизации",
              noteId: "sync-docs",
              createdAt: 30,
              modifiedAt: 55,
              manualOrder: 1,
            },
          ],
        },
      ],
    },
    {
      id: "dir-journal",
      type: "folder",
      name: "Дневник",
      createdAt: 35,
      modifiedAt: 96,
      manualOrder: 3,
      children: [
        {
          id: "file-daily-17",
          type: "file",
          fileKind: "note",
          name: "17 декабря 2026",
          noteId: "daily-16",
          createdAt: 96,
          modifiedAt: 96,
          manualOrder: 1,
        },
        {
          id: "file-daily-16",
          type: "file",
          fileKind: "note",
          name: "16 декабря 2026",
          noteId: "daily-15",
          createdAt: 80,
          modifiedAt: 82,
          manualOrder: 2,
        },
      ],
    },
    {
      id: "dir-personal",
      type: "folder",
      name: "Личное",
      createdAt: 12,
      modifiedAt: 45,
      manualOrder: 4,
      children: [
        {
          id: "file-reading",
          type: "file",
          fileKind: "note",
          name: "Список чтения",
          noteId: "reading-list",
          createdAt: 22,
          modifiedAt: 45,
          manualOrder: 1,
        },
      ],
    },
    {
      id: "dir-archive",
      type: "folder",
      name: "Архив",
      createdAt: 5,
      modifiedAt: 20,
      manualOrder: 5,
      children: [
        {
          id: "file-0110",
          type: "file",
          fileKind: "note",
          name: "Релиз 0.1.10",
          noteId: "release-0110",
          createdAt: 10,
          modifiedAt: 20,
          manualOrder: 1,
        },
      ],
    },
  ]

  const TAGS_DATA = [
    { name: "android", count: 4 },
    { name: "релиз", count: 3 },
    { name: "дизайн", count: 2 },
    { name: "день", count: 2 },
    { name: "офлайн", count: 1 },
  ]

  const DATABASES_LIST = [
    { id: "db-release", title: "Задачи релиза", folder: "Проекты / Android", rows: 12 },
    { id: "db-reading", title: "Книги и статьи", folder: "Личное", rows: 28 },
    { id: "db-bugs", title: "Ошибки бета-версии", folder: "Проекты / Android", rows: 7 },
  ]

  const ARCHIVE_NOTES = [
    { id: "arch-0110", title: "Релиз 0.1.10", archivedAt: "12 ноября 2026", noteId: "plan-0111" },
    {
      id: "arch-nav-v1",
      title: "Черновик нижней панели v1",
      archivedAt: "3 ноября 2026",
      noteId: "offline-checklist",
    },
    {
      id: "arch-sync-old",
      title: "Старый протокол синка",
      archivedAt: "19 октября 2026",
      noteId: "plan-0111",
    },
  ]

  const NOTE_HISTORY = [
    { id: "v4", time: "Сегодня, 14:20", event: "Текущая версия", current: true },
    { id: "v3", time: "Сегодня, 11:04", event: "Перед синхронизацией" },
    { id: "v2", time: "Вчера, 19:12", event: "Автосохранение" },
    { id: "v1", time: "15 декабря, 16:40", event: "Создание заметки" },
  ]

  const TREE_SORT_OPTIONS = [
    { id: "name-asc", label: "Имя: А → Я" },
    { id: "name-desc", label: "Имя: Я → А" },
    { id: "created-desc", label: "Создание: новые → старые" },
    { id: "created-asc", label: "Создание: старые → новые" },
    { id: "modified-desc", label: "Изменение: новые → старые" },
    { id: "modified-asc", label: "Изменение: старые → новые" },
    { id: "custom", label: "Произвольная сортировка" },
  ]

  const FILE_TYPE_FILTERS = [
    { id: "note", label: "Заметки" },
    { id: "database", label: "Базы данных" },
    { id: "canvas", label: "Холсты" },
    { id: "sketch", label: "Наброски" },
  ]

  function countTree(nodes) {
    let files = 0
    let folders = 0
    for (const n of nodes) {
      if (n.type === "folder") {
        folders += 1
        if (n.children) {
          const sub = countTree(n.children)
          files += sub.files
          folders += sub.folders
        }
      } else {
        files += 1
      }
    }
    return { files, folders }
  }

  function pluralRu(n, one, few, many) {
    const mod10 = n % 10
    const mod100 = n % 100
    if (mod10 === 1 && mod100 !== 11) return `${n} ${one}`
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} ${few}`
    return `${n} ${many}`
  }

  function vaultCountsText() {
    const c = countTree(FILE_TREE)
    return `${pluralRu(c.files, "файл", "файла", "файлов")}, ${pluralRu(c.folders, "папка", "папки", "папок")}`
  }

  const NOTES = {
    "plan-0111": {
      id: "plan-0111",
      title: "План релиза 0.1.11",
      folder: "Проекты / Android",
      updated: "Сегодня, 14:20",
      favorite: true,
      pinned: true,
      tags: ["#релиз", "#android"],
      headings: ["План релиза 0.1.11", "Навигация и панели", "Вложения и офлайн-проверка"],
      paragraphs: [
        "Мобильная версия работает как полноценное устройство: заметки хранятся локально в хранилище приложения и открываются без сети.",
        "Связанная заметка: [[Чек-лист офлайн-режима]] — проверьте перед сборкой APK.",
        "При прокрутке курсор не ставится. Нажмите на абзац, чтобы начать правку — активная строка останется над клавиатурой.",
        "Островок навигации внизу скрывается при прокрутке заметки вниз и возвращается при прокрутке вверх или нажатии на заголовок.",
        "Боковые панели открываются свайпом от левого или правого края. Внизу каждой панели расположена кнопка выбора раздела: нажмите, чтобы открыть список, или удерживайте пункт списка, чтобы перенести его в другую панель.",
        "Все локальные правки записываются атомарно. При одновременном изменении на компьютере и телефоне обе версии сохраняются до разбора конфликта.",
      ],
      attachments: [
        { id: "img1", kind: "image", name: "Схема навигации.png", size: "420 КБ", state: "ready" },
        { id: "pdf1", kind: "file", name: "Отчёт замеров W5.pdf", size: "2,4 МБ", state: "remote" },
        { id: "doc1", kind: "file", name: "Старый макет.pdf", size: "—", state: "missing" },
      ],
    },
    "offline-checklist": {
      id: "offline-checklist",
      title: "Чек-лист офлайн-режима",
      folder: "Проекты / Android",
      updated: "Вчера, 19:05",
      favorite: true,
      pinned: false,
      tags: ["#android"],
      headings: ["Чек-лист офлайн-режима", "Правила вложений"],
      paragraphs: [
        "1. Создание нового хранилища работает без подключения к интернету.",
        "2. Изображения загружаются автоматически, остальные вложения — по нажатию.",
        "3. Незагруженный файл визуально отличается от отсутствующего.",
        "4. После восстановления сети ожидающие правки отправляются автоматически без потери локальных черновиков.",
      ],
      attachments: [],
    },
    "daily-16": {
      id: "daily-16",
      title: "17 декабря 2026",
      folder: "Дневник",
      updated: "Сегодня, 09:15",
      favorite: false,
      pinned: true,
      tags: ["#день"],
      headings: ["17 декабря 2026", "Задачи на день"],
      paragraphs: [
        "Проверить новую навигацию: плавающий островок, кнопки Назад/Вперёд в шапке и свайп боковых панелей.",
        "Проверить «Назад»: клавиатура → лист → панель → история экранов.",
        "Проверить перенос раздела между левой и правой панелью долгим нажатием.",
      ],
      attachments: [],
    },
    "inbox-idea": {
      id: "inbox-idea",
      title: "Идея офлайн-поиска",
      folder: "Входящие",
      updated: "Вчера, 16:40",
      favorite: false,
      pinned: false,
      tags: ["#офлайн", "#android"],
      headings: ["Идея офлайн-поиска"],
      paragraphs: [
        "Локальный полнотекстовый индекс SQLite FTS5 обновляется инкрементально после каждого сохранения заметки.",
        "Подсветка совпадений работает без сети и фильтруется по папкам и тегам.",
      ],
      attachments: [],
    },
    "sync-docs": {
      id: "sync-docs",
      title: "Документация синхронизации",
      folder: "Проекты / Веб",
      updated: "14 дек, 11:20",
      favorite: false,
      pinned: false,
      tags: ["#релиз"],
      headings: ["Документация синхронизации", "Конфликты"],
      paragraphs: [
        "Каждое устройство хранит полную копию хранилища. Обмен идёт поверх зашифрованных снимков.",
        "При расхождении версий обе копии остаются в хранилище до явного выбора пользователя.",
      ],
      attachments: [],
    },
    "daily-15": {
      id: "daily-15",
      title: "16 декабря 2026",
      folder: "Дневник",
      updated: "16 дек, 21:10",
      favorite: false,
      pinned: false,
      tags: ["#день"],
      headings: ["16 декабря 2026"],
      paragraphs: [
        "Собрали первую проверку плавающей шапки и боковых панелей на экране 360 px.",
        "Проверили тёмную тему и контрастность уведомлений.",
      ],
      attachments: [],
    },
    "reading-list": {
      id: "reading-list",
      title: "Список чтения",
      folder: "Личное",
      updated: "12 дек, 18:05",
      favorite: false,
      pinned: false,
      tags: ["#дизайн"],
      headings: ["Список чтения"],
      paragraphs: [
        "Заметки по локальным базам знаний, спокойным анимациям и тактильной навигации на Android.",
        "Проверить паттерны горизонтальной полосы вкладок и переключения без лишнего шума.",
      ],
      attachments: [],
    },
    "release-0110": {
      id: "release-0110",
      title: "Релиз 0.1.10",
      folder: "Архив",
      updated: "02 дек, 15:30",
      favorite: false,
      pinned: false,
      tags: ["#релиз"],
      headings: ["Релиз 0.1.10"],
      paragraphs: [
        "Архивная заметка с итогами предыдущего выпуска. Все ключевые задачи перенесены в 0.1.11.",
      ],
      attachments: [],
    },
  }

  const DEFAULT_TABS_3 = ["plan-0111", "offline-checklist", "daily-16"]
  const DEFAULT_TABS_8 = [
    "plan-0111",
    "offline-checklist",
    "daily-16",
    "inbox-idea",
    "sync-docs",
    "daily-15",
    "reading-list",
    "release-0110",
  ]

  const DATABASE_RECORDS = [
    {
      id: "plan-0111",
      title: "План релиза 0.1.11",
      status: "В работе",
      priority: "Высокий",
      date: "17 дек",
    },
    {
      id: "offline-checklist",
      title: "Чек-лист офлайн-режима",
      status: "Готово",
      priority: "Высокий",
      date: "15 дек",
    },
    {
      id: "daily-16",
      title: "Прототип Android A1",
      status: "На проверке",
      priority: "Средний",
      date: "17 дек",
    },
  ]

  // ── Application State ─────────────────────────────────────────────────────
  const state = {
    theme: "light",
    width: 390,
    textSize: "normal", // normal | large | xlarge
    mode: "normal", // normal | empty | offline | pending | save-failed | conflict
    startScreen: "last-note", // last-note | files
    screen: "note", // default start screen opens the last note
    historyBack: [],
    historyForward: [],
    firstLaunchStep: "choose", // choose | server | signin
    serverChoice: "amby",
    folderPath: ["Хранилище", "Проекты", "Android"],
    pathExpanded: false,
    openTabs: [...DEFAULT_TABS_3],
    tabChipMenu: null, // null | { noteId }
    currentNoteId: "plan-0111",
    editing: false,
    editingTitle: false,
    newNoteCounter: 0,
    readingMode: false,
    sourceMode: false,
    activeParaIndex: 2,
    noteHistory: {}, // { [noteId]: { undo: Snap[], redo: Snap[] } }
    islandHidden: false,
    searchQuery: "офлайн",
    searchFilter: "all", // all | folder | tag
    dbView: "list", // list | cards
    desktopOnlyItem: {
      kind: "Холст",
      title: "Карта архитектуры",
      link: "amby://vault/Проекты/Карта-архитектуры.canvas",
    },
    copiedLink: false,
    // Side panels
    openPanel: null, // null | "left" | "right"
    leftSections: ["files", "tags", "favorites", "databases", "archive", "graph"],
    rightSections: ["properties", "links", "attachments", "history"],
    activeLeftSection: "files",
    activeRightSection: "properties",
    sectionListOpen: false,
    sectionMenu: null, // null | { sectionId, side }
    expandedFolders: {
      "dir-inbox": true,
      "dir-projects": true,
      "dir-android": true,
      "dir-journal": true,
    },
    filesSort: "name-asc", // name-asc | name-desc | created-desc | created-asc | modified-desc | modified-asc | custom
    filesTypeFilter: { note: true, database: true, canvas: true, sketch: true },
    autoRevealFile: true,
    tagsSort: "count", // name | count
    linksTab: "outgoing", // outgoing | incoming
    sectionSearch: {}, // { [sectionId]: string }
    // Overlays (Back priority: keyboard -> dialog -> sectionMenu -> sectionList -> sheet -> panel -> screen history)
    sheet: null, // null | { type, tab?, title? }
    dialog: null, // null | { title, desc, confirmLabel, destructive, onConfirm }
    syncConfigured: true,
    conflicts: [],
    activeConflictId: null,
    conflictReview: false,
    syncPaused: false,
    syncQuotaWarn: false,
    settingsSection: "root", // root | general | appearance | interface | editor | modules | plugins | sync | about
    settingsQuery: "",
    settingsThemeMode: "light", // system | light | dark
    settingsAppIcon: "default", // default | writer | minimal | reading
    settingsUiScale: 100, // 80..130 %
    settingsEditorFontPx: 17, // 13..24 px
    settingsFontFamily: "sans", // system | sans | serif | mono
    settingsLineHeight: 1.5, // 1.3..1.9
    settingsShowExt: false,
    settingsAutoHideIslands: true,
    settingsAutoList: true,
    settingsSpellcheck: true,
    settingsDefaultRead: false,
    settingsModDaily: true,
    settingsModTemplates: true,
    settingsModGraph: true,
    settingsModDatabases: true,
    settingsDebugLog: false,
    settingsKbTools: [
      { id: "undo", label: "Отмена", icon: "undo-2", enabled: true },
      { id: "bold", label: "Жирный", icon: "bold", enabled: true },
      { id: "list", label: "Список", icon: "list", enabled: true },
      { id: "task", label: "Задача", icon: "list-todo", enabled: true },
      { id: "link", label: "Ссылка", icon: "link-2", enabled: true },
      { id: "photo", label: "Фото", icon: "image-plus", enabled: true },
      { id: "heading", label: "Заголовок", icon: "heading-2", enabled: true },
      { id: "slash", label: "Вставка (/)", icon: "plus", enabled: true },
      { id: "indent", label: "Отступ", icon: "list-indent-increase", enabled: true },
      { id: "redo", label: "Повтор", icon: "redo-2", enabled: true },
    ],
    activeVaultId: "amby",
    tabsOverviewOpen: false,
    tabsMenuOpen: false,
    lastClosedTab: null,
    vaults: [
      { id: "amby", name: "Amby", location: "Память приложения", meta: null },
      { id: "work", name: "Работа", location: "Папка /Documents/Work", meta: "14 заметок · 4 папки" },
    ],
    stagingFiles: [
      {
        id: "stg-1",
        name: "План релиза 0.1.11.md",
        origin: "Проекты / Android",
        recoveredAt: "вчера, 22:14",
        preview: "Проверить восстановление черновиков и поведение системных полос в тёмной теме…",
      },
    ],
    toast: null,
    lastFocusSelector: null,
  }

  const INITIAL_CONFLICTS = [
    {
      id: "c-plan",
      noteId: "plan-0111",
      title: "План релиза 0.1.11",
      blocks: [
        {
          id: "b1",
          mine: "Захват (+) создаёт новую заметку в папке «Входящие».",
          other: "Захват (+) добавляет строку в дневную заметку и помечает временем.",
          choice: "mine",
        },
        {
          id: "b2",
          mine: "Изображения загружаются автоматически, остальные файлы — при открытии.",
          other: "Изображения загружаются автоматически; файлы больше 5 МБ — при открытии.",
          choice: null,
        },
      ],
    },
    {
      id: "c-offline",
      noteId: "offline-checklist",
      title: "Чек-лист офлайн-режима",
      blocks: [
        {
          id: "c2-b1",
          mine: "Изображения загружаются автоматически, остальные вложения — по нажатию.",
          other: "Все вложения загружаются по Wi-Fi, в мобильной сети — по нажатию.",
          choice: null,
        },
      ],
    },
  ]

  function cloneConflict(c) {
    return { ...c, blocks: c.blocks.map((b) => ({ ...b })) }
  }

  function setConflictCount(n) {
    const count = Math.max(0, Math.min(2, Number(n) || 0))
    state.conflicts = INITIAL_CONFLICTS.slice(0, count).map(cloneConflict)
    if (count === 0) {
      state.activeConflictId = null
      if (state.mode === "conflict") state.mode = "normal"
      if (state.sheet?.type === "conflicts-list") state.sheet = null
    } else if (
      state.activeConflictId &&
      !state.conflicts.some((c) => c.id === state.activeConflictId)
    ) {
      state.activeConflictId = state.conflicts[0].id
    }
  }

  function getActiveConflict() {
    if (state.activeConflictId) {
      const found = state.conflicts.find((c) => c.id === state.activeConflictId)
      if (found) return found
    }
    if (state.conflicts.length > 0) {
      state.activeConflictId = state.conflicts[0].id
      return state.conflicts[0]
    }
    return cloneConflict(INITIAL_CONFLICTS[0])
  }

  function prefersReducedMotion() {
    return Boolean(
      window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    )
  }

  // ── Tabs Management ──────────────────────────────────────────────────────
  const leavingTabs = new Set()

  function ensureTab(noteId) {
    if (!noteId || !NOTES[noteId]) return
    if (!state.openTabs.includes(noteId)) {
      state.openTabs = [...state.openTabs, noteId]
    }
  }

  function setTabsPreset(count) {
    leavingTabs.clear()
    state.tabChipMenu = null
    if (count === 1) {
      const keep = NOTES[state.currentNoteId] ? state.currentNoteId : "plan-0111"
      state.openTabs = [keep]
      state.currentNoteId = keep
    } else if (count === 8) {
      state.openTabs = [...DEFAULT_TABS_8]
      if (!state.openTabs.includes(state.currentNoteId)) {
        state.currentNoteId = DEFAULT_TABS_8[0]
      }
    } else {
      state.openTabs = [...DEFAULT_TABS_3]
      if (!state.openTabs.includes(state.currentNoteId)) {
        state.currentNoteId = DEFAULT_TABS_3[0]
      }
    }
    if (state.openTabs.length < 2 && state.sheet?.type === "tabs-list") {
      closeSheet()
      return
    }
    render()
  }

  let lastEditCoalesce = { key: null, at: 0 }
  let pendingCaret = null // null | { paraIndex, offset } | { start, end }
  let lastBodySelection = { start: { paraIndex: 0, offset: 0 }, end: { paraIndex: 0, offset: 0 } }
  let bodyTapTrack = null
  let lastBodyTapMoved = false
  let lastBodyTapAt = 0
  let lastNoteScrollAt = 0

  function resolveWikilinkTarget(targetLabel) {
    if (targetLabel) {
      const match = Object.values(NOTES).find((n) => n.title === targetLabel)
      if (match) return match.id
    }
    return "offline-checklist"
  }

  function getCaretFromPoint(x, y) {
    if (typeof document.caretPositionFromPoint === "function") {
      const pos = document.caretPositionFromPoint(x, y)
      if (pos && pos.offsetNode) {
        return { node: pos.offsetNode, offset: pos.offset }
      }
    }
    if (typeof document.caretRangeFromPoint === "function") {
      const range = document.caretRangeFromPoint(x, y)
      if (range && range.startContainer) {
        return { node: range.startContainer, offset: range.startOffset }
      }
    }
    return null
  }

  function getBodyBlocks(editorEl) {
    if (!editorEl) return []
    return Array.from(editorEl.children).filter((el) => el.nodeType === 1)
  }

  function domPointToLogical(editorEl, node, offset) {
    const blocks = getBodyBlocks(editorEl)
    if (blocks.length === 0) return { paraIndex: 0, offset: 0 }
    if (node === editorEl) {
      const idx = Math.max(0, Math.min(offset, blocks.length - 1))
      return {
        paraIndex: idx,
        offset: offset >= blocks.length ? (blocks[idx].textContent || "").length : 0,
      }
    }
    let cur = node
    while (cur && cur.parentNode !== editorEl) {
      cur = cur.parentNode
    }
    const paraIndex = cur ? blocks.indexOf(cur) : -1
    if (paraIndex < 0) return null
    const paraEl = blocks[paraIndex]
    try {
      const range = document.createRange()
      range.setStart(paraEl, 0)
      range.setEnd(node, offset)
      return { paraIndex, offset: range.toString().length }
    } catch {
      return { paraIndex, offset: (paraEl.textContent || "").length }
    }
  }

  function getPointCaretInBody(editorEl, clientX, clientY) {
    const blocks = getBodyBlocks(editorEl)
    if (blocks.length === 0) return { paraIndex: 0, offset: 0 }
    const pt = getCaretFromPoint(clientX, clientY)
    if (pt && editorEl.contains(pt.node)) {
      const logical = domPointToLogical(editorEl, pt.node, pt.offset)
      if (logical) return logical
    }
    // Fallback when tapping in gaps or empty space below the last paragraph
    let bestIdx = blocks.length - 1
    for (let i = 0; i < blocks.length; i += 1) {
      const r = blocks[i].getBoundingClientRect()
      if (clientY <= r.bottom + 6) {
        bestIdx = i
        break
      }
    }
    const targetRect = blocks[bestIdx].getBoundingClientRect()
    const atStart = clientX < targetRect.left + 8
    return {
      paraIndex: bestIdx,
      offset: atStart ? 0 : (blocks[bestIdx].textContent || "").length,
    }
  }

  function getBodySelection(editorEl) {
    if (!editorEl) return null
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0) return null
    const range = sel.getRangeAt(0)
    if (!editorEl.contains(range.startContainer) || !editorEl.contains(range.endContainer))
      return null
    const start = domPointToLogical(editorEl, range.startContainer, range.startOffset)
    const end = domPointToLogical(editorEl, range.endContainer, range.endOffset)
    if (!start || !end) return null
    return { start, end, collapsed: range.collapsed, text: range.toString() }
  }

  function resolveLogicalPointInBlock(paraEl, charOffset) {
    const walker = document.createTreeWalker(paraEl, NodeFilter.SHOW_TEXT)
    let remaining = Math.max(0, charOffset)
    let lastTextNode = null
    let cur
    while ((cur = walker.nextNode())) {
      lastTextNode = cur
      const len = cur.nodeValue.length
      if (remaining <= len) {
        return { node: cur, offset: remaining }
      }
      remaining -= len
    }
    if (lastTextNode) {
      return { node: lastTextNode, offset: lastTextNode.nodeValue.length }
    }
    return { node: paraEl, offset: 0 }
  }

  function setSelectionInBody(editorEl, startPos, endPos = startPos) {
    if (!editorEl) return false
    const blocks = getBodyBlocks(editorEl)
    if (blocks.length === 0) return false
    const sIdx = Math.max(0, Math.min(startPos.paraIndex, blocks.length - 1))
    const eIdx = Math.max(0, Math.min(endPos.paraIndex, blocks.length - 1))
    const s = resolveLogicalPointInBlock(blocks[sIdx], startPos.offset)
    const e = resolveLogicalPointInBlock(blocks[eIdx], endPos.offset)
    const range = document.createRange()
    range.setStart(s.node, s.offset)
    range.setEnd(e.node, e.offset)
    const sel = window.getSelection()
    if (!sel) return false
    sel.removeAllRanges()
    sel.addRange(range)
    return true
  }

  function scrollCaretIntoView(editorEl) {
    const scroller = document.getElementById("note-scroll")
    if (!scroller || !editorEl) return
    const sel = window.getSelection()
    let caretRect = null
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0)
      if (editorEl.contains(range.startContainer)) {
        const rects = range.getClientRects()
        if (rects.length > 0 && rects[0].height > 0) {
          caretRect = rects[0]
        } else {
          const br = range.getBoundingClientRect()
          if (br && br.height > 0) {
            caretRect = br
          } else {
            const blocks = getBodyBlocks(editorEl)
            const logical = domPointToLogical(editorEl, range.startContainer, range.startOffset)
            if (logical && blocks[logical.paraIndex]) {
              caretRect = blocks[logical.paraIndex].getBoundingClientRect()
            }
          }
        }
      }
    }
    if (!caretRect) return
    const scrollerRect = scroller.getBoundingClientRect()
    const topSafe = scrollerRect.top + (scroller.classList.contains("has-tab-strip") ? 108 : 68)
    const bottomSafe = scrollerRect.bottom - 16
    if (caretRect.bottom > bottomSafe) {
      scroller.scrollTop += caretRect.bottom - bottomSafe
    } else if (caretRect.top < topSafe) {
      scroller.scrollTop -= topSafe - caretRect.top
    }
  }

  function serializeParagraphEl(el) {
    let out = ""
    for (const child of el.childNodes) {
      if (child.nodeType === 3) {
        out += child.nodeValue
      } else if (child.nodeType === 1) {
        if (child.classList?.contains("note-link")) {
          const txt = child.textContent || ""
          if (txt) out += `[[${txt}]]`
        } else if (child.tagName === "BR") {
          // Ignore browser filler <br> in empty paragraphs
        } else {
          out += serializeParagraphEl(child)
        }
      }
    }
    return out
  }

  function extractParagraphsFromEditor(editorEl) {
    const paras = []
    for (const child of editorEl.childNodes) {
      if (child.nodeType === 1) {
        paras.push(serializeParagraphEl(child))
      } else if (child.nodeType === 3 && child.nodeValue) {
        paras.push(child.nodeValue)
      }
    }
    return paras.length > 0 ? paras : [""]
  }

  function updateToolbarHistoryButtons(noteId = state.currentNoteId) {
    const hist = getNoteHistory(noteId)
    const fUndo = document.getElementById("btn-format-undo")
    const fRedo = document.getElementById("btn-format-redo")
    if (fUndo) fUndo.disabled = hist.undo.length === 0
    if (fRedo) fRedo.disabled = hist.redo.length === 0
  }

  function syncBodyEditorToNote(editorEl, note, opts = {}) {
    if (!editorEl || !note) return
    recordNoteEdit(note.id, opts)
    note.paragraphs = extractParagraphsFromEditor(editorEl)
    const blocks = getBodyBlocks(editorEl)
    const isSingleEmpty = blocks.length === 1 && !note.paragraphs[0]
    blocks.forEach((b, idx) => {
      b.dataset.paraIndex = String(idx)
      const emptyPlaceholder = isSingleEmpty && idx === 0
      b.classList.toggle("is-empty", emptyPlaceholder)
      if (emptyPlaceholder) b.dataset.placeholder = "Нажмите, чтобы начать писать…"
      else b.removeAttribute("data-placeholder")
    })
    const selInfo = getBodySelection(editorEl)
    if (selInfo) {
      lastBodySelection = { start: selInfo.start, end: selInfo.end }
      state.activeParaIndex = selInfo.start.paraIndex
    }
    updateToolbarHistoryButtons(note.id)
  }

  function insertTextAtBodyCaret(text, opts = {}) {
    const note = NOTES[state.currentNoteId]
    const editorEl = document.getElementById("note-body-editor")
    if (!note || !editorEl) return
    if (!getBodySelection(editorEl)) {
      editorEl.focus({ preventScroll: true })
      setSelectionInBody(editorEl, lastBodySelection.start, lastBodySelection.end)
    }
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0) return
    const range = sel.getRangeAt(0)
    if (!editorEl.contains(range.startContainer)) return
    recordNoteEdit(note.id, opts)
    range.deleteContents()
    const textNode = document.createTextNode(text)
    range.insertNode(textNode)
    range.setStartAfter(textNode)
    range.collapse(true)
    sel.removeAllRanges()
    sel.addRange(range)
    note.paragraphs = extractParagraphsFromEditor(editorEl)
    const blocks = getBodyBlocks(editorEl)
    blocks.forEach((b, idx) => {
      b.dataset.paraIndex = String(idx)
      b.classList.remove("is-empty")
      b.removeAttribute("data-placeholder")
    })
    const nextSel = getBodySelection(editorEl)
    if (nextSel) {
      lastBodySelection = { start: nextSel.start, end: nextSel.end }
      state.activeParaIndex = nextSel.start.paraIndex
    }
    updateToolbarHistoryButtons(note.id)
    scrollCaretIntoView(editorEl)
  }

  function getNoteHistory(noteId = state.currentNoteId) {
    const id = noteId || state.currentNoteId
    if (!state.noteHistory[id]) {
      state.noteHistory[id] = { undo: [], redo: [] }
    }
    return state.noteHistory[id]
  }

  function snapshotNote(note) {
    return {
      title: note.title,
      paragraphs: [...note.paragraphs],
      caret: lastBodySelection?.start
        ? { paraIndex: lastBodySelection.start.paraIndex, offset: lastBodySelection.start.offset }
        : { paraIndex: state.activeParaIndex || 0, offset: 0 },
    }
  }

  function applyNoteSnapshot(note, snap) {
    note.title = snap.title
    note.paragraphs = [...snap.paragraphs]
    if (snap.caret) {
      const pIdx = Math.max(
        0,
        Math.min(snap.caret.paraIndex, Math.max(0, note.paragraphs.length - 1)),
      )
      state.activeParaIndex = pIdx
      pendingCaret = { paraIndex: pIdx, offset: snap.caret.offset }
    } else if (state.activeParaIndex >= note.paragraphs.length) {
      state.activeParaIndex = Math.max(0, note.paragraphs.length - 1)
    }
  }

  function recordNoteEdit(noteId = state.currentNoteId, opts = {}) {
    const note = NOTES[noteId]
    if (!note) return
    const hist = getNoteHistory(noteId)
    const now = Date.now()
    const key = opts.coalesceKey || null
    if (
      key &&
      lastEditCoalesce.key === `${noteId}:${key}` &&
      now - lastEditCoalesce.at < 500 &&
      hist.undo.length > 0
    ) {
      lastEditCoalesce.at = now
      hist.redo = []
      return
    }
    hist.undo.push(snapshotNote(note))
    if (hist.undo.length > 50) hist.undo.shift()
    hist.redo = []
    lastEditCoalesce = key ? { key: `${noteId}:${key}`, at: now } : { key: null, at: 0 }
  }

  function performNoteUndo() {
    const note = NOTES[state.currentNoteId]
    if (!note) return
    const hist = getNoteHistory(note.id)
    if (hist.undo.length === 0) return
    lastEditCoalesce = { key: null, at: 0 }
    hist.redo.push(snapshotNote(note))
    applyNoteSnapshot(note, hist.undo.pop())
    render()
    showToast("Изменение отменено")
  }

  function performNoteRedo() {
    const note = NOTES[state.currentNoteId]
    if (!note) return
    const hist = getNoteHistory(note.id)
    if (hist.redo.length === 0) return
    lastEditCoalesce = { key: null, at: 0 }
    hist.undo.push(snapshotNote(note))
    applyNoteSnapshot(note, hist.redo.pop())
    render()
    showToast("Изменение возвращено")
  }

  function applyFormatAction(fmt) {
    const note = NOTES[state.currentNoteId]
    if (!note) return
    const editorEl = document.getElementById("note-body-editor")
    const selInfo = (editorEl && getBodySelection(editorEl)) || lastBodySelection
    const idx = Math.max(
      0,
      Math.min(
        selInfo?.start?.paraIndex ?? state.activeParaIndex,
        Math.max(0, note.paragraphs.length - 1),
      ),
    )
    const caretOffset = selInfo?.start?.offset ?? (note.paragraphs[idx] || "").length

    if (fmt === "bold") {
      if (selInfo && !selInfo.collapsed && selInfo.text) {
        insertTextAtBodyCaret(`**${selInfo.text}**`)
        showToast("Форматирование применено")
        return
      }
      const snippet = note.paragraphs[idx] ? "**важно**" : "**жирный**"
      insertTextAtBodyCaret(snippet)
      showToast("Форматирование применено")
      return
    }
    if (fmt === "photo") {
      insertTextAtBodyCaret("![Фото](photo.jpg)")
      showToast("Форматирование применено")
      return
    }

    const current = note.paragraphs[idx] || ""
    recordNoteEdit(note.id)
    let nextOffset = caretOffset
    switch (fmt) {
      case "list":
        if (!current.startsWith("- ")) {
          note.paragraphs[idx] = `- ${current}`
          nextOffset += 2
        }
        break
      case "todo":
        if (!current.startsWith("- [ ] ")) {
          note.paragraphs[idx] = `- [ ] ${current}`
          nextOffset += 6
        }
        break
      case "h2":
        if (!current.startsWith("## ")) {
          note.paragraphs[idx] = `## ${current}`
          nextOffset += 3
        }
        break
      case "indent":
        note.paragraphs[idx] = `  ${current}`
        nextOffset += 2
        break
      default:
        break
    }
    state.activeParaIndex = idx
    pendingCaret = { paraIndex: idx, offset: nextOffset }
    render()
    showToast("Форматирование применено")
  }

  function setUndoPreset(preset) {
    const note = NOTES[state.currentNoteId]
    if (!note) return
    const hist = getNoteHistory(note.id)
    lastEditCoalesce = { key: null, at: 0 }
    if (preset === "none") {
      hist.undo = []
      hist.redo = []
    } else if (preset === "undo") {
      const prevSnap = snapshotNote(note)
      if (prevSnap.paragraphs.length > 0) {
        prevSnap.paragraphs[0] = prevSnap.paragraphs[0].replace(/ \(правка\)$/, "")
      }
      hist.undo = [prevSnap]
      hist.redo = []
    } else if (preset === "both") {
      const prevSnap = snapshotNote(note)
      const nextSnap = snapshotNote(note)
      if (nextSnap.paragraphs.length > 0) {
        nextSnap.paragraphs[0] = `${nextSnap.paragraphs[0]} (повтор)`
      }
      hist.undo = [prevSnap]
      hist.redo = [nextSnap]
    }
    if (state.screen !== "note") {
      state.screen = "note"
      state.openPanel = null
      state.sheet = null
      state.editing = false
      state.editingTitle = false
      state.islandHidden = false
    } else if (state.editing) {
      state.editing = false
      state.editingTitle = false
    }
    render()
  }

  function finalizeCloseTab(noteId) {
    leavingTabs.delete(noteId)
    const oldIdx = state.openTabs.indexOf(noteId)
    if (oldIdx === -1) return
    state.lastClosedTab = noteId
    state.openTabs = state.openTabs.filter((id) => id !== noteId)
    if (state.tabChipMenu?.noteId === noteId) state.tabChipMenu = null

    if (state.screen === "note" && state.currentNoteId === noteId) {
      if (state.openTabs.length > 0) {
        const nextIdx = Math.min(oldIdx, state.openTabs.length - 1)
        state.currentNoteId = state.openTabs[nextIdx]
        state.editing = false
        state.editingTitle = false
        state.pathExpanded = false
      } else {
        state.screen = "files"
        state.folderPath = ["Хранилище"]
        state.editing = false
        state.editingTitle = false
        state.pathExpanded = false
      }
    }

    if (state.openTabs.length === 0 && state.sheet?.type === "tabs-list") {
      closeSheet()
      return
    }
    render()
  }

  function closeTab(noteId, opts = {}) {
    if (!state.openTabs.includes(noteId) || leavingTabs.has(noteId)) return
    state.tabChipMenu = null
    const chip = document.querySelector(`.tab-chip[data-tab-id="${noteId}"]`)
    if (chip && !opts.immediate && !prefersReducedMotion()) {
      leavingTabs.add(noteId)
      chip.classList.add("is-leaving")
      // Also clear chip menu immediately without removing the chip yet
      const menuSlot = document.getElementById("tab-chip-menu-slot")
      if (menuSlot) menuSlot.innerHTML = ""
      setTimeout(() => finalizeCloseTab(noteId), 190)
      return
    }
    finalizeCloseTab(noteId)
  }

  function closeOtherTabs(keepNoteId) {
    if (!NOTES[keepNoteId]) return
    leavingTabs.clear()
    state.tabChipMenu = null
    state.openTabs = [keepNoteId]
    if (state.screen === "note") {
      state.currentNoteId = keepNoteId
    }
    if (state.sheet?.type === "tabs-list") {
      closeSheet()
      return
    }
    render()
  }

  function closeAllTabs() {
    leavingTabs.clear()
    state.tabChipMenu = null
    state.openTabs = []
    state.pathExpanded = false
    state.editing = false
    state.editingTitle = false
    state.sheet = null
    if (state.screen === "note") {
      state.screen = "files"
      state.folderPath = ["Хранилище"]
    }
    render()
    showToast("Все вкладки закрыты")
  }

  function findFolderNodes(folderPath) {
    // folderPath starts with "Хранилище"
    let nodes = FILE_TREE
    for (let i = 1; i < folderPath.length; i += 1) {
      const seg = folderPath[i]
      const match = nodes.find((n) => n.type === "folder" && n.name === seg)
      if (!match) return []
      nodes = match.children || []
    }
    return nodes
  }

  function openFolder(pathArray) {
    const nextPath = pathArray && pathArray.length ? [...pathArray] : ["Хранилище"]
    const sameScreen = state.screen === "files"
    const samePath = sameScreen && state.folderPath.join("/") === nextPath.join("/")
    state.pathExpanded = false
    state.tabChipMenu = null
    if (!samePath) {
      state.historyBack.push(snapshotScreen())
      state.historyForward = []
    }
    state.screen = "files"
    state.folderPath = nextPath
    state.editing = false
    state.editingTitle = false
    state.islandHidden = false
    state.sheet = null
    state.dialog = null
    state.openPanel = null
    state.sectionListOpen = false
    state.sectionMenu = null
    render()
  }

  let toastTimer = null
  function showToast(text) {
    state.toast = text
    renderToastLayer()
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => {
      state.toast = null
      renderToastLayer()
    }, 2600)
  }

  function snapshotScreen() {
    return {
      screen: state.screen,
      searchQuery: state.searchQuery,
      searchFilter: state.searchFilter,
      currentNoteId: state.currentNoteId,
      folderPath: [...state.folderPath],
    }
  }

  function applySnapshot(snap) {
    state.screen = snap.screen
    state.searchQuery = snap.searchQuery
    state.searchFilter = snap.searchFilter
    state.currentNoteId = snap.currentNoteId
    if (snap.screen === "note" && snap.currentNoteId) {
      ensureTab(snap.currentNoteId)
    }
    if (snap.folderPath) state.folderPath = [...snap.folderPath]
    state.editing = false
    state.editingTitle = false
    state.islandHidden = false
    state.pathExpanded = false
    state.tabChipMenu = null
    state.sheet = null
    state.dialog = null
    state.openPanel = null
    state.sectionListOpen = false
    state.sectionMenu = null
  }

  // ── Navigation & Back/Forward History ─────────────────────────────────────
  function navigate(nextScreen, opts = {}) {
    const folderChanged =
      opts.folderPath && opts.folderPath.join("/") !== state.folderPath.join("/")
    if (opts.resetStack) {
      state.historyBack = []
      state.historyForward = []
    } else if (
      state.screen !== nextScreen ||
      (opts.noteId && opts.noteId !== state.currentNoteId) ||
      folderChanged
    ) {
      state.historyBack.push(snapshotScreen())
      state.historyForward = []
    }
    state.screen = nextScreen
    if (opts.noteId) state.currentNoteId = opts.noteId
    if (opts.folderPath) state.folderPath = [...opts.folderPath]
    if (nextScreen === "note") {
      ensureTab(state.currentNoteId)
    }
    state.editing = Boolean(opts.editing)
    state.editingTitle = Boolean(opts.editingTitle)
    state.islandHidden = false
    state.pathExpanded = false
    state.tabChipMenu = null
    state.sheet = opts.sheet || null
    state.dialog = null
    state.openPanel = null
    state.sectionListOpen = false
    state.sectionMenu = null
    render()
  }

  function openSyncSettings() {
    if (state.screen === "sync-settings") {
      state.sheet = null
      state.openPanel = null
      render()
      return
    }
    if (state.screen === "settings") {
      navigate("sync-settings")
      return
    }
    if (state.screen !== "first-launch") {
      state.historyBack.push(snapshotScreen())
    }
    state.historyBack.push({ ...snapshotScreen(), screen: "settings" })
    state.historyForward = []
    state.screen = "sync-settings"
    state.editing = false
    state.editingTitle = false
    state.islandHidden = false
    state.pathExpanded = false
    state.tabChipMenu = null
    state.sheet = null
    state.dialog = null
    state.openPanel = null
    state.sectionListOpen = false
    state.sectionMenu = null
    render()
  }

  function handleForward() {
    if (state.historyForward.length === 0) return
    state.historyBack.push(snapshotScreen())
    const next = state.historyForward.pop()
    applySnapshot(next)
    render()
  }

  function openSheet(sheet, triggerSelector = null) {
    state.lastFocusSelector = triggerSelector
    state.sheet = sheet
    state.pathExpanded = false
    state.tabChipMenu = null
    state.sectionListOpen = false
    state.sectionMenu = null
    render()
  }

  function closeSheet() {
    state.sheet = null
    render()
    if (state.lastFocusSelector) {
      const el = document.querySelector(state.lastFocusSelector)
      if (el) el.focus()
      state.lastFocusSelector = null
    }
  }

  function openPanel(side) {
    state.openPanel = side
    state.pathExpanded = false
    state.tabChipMenu = null
    state.sectionListOpen = false
    state.sectionMenu = null
    state.editing = false
    state.editingTitle = false
    render()
  }

  function closePanel() {
    state.openPanel = null
    state.sectionListOpen = false
    state.sectionMenu = null
    render()
  }

  function handleBack() {
    // 1. Dismiss keyboard first
    if (state.editing) {
      state.editing = false
      state.editingTitle = false
      render()
      return
    }
    // 2. Dismiss dialog
    if (state.dialog) {
      state.dialog = null
      render()
      return
    }
    // 2b. Dismiss full-screen Tab Overview (menu first, then grid)
    if (state.tabsMenuOpen) {
      state.tabsMenuOpen = false
      render()
      return
    }
    if (state.tabsOverviewOpen) {
      state.tabsOverviewOpen = false
      render()
      return
    }
    // 3. Collapse expanded path in header
    if (state.pathExpanded) {
      state.pathExpanded = false
      render()
      return
    }
    // 4. Dismiss tab chip long-press menu
    if (state.tabChipMenu) {
      state.tabChipMenu = null
      render()
      return
    }
    // 5. Dismiss section-move popover
    if (state.sectionMenu) {
      state.sectionMenu = null
      render()
      return
    }
    // 6. Dismiss floating section list before panel
    if (state.sectionListOpen) {
      state.sectionListOpen = false
      render()
      return
    }
    // 7. Dismiss sheet
    if (state.sheet) {
      closeSheet()
      return
    }
    // 8. Dismiss side panel
    if (state.openPanel) {
      closePanel()
      return
    }
    // 9. First-launch sub-steps
    if (state.screen === "first-launch" && state.firstLaunchStep !== "choose") {
      state.firstLaunchStep = state.firstLaunchStep === "signin" ? "server" : "choose"
      render()
      return
    }
    // 9b. Settings sub-page returns to Settings root
    if (state.screen === "settings" && state.settingsSection !== "root") {
      state.settingsSection = "root"
      render()
      return
    }
    // 10. Conflict review returns to block choices; leaving conflict keeps it unresolved
    if (state.screen === "conflict" && state.conflictReview) {
      state.conflictReview = false
      render()
      return
    }
    if (state.screen === "conflict") {
      showToast("Конфликт остался нерешённым — обе версии сохранены")
    }
    // 11. Pop screen history
    if (state.historyBack.length > 0) {
      state.historyForward.push(snapshotScreen())
      const prev = state.historyBack.pop()
      applySnapshot(prev)
      render()
      return
    }
    // Fallback to configured start screen
    const fallback = state.startScreen === "last-note" ? "note" : "files"
    if (state.screen !== fallback) {
      state.screen = fallback
      state.islandHidden = false
      render()
    }
  }

  function moveSection(sectionId, targetSide) {
    const fromKey = targetSide === "right" ? "leftSections" : "rightSections"
    const toKey = targetSide === "right" ? "rightSections" : "leftSections"
    const fromActiveKey = targetSide === "right" ? "activeLeftSection" : "activeRightSection"
    const toActiveKey = targetSide === "right" ? "activeRightSection" : "activeLeftSection"

    if (!state[fromKey].includes(sectionId)) return
    state[fromKey] = state[fromKey].filter((id) => id !== sectionId)
    if (!state[toKey].includes(sectionId)) {
      state[toKey] = [...state[toKey], sectionId]
    }
    if (state[fromActiveKey] === sectionId) {
      state[fromActiveKey] = state[fromKey][0] || null
    }
    state[toActiveKey] = sectionId
    state.sectionMenu = null
    state.sectionListOpen = false
    const meta = SECTION_META[sectionId]
    const sideName = targetSide === "right" ? "правую" : "левую"
    showToast(`«${meta.fullLabel || meta.label}» перенесено в ${sideName} панель`)
  }

  // ── Sync Icon & Notification Indicator (Header Right, cloud + dot) ──────
  function syncStatusInfo() {
    if (!state.syncConfigured) {
      return {
        cls: "",
        icon: "bell",
        text: "Уведомления",
        dotLevel:
          state.conflicts.length > 0
            ? "level-decision"
            : state.mode === "save-failed"
              ? "level-danger"
              : state.mode === "offline"
                ? "level-warning"
                : "",
      }
    }
    if (state.conflicts.length > 0 || state.mode === "conflict") {
      const n = Math.max(1, state.conflicts.length)
      return {
        cls: "state-conflict",
        icon: "cloud-off",
        text: `Конфликт · ${n}`,
        dotLevel: "level-decision",
      }
    }
    if (state.mode === "save-failed") {
      return {
        cls: "state-danger",
        icon: "cloud-off",
        text: "Ошибка записи",
        dotLevel: "level-danger",
      }
    }
    if (state.mode === "offline") {
      return {
        cls: "state-offline",
        icon: "cloud-off",
        text: "Нет сети",
        dotLevel: "level-warning",
      }
    }
    if (state.mode === "pending") {
      return { cls: "state-pending", icon: "cloud-upload", text: "Ждут отправки · 2", dotLevel: "" }
    }
    if (state.syncPaused) {
      return {
        cls: "state-offline",
        icon: "cloud",
        text: "Синхронизация на паузе",
        dotLevel: "level-warning",
      }
    }
    return { cls: "", icon: "cloud-check", text: "Синхронизировано", dotLevel: "" }
  }

  function syncStateOneLine() {
    if (!state.syncConfigured) return "Синхронизация не настроена"
    if (state.conflicts.length > 0 || state.mode === "conflict")
      return "Конфликт версий · требуется выбор"
    if (state.mode === "save-failed") return "Ошибка записи · черновик в памяти"
    if (state.mode === "offline") return "Нет сети — изменения сохранены на устройстве"
    if (state.mode === "pending") return "Синхронизация…"
    if (state.syncPaused) return "Синхронизация на паузе"
    return "Синхронизировано · 2 мин назад"
  }

  function renderHeaderSyncAndNotif() {
    const info = syncStatusInfo()
    const hasNotif = state.mode !== "empty" || state.conflicts.length > 0
    return `
      <button type="button" class="touch-btn header-sync-btn ${info.cls}" id="btn-header-sync" data-action="open-sync-status" aria-label="Состояние и уведомления: ${esc(info.text)}">
        ${icon(info.icon)}
        ${hasNotif ? `<span class="notif-dot ${info.dotLevel}" aria-hidden="true"></span>` : ""}
      </button>`
  }

  // ── Reusable Offline Graph SVG ────────────────────────────────────────────
  function renderGraphSvg(large = false, query = "") {
    const h = large ? 320 : 190
    const q = (query || "").trim().toLowerCase()
    const nodes = [
      {
        label: "План 0.1.11",
        cx: 140,
        cy: large ? 140 : 88,
        ty: large ? 166 : 112,
        r: 11,
        cls: "graph-node-active",
      },
      {
        label: "Чек-лист",
        cx: 62,
        cy: large ? 72 : 46,
        ty: large ? 56 : 32,
        r: 8,
        cls: "graph-node",
      },
      {
        label: "17 дек",
        cx: 222,
        cy: large ? 80 : 50,
        ty: large ? 64 : 36,
        r: 8,
        cls: "graph-node",
      },
      {
        label: "#android",
        cx: 82,
        cy: large ? 236 : 148,
        ty: large ? 258 : 168,
        r: 7,
        cls: "graph-node-tag",
      },
      {
        label: "#релиз",
        cx: 210,
        cy: large ? 228 : 142,
        ty: large ? 250 : 162,
        r: 7,
        cls: "graph-node-tag",
      },
    ]
    return `
      <div class="graph-box">
        <svg class="graph-svg" viewBox="0 0 280 ${h}" role="img" aria-label="Граф связей между заметками">
          <line class="graph-edge" x1="140" y1="${large ? 140 : 88}" x2="62" y2="${large ? 72 : 46}" opacity="${q ? 0.35 : 1}" />
          <line class="graph-edge" x1="140" y1="${large ? 140 : 88}" x2="222" y2="${large ? 80 : 50}" opacity="${q ? 0.35 : 1}" />
          <line class="graph-edge" x1="140" y1="${large ? 140 : 88}" x2="82" y2="${large ? 236 : 148}" opacity="${q ? 0.35 : 1}" />
          <line class="graph-edge" x1="140" y1="${large ? 140 : 88}" x2="210" y2="${large ? 228 : 142}" opacity="${q ? 0.35 : 1}" />
          <line class="graph-edge" x1="62" y1="${large ? 72 : 46}" x2="82" y2="${large ? 236 : 148}" opacity="${q ? 0.35 : 1}" />
          ${nodes
            .map((n) => {
              const matched = !q || n.label.toLowerCase().includes(q)
              const op = matched ? 1 : 0.22
              return `<circle class="${n.cls}" cx="${n.cx}" cy="${n.cy}" r="${n.r}" opacity="${op}" />
                <text class="graph-label" x="${n.cx}" y="${n.ty}" text-anchor="middle" opacity="${op}">${esc(n.label)}</text>`
            })
            .join("")}
        </svg>
      </div>`
  }

  // ── Compact Sync Status & Notifications Sheet Content ────────────────────
  function renderSyncStatusSheetContent() {
    const info = syncStatusInfo()
    const oneLine = syncStateOneLine()

    const events = []
    if (state.conflicts.length > 0) {
      for (const c of state.conflicts) {
        events.push(`
          <div class="notice-card level-decision" role="status">
            <div class="notice-top">
              <span class="notice-icon level-decision">${icon("triangle-alert", "icon-sm")}</span>
              <div>
                <p class="notice-title">Конфликт в «${esc(c.title)}»</p>
                <p class="notice-desc">Обе версии сохранены. Выберите нужные блоки.</p>
              </div>
            </div>
            <div class="notice-actions">
              <button type="button" class="touch-btn touch-btn-primary" data-action="go-conflict" data-conflict-id="${c.id}">Сравнить</button>
            </div>
          </div>`)
      }
    }
    if (state.mode === "save-failed") {
      events.push(`
        <div class="notice-card level-danger" role="alert">
          <div class="notice-top">
            <span class="notice-icon level-danger">${icon("octagon-alert", "icon-sm")}</span>
            <div>
              <p class="notice-title">Ошибка записи черновика</p>
              <p class="notice-desc">Текст сохраняется в памяти, повторите попытку.</p>
            </div>
          </div>
          <div class="notice-actions">
            <button type="button" class="touch-btn touch-btn-primary" data-action="retry-save">Сохранить снова</button>
          </div>
        </div>`)
    } else if (state.mode === "offline" && state.syncConfigured) {
      events.push(`
        <div class="notice-card level-warning" role="status">
          <div class="notice-top">
            <span class="notice-icon level-warning">${icon("cloud-off", "icon-sm")}</span>
            <div>
              <p class="notice-title">Нет подключения к сети</p>
              <p class="notice-desc">Правки сохраняются локально и отправятся автоматически при появлении сети.</p>
            </div>
          </div>
        </div>`)
    } else if (state.mode === "pending" && state.syncConfigured) {
      events.push(`
        <div class="notice-card level-info" role="status">
          <div class="notice-top">
            <span class="notice-icon level-info">${icon("cloud-upload", "icon-sm")}</span>
            <div>
              <p class="notice-title">Ожидают отправки: 2 заметки</p>
              <p class="notice-desc">«План релиза 0.1.11» и «17 декабря 2026».</p>
            </div>
          </div>
        </div>`)
    }

    if (state.mode !== "empty") {
      events.push(`
        <div class="notice-card level-info">
          <div class="notice-top">
            <span class="notice-icon level-info">${icon("info", "icon-sm")}</span>
            <div>
              <p class="notice-title">${state.syncConfigured ? "Правки с двух устройств объединены" : "Резервная копия сохранена"}</p>
              <p class="notice-desc">${state.syncConfigured ? "«Чек-лист офлайн-режима» · Предыдущая версия сохранена в истории." : "«План релиза 0.1.11» · Локальный снимок в истории версий."}</p>
            </div>
          </div>
        </div>`)
    }

    const eventsHtml = events.length
      ? events.join("")
      : `<div class="card empty-box" style="padding:20px 14px;">
          ${icon("circle-check", "icon-lg")}
          <span>Новых уведомлений нет</span>
        </div>`

    const bodyHtml = `
      <section style="display:flex;flex-direction:column;gap:8px;">
        ${eventsHtml}
      </section>`

    if (!state.syncConfigured) {
      return { body: bodyHtml, footer: "" }
    }

    const subText =
      state.conflicts.length > 0 || state.mode === "conflict"
        ? "Требуется выбор версии"
        : state.mode === "save-failed"
          ? "Черновик сохранён в памяти"
          : state.mode === "offline"
            ? "Правки сохраняются на телефоне"
            : state.mode === "pending"
              ? "2 заметки ждут отправки"
              : state.syncPaused
                ? "Нажмите, чтобы возобновить"
                : "2 мин назад · Сервер Amby"

    const footerHtml = `
      <div class="sync-status-footer">
        <button type="button" class="sync-footer-bar ${info.cls}" id="btn-sync-more" data-action="go-sync-settings">
          <span class="sync-footer-icon ${info.cls}">${icon(info.icon, "icon-sm")}</span>
          <span class="row-main">
            <span class="sync-footer-title">${esc(info.text)}</span>
            <span class="sync-footer-sub">${esc(subText)}</span>
          </span>
          <span class="sync-footer-chevron">${icon("chevron-right", "icon-sm")}</span>
        </button>
      </div>`

    return { body: bodyHtml, footer: footerHtml }
  }

  // ── Settings → Sync Screen ───────────────────────────────────────────────
  function renderSyncSettings() {
    const info = syncStatusInfo()
    const quotaPct = state.syncQuotaWarn ? 92 : 28
    return {
      title: "Синхронизация",
      allowBack: true,
      body: `
        <div class="screen-body">
          <div class="card card-pad" style="display:flex;flex-direction:column;gap:12px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <div style="display:flex;align-items:center;gap:8px;font-weight:600;">
                ${icon(info.icon)}<span>${esc(info.text)}</span>
              </div>
              <button type="button" class="touch-btn touch-btn-secondary" data-action="sync-refresh">
                ${icon("refresh-cw", "icon-sm")} Обновить
              </button>
            </div>
            <p class="row-meta" style="white-space:normal;">
              Сервер Amby · Последняя проверка 2 мин назад. Заметки шифруются на телефоне.
            </p>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="chip-btn" data-action="toggle-sync-pause" aria-pressed="${state.syncPaused}">
                ${icon("pause", "icon-sm")} ${state.syncPaused ? "Возобновить" : "Пауза"}
              </button>
              <button type="button" class="chip-btn" data-action="toggle-quota-warn" aria-pressed="${state.syncQuotaWarn}">
                Лимит места (${quotaPct}%)
              </button>
            </div>
          </div>

          <div class="card card-pad" style="display:flex;flex-direction:column;gap:8px;">
            <div style="display:flex;justify-content:space-between;font-size:14px;">
              <span>Место на сервере</span>
              <strong>${state.syncQuotaWarn ? "920 МБ из 1 ГБ" : "280 МБ из 1 ГБ"}</strong>
            </div>
            <div class="progress-track"><div class="progress-fill" style="width:${quotaPct}%;${state.syncQuotaWarn ? "background:var(--color-warning);" : ""}"></div></div>
            ${
              state.syncQuotaWarn
                ? `<p class="row-meta" style="color:var(--color-warning-fg);white-space:normal;">Место почти закончилось. Локальные правки сохраняются на телефоне.</p>`
                : ""
            }
          </div>

          <section>
            <p class="section-label">Вложения на телефоне</p>
            <div class="card card-pad">
              <div class="row-title">Изображения — автоматически</div>
              <p class="row-meta" style="white-space:normal;margin-top:4px;">
                Остальные файлы (PDF, архивы) загружаются при открытии.
              </p>
            </div>
          </section>

          <section>
            <p class="section-label">Устройства</p>
            <div class="card">
              <div class="list-row" style="cursor:default;">
                ${icon("smartphone")}
                <span class="row-main"><span class="row-title">Pixel 9 · Этот телефон</span><span class="row-meta">Активно сейчас</span></span>
              </div>
              <div class="list-row" style="cursor:default;">
                ${icon("laptop")}
                <span class="row-main"><span class="row-title">MacBook Pro</span><span class="row-meta">Синхронизировано 18 мин назад</span></span>
              </div>
            </div>
          </section>

          <section>
            <p class="section-label">Защищённое хранилище</p>
            <div class="card card-pad" style="display:flex;flex-direction:column;gap:10px;">
              <p class="row-meta" style="white-space:normal;">
                Если ключ защищённого хранилища Android сломался, вход в синхронизацию и сохранённые ключи ИИ не читаются. Сброс удаляет только их; заметки и файлы остаются.
              </p>
              <button type="button" class="touch-btn touch-btn-secondary" style="width:100%;min-height:44px;" data-action="ask-reset-secure-storage">
                Сбросить защищённое хранилище
              </button>
            </div>
          </section>

          <button type="button" class="touch-btn touch-btn-danger" style="width:100%;min-height:48px;" data-action="ask-disconnect">
            ${icon("log-out", "icon-sm")} Отключить этот телефон
          </button>
        </div>`,
    }
  }

  // ── Screen Renderers ──────────────────────────────────────────────────────

  function renderFirstLaunch() {
    let body
    if (state.firstLaunchStep === "choose") {
      body = `
        <div class="card card-pad" style="text-align:center;display:flex;flex-direction:column;align-items:center;gap:10px;">
          ${icon("book-open", "icon-lg")}
          <h2 style="margin:0;font-size:20px;">Добро пожаловать в Amby</h2>
          <p class="row-meta" style="white-space:normal;text-align:center;font-size:14px;">
            Заметки хранятся на телефоне в памяти приложения и открываются без интернета.
          </p>
        </div>
        <button type="button" class="touch-btn touch-btn-primary" style="width:100%;min-height:48px;" data-action="fl-create-local">
          ${icon("hard-drive", "icon-sm")} Создать локальное хранилище
        </button>
        <button type="button" class="touch-btn touch-btn-secondary" style="width:100%;min-height:48px;" data-action="fl-connect">
          ${icon("cloud-upload", "icon-sm")} Подключить синхронизацию
        </button>
        <p class="row-meta" style="white-space:normal;text-align:center;">
          Создание локального хранилища работает полностью офлайн. Синхронизацию можно подключить позже в меню.
        </p>
      `
    } else if (state.firstLaunchStep === "server") {
      body = `
        <p class="section-label">Выберите сервер</p>
        <div class="card">
          <button type="button" class="list-row" data-action="fl-pick-server" data-server="amby">
            ${icon("shield-check")}
            <span class="row-main">
              <span class="row-title">Сервер Amby</span>
              <span class="row-meta">Сквозное шифрование · ключи в Android Keystore</span>
            </span>
            ${state.serverChoice === "amby" ? icon("check", "icon-sm") : ""}
          </button>
          <button type="button" class="list-row" data-action="fl-pick-server" data-server="custom">
            ${icon("laptop")}
            <span class="row-main">
              <span class="row-title">Свой сервер</span>
              <span class="row-meta">Адрес вашего self-hosted сервера</span>
            </span>
            ${state.serverChoice === "custom" ? icon("check", "icon-sm") : ""}
          </button>
        </div>
        ${
          state.serverChoice === "custom"
            ? `<label style="display:flex;flex-direction:column;gap:6px;font-size:14px;">
                Адрес сервера
                <input class="text-input" type="url" value="https://sync.example.org" aria-label="Адрес сервера" />
              </label>`
            : ""
        }
        <button type="button" class="touch-btn touch-btn-primary" style="width:100%;min-height:48px;" data-action="fl-to-signin">
          Продолжить
        </button>
      `
    } else {
      body = `
        <p class="section-label">Вход в аккаунт синхронизации</p>
        <label style="display:flex;flex-direction:column;gap:6px;font-size:14px;">
          Почта
          <input class="text-input" type="email" value="owner@example.org" />
        </label>
        <label style="display:flex;flex-direction:column;gap:6px;font-size:14px;">
          Пароль или код восстановления
          <input class="text-input" type="password" value="••••••••••••" />
        </label>
        ${
          state.mode === "offline"
            ? `<div class="notice-card level-warning" role="status">
                <div class="notice-top">
                  <span class="notice-icon level-warning">${icon("circle-alert", "icon-sm")}</span>
                  <div>
                    <p class="notice-title">Нет подключения к серверу</p>
                    <p class="notice-desc">Вы можете создать локальное хранилище сейчас и войти позже.</p>
                  </div>
                </div>
              </div>`
            : ""
        }
        <button type="button" class="touch-btn touch-btn-primary" style="width:100%;min-height:48px;" data-action="fl-finish-signin">
          Войти и загрузить хранилище
        </button>
      `
    }
    return {
      title: "Начало работы",
      allowBack: state.firstLaunchStep !== "choose",
      hideNotif: true,
      body: `<div class="screen-body no-island-pad">${body}</div>`,
      hideIsland: true,
    }
  }

  function renderFilesListItems(compact = false) {
    if (state.mode === "empty") {
      return `
        <div class="card empty-box">
          ${icon("folder", "icon-lg")}
          <strong style="color:var(--color-fg);">Хранилище пока пусто</strong>
          <p style="margin:0;font-size:14px;">Нажмите «+» на островке, чтобы создать заметку.</p>
          <button type="button" class="touch-btn touch-btn-primary" data-action="create-new-note">
            ${icon("plus", "icon-sm")} Создать первую заметку
          </button>
        </div>`
    }

    const nodes = findFolderNodes(state.folderPath)
    if (!nodes.length) {
      return `
        <div class="card empty-box">
          ${icon("folder", "icon-lg")}
          <strong style="color:var(--color-fg);">В этой папке пока пусто</strong>
          <p style="margin:0;font-size:14px;">Нажмите «+» на островке, чтобы создать заметку.</p>
        </div>`
    }

    const rowsHtml = nodes
      .map((node, idx) => {
        if (node.type === "folder") {
          const nextPath = [...state.folderPath, node.name].join("/")
          const counts = countTree(node.children || [])
          const subMeta = [
            counts.folders ? pluralRu(counts.folders, "папка", "папки", "папок") : "",
            counts.files ? pluralRu(counts.files, "файл", "файла", "файлов") : "",
          ]
            .filter(Boolean)
            .join(" · ")
          return `<button type="button" class="list-row" data-action="open-folder-path" data-path="${esc(nextPath)}">
            ${icon("folder")}
            <span class="row-main">
              <span class="row-title">${esc(node.name)}</span>
              <span class="row-meta">${esc(subMeta || "Пустая папка")}</span>
            </span>
            ${icon("chevron-right", "icon-sm")}
          </button>`
        }
        if (node.action === "open-database") {
          return `<button type="button" class="list-row" data-action="open-database">
            ${icon("table-2")}
            <span class="row-main">
              <span class="row-title">${esc(node.name)}</span>
              <span class="row-meta">База данных · 3 записи · только просмотр</span>
            </span>
            ${icon("chevron-right", "icon-sm")}
          </button>`
        }
        if (node.action === "open-desktop-only") {
          return `<button type="button" class="list-row" data-action="open-desktop-only">
            ${icon("monitor")}
            <span class="row-main">
              <span class="row-title">${esc(node.name)}</span>
              <span class="row-meta">${esc(node.badge || "Файл")} · только на компьютере</span>
            </span>
            ${icon("chevron-right", "icon-sm")}
          </button>`
        }
        const note = node.noteId ? NOTES[node.noteId] : null
        const meta = note
          ? `${note.updated}${note.attachments.length ? ` · ${pluralRu(note.attachments.length, "вложение", "вложения", "вложений")}` : ""}`
          : "Заметка"
        const rowIcon =
          node.noteId && node.noteId.startsWith("daily-") ? "calendar-days" : "file-text"
        return `<div class="list-row" style="padding-right:4px;">
          <button type="button" style="flex:1;min-width:0;display:flex;align-items:center;gap:12px;background:none;border:none;text-align:left;cursor:pointer;min-height:44px;padding:0;" data-action="open-note" data-note="${esc(node.noteId || "plan-0111")}">
            ${icon(rowIcon)}
            <span class="row-main">
              <span class="row-title">${esc(node.name)}</span>
              <span class="row-meta">${esc(meta)}</span>
            </span>
          </button>
          <button type="button" class="touch-btn" id="btn-row-menu-${idx + 1}${compact ? "-p" : ""}" data-action="open-item-actions" data-title="${esc(node.name)}" aria-label="Действия с заметкой ${esc(node.name)}">
            ${icon("ellipsis-vertical", "icon-sm")}
          </button>
        </div>`
      })
      .join("")

    return `<div class="card">${rowsHtml}</div>`
  }

  function renderFilesStart() {
    const folderCrumbs = state.folderPath.map((seg, i) => ({
      kind: "folder",
      label: seg,
      path: state.folderPath.slice(0, i + 1),
      current: i === state.folderPath.length - 1,
    }))

    return {
      title: state.folderPath[state.folderPath.length - 1],
      crumbs: folderCrumbs,
      body: `
        <div class="screen-body phone-start-body">
          ${
            state.mode === "empty"
              ? `<p class="phone-start-empty">В хранилище пока нет заметок.</p>`
              : `<section>
                  <p class="phone-section-heading">${state.folderPath.length === 1 ? "РАЗДЕЛЫ" : "ЗАМЕТКИ И ПАПКИ"}</p>
                  ${renderFilesListItems(false)}
                </section>`
          }
        </div>`,
    }
  }

  function renderNote() {
    const note = NOTES[state.currentNoteId] || NOTES["plan-0111"]
    const saveFailedCard =
      state.mode === "save-failed"
        ? `<div class="notice-card level-danger" role="alert">
            <div class="notice-top">
              <span class="notice-icon level-danger">${icon("octagon-alert", "icon-sm")}</span>
              <div>
                <p class="notice-title">Заметка «${esc(note.title)}» не сохранилась</p>
                <p class="notice-desc">Текст в черновике, ничего не потеряно. Попробуйте сохранить снова.</p>
              </div>
            </div>
            <div class="notice-actions">
              <button type="button" class="touch-btn touch-btn-primary" data-action="retry-save">Сохранить снова</button>
            </div>
          </div>`
        : ""

    const readingBanner = state.readingMode
      ? `<div class="badge" style="align-self:flex-start;">${icon("book-open", "icon-sm")} Режим чтения (переключается в меню)</div>`
      : ""

    const isBodyEditable = state.editing && !state.editingTitle && !state.readingMode
    const paragraphsHtml = state.sourceMode
      ? `<div class="note-code-block"># ${esc(note.title || "Без названия")}\n\n${note.paragraphs.map((p) => esc(p)).join("\n\n")}</div>`
      : `<div class="note-body-editor${state.readingMode ? " is-reading-mode" : ""}" id="note-body-editor" contenteditable="${isBodyEditable ? "true" : "false"}" spellcheck="false" role="textbox" aria-multiline="true" aria-label="Текст заметки">${note.paragraphs
          .map((p, idx) => {
            const html = esc(p).replace(
              /\[\[([^\]]+)\]\]/g,
              `<span class="note-link" data-link-target="$1" role="link">$1</span>`,
            )
            const isSingleEmpty = note.paragraphs.length === 1 && !p
            if (!p) {
              return `<p class="note-p${isSingleEmpty ? " is-empty" : ""}" data-para-index="${idx}"${isSingleEmpty ? ` data-placeholder="Нажмите, чтобы начать писать…"` : ""}><br></p>`
            }
            return `<p class="note-p" data-para-index="${idx}">${html}</p>`
          })
          .join("")}</div>`

    const attachmentsHtml = note.attachments.length
      ? `<div style="display:flex;flex-direction:column;gap:10px;margin-top:4px;">
          <p class="section-label" style="margin:0;">Вложения</p>
          ${note.attachments
            .map((a) => {
              if (a.kind === "image") {
                return `<div class="attachment-thumb">
                  ${icon("image-plus")}
                  <span>${esc(a.name)} · ${esc(a.size)} (загружено автоматически)</span>
                </div>`
              }
              if (a.state === "remote") {
                return `<div class="attachment-card">
                  ${icon("download")}
                  <div class="row-main">
                    <span class="row-title">${esc(a.name)}</span>
                    <span class="row-meta">Не загружено на телефон · ${esc(a.size)}</span>
                  </div>
                  <button type="button" class="touch-btn touch-btn-secondary" data-action="download-attachment" data-id="${a.id}">Скачать</button>
                </div>`
              }
              if (a.state === "ready") {
                return `<div class="attachment-card">
                  ${icon("file-text")}
                  <div class="row-main">
                    <span class="row-title">${esc(a.name)}</span>
                    <span class="row-meta">На телефоне · ${esc(a.size)}</span>
                  </div>
                  <span class="badge">Готово</span>
                </div>`
              }
              return `<div class="attachment-card missing">
                <span class="notice-icon level-danger">${icon("file-x")}</span>
                <div class="row-main">
                  <span class="row-title">${esc(a.name)}</span>
                  <span class="row-meta" style="color:var(--color-danger-fg);">Файл не найден — отсутствует в хранилище</span>
                </div>
              </div>`
            })
            .join("")}
        </div>`
      : ""

    const noteHist = getNoteHistory(note.id)
    const editorBarHtml = state.editing
      ? `
        <div class="format-strip" role="toolbar" aria-label="Панель форматирования">
          <div class="format-strip-scroll">
            <button type="button" class="touch-btn" id="btn-format-undo" data-action="note-undo" aria-label="Отменить" ${noteHist.undo.length === 0 ? "disabled" : ""}>${icon("undo-2", "icon-sm")}</button>
            <button type="button" class="touch-btn" data-action="fmt" data-fmt="bold" aria-label="Жирный">${icon("bold", "icon-sm")}</button>
            <button type="button" class="touch-btn" data-action="fmt" data-fmt="list" aria-label="Список">${icon("list", "icon-sm")}</button>
            <button type="button" class="touch-btn" data-action="fmt" data-fmt="todo" aria-label="Задача">${icon("list-todo", "icon-sm")}</button>
            <button type="button" class="touch-btn" data-action="open-wikilink-sheet" aria-label="Ссылка">${icon("link-2", "icon-sm")}</button>
            <button type="button" class="touch-btn" data-action="fmt" data-fmt="photo" aria-label="Фото">${icon("image-plus", "icon-sm")}</button>
            <button type="button" class="touch-btn" data-action="fmt" data-fmt="h2" aria-label="Заголовок">${icon("heading-2", "icon-sm")}</button>
            <button type="button" class="touch-btn" data-action="open-slash-sheet" aria-label="Вставить блок (/)"><strong style="font-size:15px;">/</strong></button>
            <button type="button" class="touch-btn" data-action="fmt" data-fmt="indent" aria-label="Отступ">${icon("list-indent-increase", "icon-sm")}</button>
            <button type="button" class="touch-btn" id="btn-format-redo" data-action="note-redo" aria-label="Повторить" ${noteHist.redo.length === 0 ? "disabled" : ""}>${icon("redo-2", "icon-sm")}</button>
          </div>
          <div class="format-strip-pin">
            <button type="button" class="touch-btn" data-action="hide-keyboard" aria-label="Скрыть клавиатуру">${icon("keyboard-off", "icon-sm")}</button>
          </div>
        </div>
        <div class="kb-panel" aria-label="Экранная клавиатура">
          <div class="kb-row">${"йцукенгшщзх"
            .split("")
            .map(
              (k) =>
                `<button type="button" class="kb-key" data-action="kb-key" data-key="${k}" aria-label="${k}">${k}</button>`,
            )
            .join("")}</div>
          <div class="kb-row">${"фывапролджэ"
            .split("")
            .map(
              (k) =>
                `<button type="button" class="kb-key" data-action="kb-key" data-key="${k}" aria-label="${k}">${k}</button>`,
            )
            .join("")}</div>
          <div class="kb-row">${"ячсмитьбю"
            .split("")
            .map(
              (k) =>
                `<button type="button" class="kb-key" data-action="kb-key" data-key="${k}" aria-label="${k}">${k}</button>`,
            )
            .join("")}</div>
          <div class="kb-row">
            <button type="button" class="kb-key kb-key-wide" data-action="kb-key" data-key=" " aria-label="Пробел">Пробел</button>
            <button type="button" class="kb-key" style="max-width:72px;flex:2;" data-action="hide-keyboard" aria-label="Готово">Готово</button>
          </div>
        </div>`
      : ""

    const titleHtml =
      state.editing && state.editingTitle
        ? `<input id="active-note-title" class="note-title-input" type="text" value="${esc(note.title)}" placeholder="Без названия" aria-label="Заголовок заметки" />`
        : `<h1 class="note-h1" data-action="edit-note-title">${esc(note.title || "Без названия")}</h1>`

    const folderParts = note.folder ? note.folder.split(" / ").filter(Boolean) : []
    const pathChain = ["Хранилище", ...folderParts]
    const noteCrumbs = [
      ...pathChain.map((seg, i) => ({
        kind: "folder",
        label: seg,
        path: pathChain.slice(0, i + 1),
        current: false,
      })),
      {
        kind: "note",
        label: note.title || "Без названия",
        noteId: note.id,
        current: true,
      },
    ]

    return {
      title: note.title || "Без названия",
      crumbs: noteCrumbs,
      body: `
        <div class="screen-body ${state.editing ? "no-island-pad" : ""}" id="note-scroll">
          ${saveFailedCard}
          ${readingBanner}
          <article class="note-surface">
            ${titleHtml}
            ${paragraphsHtml}
            ${attachmentsHtml}
          </article>
        </div>
        ${editorBarHtml}`,
      hideIsland: state.editing,
    }
  }

  function renderSearch() {
    const q = state.searchQuery.trim().toLowerCase()
    const allNotes = Object.values(NOTES)
    const filtered = allNotes.filter((n) => {
      if (state.searchFilter === "folder") return false
      if (state.searchFilter === "tag" && !n.tags.includes("#android")) return false
      return true
    })
    const folderMatches =
      state.searchFilter === "all" || state.searchFilter === "folder"
        ? FILE_TREE.filter((node) => node.type === "folder" && node.name.toLowerCase().includes(q))
        : []
    const titleMatches = filtered.filter((n) => n.title.toLowerCase().includes(q))
    const textMatches = filtered.filter(
      (n) => !titleMatches.includes(n) && n.paragraphs.some((p) => p.toLowerCase().includes(q)),
    )

    const resultsHtml = !q
      ? `<section>
          <p class="phone-section-heading">НЕДАВНИЕ ЗАПРОСЫ</p>
          <button type="button" class="phone-search-row" data-action="set-search" data-q="офлайн">
            ${icon("clock-arrow-left", "icon-sm")}
            <span class="phone-search-row-main"><span class="phone-search-row-title">офлайн</span></span>
          </button>
          <button type="button" class="phone-search-row" data-action="set-search" data-q="релиз">
            ${icon("clock-arrow-left", "icon-sm")}
            <span class="phone-search-row-main"><span class="phone-search-row-title">релиз</span></span>
          </button>
        </section>`
      : titleMatches.length + textMatches.length + folderMatches.length === 0
        ? `<div class="phone-search-empty">
            ${icon("search", "icon-lg")}
            <p>Ничего не найдено</p>
          </div>`
        : `${
            folderMatches.length + titleMatches.length
              ? `<section>
                  <p class="phone-section-heading">В НАЗВАНИЯХ</p>
                  ${folderMatches
                    .map(
                      (f) => `<button type="button" class="phone-search-row" data-action="open-folder-path" data-path="${esc(f.name)}">
                        ${icon("folder", "icon-sm")}
                        <span class="phone-search-row-main">
                          <span class="phone-search-row-title">${esc(f.name)}</span>
                          <span class="phone-search-row-meta">Папка</span>
                        </span>
                      </button>`,
                    )
                    .join("")}
                  ${titleMatches
                    .map(
                      (n) => `<button type="button" class="phone-search-row" data-action="open-note" data-note="${n.id}">
                        ${icon("file-text", "icon-sm")}
                        <span class="phone-search-row-main">
                          <span class="phone-search-row-title">${esc(n.title)}</span>
                          <span class="phone-search-row-meta">${esc(n.folder)}</span>
                        </span>
                      </button>`,
                    )
                    .join("")}
                </section>`
              : ""
          }
          ${
            textMatches.length
              ? `<section>
                  <p class="phone-section-heading">В ТЕКСТЕ</p>
                  ${textMatches
                    .map(
                      (n) => `<button type="button" class="phone-search-row" data-action="open-note" data-note="${n.id}">
                        ${icon(state.searchFilter === "tag" ? "hash" : "file-text", "icon-sm")}
                        <span class="phone-search-row-main">
                          <span class="phone-search-row-title">${esc(n.title)}</span>
                          <span class="phone-search-row-meta">${esc(n.paragraphs[0])}</span>
                        </span>
                      </button>`,
                    )
                    .join("")}
                </section>`
              : ""
          }`

    return {
      title: "Поиск",
      hideChrome: true,
      hideIsland: true,
      body: `
        <div class="phone-search-overlay" data-mobile-search="">
          <div class="phone-search-bar">
            ${icon("search")}
            <input class="phone-search-input" id="search-input" type="search" value="${esc(state.searchQuery)}" placeholder="Поиск по заметкам…" aria-label="Поиск по заметкам" />
            ${
              state.searchQuery
                ? `<button type="button" class="touch-btn" data-action="clear-search" aria-label="Очистить">${icon("x", "icon-sm")}</button>`
                : ""
            }
            <button type="button" class="touch-btn" data-action="close-search" aria-label="Закрыть поиск">${icon("x")}</button>
          </div>
          <div class="phone-search-filters">
            <button type="button" class="phone-search-chip" data-action="search-filter" data-filter="all" aria-pressed="${state.searchFilter === "all"}">Все</button>
            <button type="button" class="phone-search-chip" data-action="search-filter" data-filter="file" aria-pressed="${state.searchFilter === "file"}">Файлы</button>
            <button type="button" class="phone-search-chip" data-action="search-filter" data-filter="folder" aria-pressed="${state.searchFilter === "folder"}">Папки</button>
            <button type="button" class="phone-search-chip" data-action="search-filter" data-filter="tag" aria-pressed="${state.searchFilter === "tag"}">Теги</button>
          </div>
          <div class="phone-search-body">
            ${resultsHtml}
          </div>
        </div>`,
    }
  }

  function renderConflict() {
    const conflict = getActiveConflict()
    const blocks = conflict.blocks
    const resolvedCount = blocks.filter((b) => b.choice !== null).length
    const allResolved = resolvedCount === blocks.length

    const bodyHtml = state.conflictReview
      ? `<div class="card card-pad" style="display:flex;flex-direction:column;gap:12px;">
          <p class="section-label" style="margin:0;">Итоговый текст заметки</p>
          ${blocks
            .map((b) => {
              const txt =
                b.choice === "mine"
                  ? b.mine
                  : b.choice === "other"
                    ? b.other
                    : `${b.mine}\n${b.other}`
              return `<p class="note-p" style="font-size:15px;white-space:pre-line;">${esc(txt)}</p>`
            })
            .join("")}
        </div>
        <button type="button" class="touch-btn touch-btn-primary" style="width:100%;min-height:48px;" data-action="finish-conflict">
          Готово — сохранить итог
        </button>`
      : `<div class="notice-card level-decision" role="status">
          <div class="notice-top">
            <span class="notice-icon level-decision">${icon("triangle-alert", "icon-sm")}</span>
            <div>
              <p class="notice-title">${esc(conflict.title)} · Конфликт версий</p>
              <p class="notice-desc">Выбрано ${resolvedCount} из ${blocks.length}. «Назад» оставит конфликт нерешённым.</p>
            </div>
          </div>
        </div>
        ${blocks
          .map(
            (b, i) => `
          <div class="conflict-block">
            <p class="section-label" style="margin:0;">Блок ${i + 1}</p>
            <div class="conflict-version ${b.choice === "mine" || b.choice === "both" ? "selected" : ""}">
              <div class="conflict-version-label">Версия в заметке</div>
              <div>${esc(b.mine)}</div>
            </div>
            <div class="conflict-version ${b.choice === "other" || b.choice === "both" ? "selected" : ""}">
              <div class="conflict-version-label">Вторая версия</div>
              <div>${esc(b.other)}</div>
            </div>
            <div class="choice-group" role="group" aria-label="Выбор версии для блока ${i + 1}">
              <button type="button" class="choice-btn" data-action="pick-conflict" data-block="${b.id}" data-choice="mine" aria-pressed="${b.choice === "mine"}">В заметке</button>
              <button type="button" class="choice-btn" data-action="pick-conflict" data-block="${b.id}" data-choice="other" aria-pressed="${b.choice === "other"}">Вторая</button>
              <button type="button" class="choice-btn" data-action="pick-conflict" data-block="${b.id}" data-choice="both" aria-pressed="${b.choice === "both"}">Обе</button>
            </div>
          </div>`,
          )
          .join("")}
        <button type="button" class="touch-btn touch-btn-primary" style="width:100%;min-height:48px;${!allResolved ? "opacity:0.55;" : ""}" data-action="review-conflict" ${!allResolved ? "disabled" : ""}>
          Проверить итог (${resolvedCount}/${blocks.length})
        </button>`

    return {
      title: "Сравнение версий",
      allowBack: true,
      body: `<div class="screen-body no-island-pad">${bodyHtml}</div>`,
      hideIsland: true,
    }
  }

  function renderSettings() {
    const sec = state.settingsSection || "root"
    const info = syncStatusInfo()
    const themeLabel =
      state.settingsThemeMode === "system"
        ? "Системная"
        : state.theme === "dark"
          ? "Тёмная"
          : "Светлая"
    const fontFamilyLabels = {
      system: "Системный",
      sans: "Inter (Sans)",
      serif: "Serif",
      mono: "Моноширинный",
    }
    const fontLabel = fontFamilyLabels[state.settingsFontFamily] || "Inter (Sans)"
    const startLabel = state.startScreen === "files" ? "Список файлов" : "Последняя заметка"
    const enabledMods = [
      state.settingsModDaily && "Дневник",
      state.settingsModTemplates && "Шаблоны",
      state.settingsModGraph && "Граф",
      state.settingsModDatabases && "Базы",
    ].filter(Boolean)

    const SECTION_TITLES = {
      root: "Настройки",
      general: "Общие",
      appearance: "Оформление",
      interface: "Интерфейс",
      editor: "Редактор",
      modules: "Встроенные модули",
      plugins: "Плагины",
      sync: "Синхронизация",
      about: "О программе",
    }

    let bodyHtml = ""

    if (sec === "root") {
      const q = (state.settingsQuery || "").trim().toLowerCase()
      const allRows = [
        {
          id: "general",
          icon: "sliders-horizontal",
          title: "Общие",
          meta: `Русский · ${startLabel} · Хранилище и данные`,
          keywords: "общие язык запуск хранилище данные вложения архив журнал логи диагностика сброс ключи",
        },
        {
          id: "appearance",
          icon: "sun",
          title: "Оформление",
          meta: `${themeLabel} · Интерфейс ${state.settingsUiScale}% · Текст ${state.settingsEditorFontPx} px`,
          keywords: "оформление тема светлая тёмная системная шрифт размер текста ползунок масштаб",
        },
        {
          id: "interface",
          icon: "layout-grid",
          title: "Интерфейс",
          meta: "Островки, расширения файлов, панели",
          keywords: "интерфейс островки скрывать расширения файлов панели",
        },
        {
          id: "editor",
          icon: "square-pen",
          title: "Редактор",
          meta: `Текст ${state.settingsEditorFontPx} px · ${fontLabel} · Клавиатура`,
          keywords: "редактор шрифт интервал проверка орфографии списки режим чтения клавиатура",
        },
        {
          id: "modules",
          icon: "table-properties",
          title: "Встроенные модули",
          meta: enabledMods.length ? enabledMods.join(", ") : "Все выключены",
          keywords: "встроенные модули дневник шаблоны граф базы данных",
        },
        {
          id: "plugins",
          icon: "plus",
          title: "Плагины",
          meta: "Управляются на компьютере",
          keywords: "плагины расширения",
        },
        {
          id: "about",
          icon: "info",
          title: "О программе",
          meta: "Amby Notes · 0.1.11 · Документация",
          keywords: "о программе версия документация справка лицензии",
        },
      ]

      const filtered = q
        ? allRows.filter(
            (r) =>
              r.title.toLowerCase().includes(q) ||
              r.meta.toLowerCase().includes(q) ||
              r.keywords.includes(q),
          )
        : allRows

      const syncMatches =
        !q ||
        "синхронизация облако устройства сервер квота ключи".includes(q) ||
        info.text.toLowerCase().includes(q)

      bodyHtml = `
        <div class="mset-search-wrap">
          <div class="mset-search-field">
            ${icon("search", "icon-sm")}
            <input id="settings-search-input" type="search" value="${esc(state.settingsQuery)}" placeholder="Поиск по настройкам…" aria-label="Поиск по настройкам" />
            ${
              state.settingsQuery
                ? `<button type="button" class="mset-search-clear" data-action="clear-settings-search" aria-label="Очистить">${icon("x", "icon-sm")}</button>`
                : ""
            }
          </div>
        </div>
        ${
          syncMatches
            ? `<button type="button" class="mset-sync-hero ${info.cls}" data-action="open-settings-section" data-section="sync">
                <span class="mset-sync-hero-icon">${icon(info.icon)}</span>
                <span class="row-main">
                  <span class="row-title">Синхронизация</span>
                  <span class="row-meta">${esc(info.text)}${state.syncConfigured ? " · 280 МБ из 1 ГБ" : ""}</span>
                </span>
                ${icon("chevron-right", "icon-sm")}
              </button>`
            : ""
        }
        ${
          filtered.length
            ? `<div class="card">
                ${filtered
                  .map(
                    (r) => `<button type="button" class="list-row" data-action="open-settings-section" data-section="${r.id}">
                      <span class="mset-row-icon">${icon(r.icon, "icon-sm")}</span>
                      <span class="row-main">
                        <span class="row-title">${esc(r.title)}</span>
                        <span class="row-meta">${esc(r.meta)}</span>
                      </span>
                      ${icon("chevron-right", "icon-sm")}
                    </button>`,
                  )
                  .join("")}
              </div>`
            : !syncMatches
              ? `<div class="phone-search-empty">${icon("search", "icon-lg")}<p>Ничего не найдено</p></div>`
              : ""
        }`
    } else if (sec === "general") {
      bodyHtml = `
        <section class="mset-section">
          <p class="phone-section-heading">ЯЗЫК</p>
          <div class="card">
            <button type="button" class="list-row" data-action="item-act" data-msg="Выбор языка (Русский / English / …)">
              <span class="row-main">
                <span class="row-title">Русский</span>
                <span class="row-meta">Язык интерфейса</span>
              </span>
              ${icon("chevron-right", "icon-sm")}
            </button>
          </div>
        </section>

        <section class="mset-section">
          <p class="phone-section-heading">ПРИ ЗАПУСКЕ</p>
          <div class="card">
            <button type="button" class="list-row" data-action="set-start-screen" data-start="last-note" aria-pressed="${state.startScreen === "last-note"}">
              <span class="row-main">
                <span class="row-title">Последнюю заметку</span>
                <span class="row-meta">Сразу возвращаться к тексту</span>
              </span>
              ${state.startScreen === "last-note" ? `<span class="phone-sheet-check">${icon("check", "icon-sm")}</span>` : ""}
            </button>
            <button type="button" class="list-row" data-action="set-start-screen" data-start="files" aria-pressed="${state.startScreen === "files"}">
              <span class="row-main">
                <span class="row-title">Список файлов</span>
                <span class="row-meta">Начинать с разделов хранилища</span>
              </span>
              ${state.startScreen === "files" ? `<span class="phone-sheet-check">${icon("check", "icon-sm")}</span>` : ""}
            </button>
          </div>
        </section>

        <section class="mset-section">
          <p class="phone-section-heading">ХРАНИЛИЩЕ И ДАННЫЕ</p>
          <div class="card">
            <button type="button" class="list-row" data-action="open-vault-sheet">
              ${icon("hard-drive", "icon-sm")}
              <span class="row-main">
                <span class="row-title">Amby</span>
                <span class="row-meta">Память приложения · ${esc(vaultCountsText())}</span>
              </span>
              ${icon("chevron-right", "icon-sm")}
            </button>
            <div class="list-row" style="cursor:default;">
              ${icon("paperclip", "icon-sm")}
              <span class="row-main">
                <span class="row-title">Вложения: изображения автоматически</span>
                <span class="row-meta">Остальные файлы — при открытии</span>
              </span>
            </div>
          </div>
        </section>

        <section class="mset-section">
          <p class="phone-section-heading">ОТЛАДКА И БЕЗОПАСНОСТЬ</p>
          <div class="card">
            <button type="button" class="switch-row" role="switch" aria-checked="${state.settingsDebugLog}" data-action="toggle-setting" data-key="settingsDebugLog">
              <span>Подробная запись событий</span>
              <span class="switch-track" data-checked="${state.settingsDebugLog}"><span class="switch-thumb"></span></span>
            </button>
            <button type="button" class="list-row" data-action="item-act" data-msg="Журнал подготовлен к отправке">
              <span class="row-main">
                <span class="row-title">Поделиться журналом</span>
                <span class="row-meta">Без текста заметок и ключей</span>
              </span>
              ${icon("chevron-right", "icon-sm")}
            </button>
          </div>
          <div class="card card-pad" style="margin-top:8px;display:flex;flex-direction:column;gap:8px;">
            <p class="row-meta" style="white-space:normal;">
              Сброс защищённого хранилища Android удалит только вход в синхронизацию и ключи ИИ. Заметки останутся.
            </p>
            <button type="button" class="touch-btn touch-btn-danger" style="width:100%;min-height:44px;" data-action="ask-reset-secure-storage">
              Сбросить защищённое хранилище
            </button>
          </div>
        </section>`
    } else if (sec === "appearance") {
      bodyHtml = `
        <section class="mset-section">
          <p class="phone-section-heading">ТЕМА</p>
          <div class="phone-menu-segment" role="group" aria-label="Тема">
            <button type="button" class="phone-menu-seg-btn" data-action="set-theme-mode" data-mode="system" aria-pressed="${state.settingsThemeMode === "system"}">Системная</button>
            <button type="button" class="phone-menu-seg-btn" data-action="set-theme-mode" data-mode="light" aria-pressed="${state.settingsThemeMode === "light"}">Светлая</button>
            <button type="button" class="phone-menu-seg-btn" data-action="set-theme-mode" data-mode="dark" aria-pressed="${state.settingsThemeMode === "dark"}">Тёмная</button>
          </div>
        </section>

        <section class="mset-section">
          <p class="phone-section-heading">ИКОНКА ПРИЛОЖЕНИЯ</p>
          <div class="micon-grid" role="group" aria-label="Иконка приложения">
            ${[
              { id: "default", label: "Основная" },
              { id: "writer", label: "С ручкой" },
              { id: "minimal", label: "Минимал" },
              { id: "reading", label: "С книгой" },
            ]
              .map((opt) => {
                const active = state.settingsAppIcon === opt.id
                return `<button type="button" class="micon-card ${active ? "is-active" : ""}" data-action="set-app-icon" data-icon-id="${opt.id}" aria-pressed="${active}">
                  <span class="micon-frame">
                    <img src="./app-icons/${opt.id}.png" alt="${esc(opt.label)}" />
                    ${active ? `<span class="micon-check">${icon("check", "icon-sm")}</span>` : ""}
                  </span>
                  <span class="micon-label">${esc(opt.label)}</span>
                </button>`
              })
              .join("")}
          </div>
          <p class="row-meta" style="white-space:normal;margin-top:6px;">
            Лаунчеру может понадобиться пара секунд, чтобы обновить иконку.
          </p>
        </section>

        <section class="mset-section">
          <p class="phone-section-heading">РАЗМЕР ШРИФТА ИНТЕРФЕЙСА</p>
          <div class="card card-pad mset-slider-card">
            <div class="mset-slider-head">
              <span class="row-title">Масштаб интерфейса</span>
              <span class="mset-slider-val" id="mset-ui-scale-val">${state.settingsUiScale}%</span>
            </div>
            <input type="range" class="mset-range" id="settings-ui-scale" min="80" max="130" step="2" value="${state.settingsUiScale}" aria-label="Масштаб интерфейса" />
            <div class="mset-slider-ticks"><span>80%</span><span>100%</span><span>130%</span></div>
          </div>
        </section>

        <section class="mset-section">
          <p class="phone-section-heading">ШРИФТ</p>
          <div class="card">
            ${Object.entries(fontFamilyLabels)
              .map(([key, label]) => {
                const active = state.settingsFontFamily === key
                return `<button type="button" class="list-row" data-action="set-font-family" data-font="${key}" aria-pressed="${active}">
                  <span class="row-main"><span class="row-title">${esc(label)}</span></span>
                  ${active ? `<span class="phone-sheet-check">${icon("check", "icon-sm")}</span>` : ""}
                </button>`
              })
              .join("")}
          </div>
        </section>`
    } else if (sec === "interface") {
      bodyHtml = `
        <section class="mset-section">
          <p class="phone-section-heading">ПОВЕДЕНИЕ ОБОЛОЧКИ</p>
          <div class="card">
            <button type="button" class="switch-row" role="switch" aria-checked="${state.settingsAutoHideIslands}" data-action="toggle-setting" data-key="settingsAutoHideIslands">
              <span>Скрывать островки при прокрутке</span>
              <span class="switch-track" data-checked="${state.settingsAutoHideIslands}"><span class="switch-thumb"></span></span>
            </button>
            <button type="button" class="switch-row" role="switch" aria-checked="${state.settingsShowExt}" data-action="toggle-setting" data-key="settingsShowExt">
              <span>Показывать расширения файлов (.md)</span>
              <span class="switch-track" data-checked="${state.settingsShowExt}"><span class="switch-thumb"></span></span>
            </button>
          </div>
        </section>`
    } else if (sec === "editor") {
      bodyHtml = `
        <section class="mset-section">
          <p class="phone-section-heading">РАЗМЕР ТЕКСТА И ИНТЕРВАЛ</p>
          <div class="card card-pad mset-slider-card">
            <div class="mset-slider-head">
              <span class="row-title">Размер шрифта заметок</span>
              <span class="mset-slider-val" id="mset-editor-font-val">${state.settingsEditorFontPx} px</span>
            </div>
            <input type="range" class="mset-range" id="settings-editor-font" min="13" max="24" step="1" value="${state.settingsEditorFontPx}" aria-label="Размер шрифта заметок" />
            <div class="mset-slider-ticks"><span>13</span><span>17</span><span>24</span></div>

            <div class="mset-slider-head" style="margin-top:10px;">
              <span class="row-title">Межстрочный интервал</span>
              <span class="mset-slider-val" id="mset-line-height-val">${state.settingsLineHeight.toFixed(1)}</span>
            </div>
            <input type="range" class="mset-range" id="settings-line-height" min="1.3" max="1.9" step="0.1" value="${state.settingsLineHeight}" aria-label="Межстрочный интервал" />
            <div class="mset-slider-ticks"><span>1.3</span><span>1.5</span><span>1.9</span></div>

            <p class="mset-text-preview" id="mset-text-preview" style="font-size:${state.settingsEditorFontPx}px;line-height:${state.settingsLineHeight};">
              Пример текста заметки. Удобно читать на ярком солнце и одной рукой.
            </p>
          </div>
        </section>

        <section class="mset-section">
          <p class="phone-section-heading">ПОВЕДЕНИЕ</p>
          <div class="card">
            <button type="button" class="switch-row" role="switch" aria-checked="${state.settingsAutoList}" data-action="toggle-setting" data-key="settingsAutoList">
              <span>Автопродолжение списков и задач</span>
              <span class="switch-track" data-checked="${state.settingsAutoList}"><span class="switch-thumb"></span></span>
            </button>
            <button type="button" class="switch-row" role="switch" aria-checked="${state.settingsSpellcheck}" data-action="toggle-setting" data-key="settingsSpellcheck">
              <span>Проверка орфографии</span>
              <span class="switch-track" data-checked="${state.settingsSpellcheck}"><span class="switch-thumb"></span></span>
            </button>
            <button type="button" class="switch-row" role="switch" aria-checked="${state.settingsDefaultRead}" data-action="toggle-setting" data-key="settingsDefaultRead">
              <span>Открывать заметки в режиме чтения</span>
              <span class="switch-track" data-checked="${state.settingsDefaultRead}"><span class="switch-thumb"></span></span>
            </button>
          </div>
        </section>

        <section class="mset-section">
          <div class="sheet-section-head" style="margin-bottom:6px;">
            <p class="phone-section-heading" style="margin:0;">ПАНЕЛЬ НАД КЛАВИАТУРОЙ</p>
            <button type="button" class="sheet-link-btn" data-action="kb-tool-reset">Сбросить</button>
          </div>
          <div class="mkb-preview-bar" aria-label="Предпросмотр панели">
            ${
              state.settingsKbTools.some((t) => t.enabled)
                ? state.settingsKbTools
                    .filter((t) => t.enabled)
                    .map(
                      (t) =>
                        `<span class="mkb-preview-btn" title="${esc(t.label)}">${icon(t.icon, "icon-sm")}</span>`,
                    )
                    .join("")
                : `<span class="row-meta" style="padding:0 8px;">Нет выбранных кнопок</span>`
            }
          </div>
          <div class="card" id="mkb-list">
            ${state.settingsKbTools
              .map(
                (t) => `<div class="mkb-row ${t.enabled ? "" : "is-off"}" data-kb-id="${t.id}">
                  <span class="mkb-grip" data-kb-grip="${t.id}" aria-label="Перетащить: ${esc(t.label)}" title="Перетащить">
                    ${icon("grip-vertical", "icon-sm")}
                  </span>
                  <button type="button" class="mkb-toggle" role="checkbox" aria-checked="${t.enabled}" data-action="kb-tool-toggle" data-id="${t.id}">
                    <span class="check-box" data-checked="${t.enabled}">${t.enabled ? icon("check", "icon-sm") : ""}</span>
                    <span class="mkb-row-icon">${icon(t.icon, "icon-sm")}</span>
                    <span class="mkb-row-label">${esc(t.label)}</span>
                  </button>
                </div>`,
              )
              .join("")}
          </div>
        </section>`
    } else if (sec === "modules") {
      bodyHtml = `
        <section class="mset-section">
          <p class="phone-section-heading">ДОСТУПНО НА ТЕЛЕФОНЕ</p>
          <div class="card">
            <button type="button" class="switch-row" role="switch" aria-checked="${state.settingsModDaily}" data-action="toggle-setting" data-key="settingsModDaily">
              <span>Дневные заметки</span>
              <span class="switch-track" data-checked="${state.settingsModDaily}"><span class="switch-thumb"></span></span>
            </button>
            <button type="button" class="switch-row" role="switch" aria-checked="${state.settingsModTemplates}" data-action="toggle-setting" data-key="settingsModTemplates">
              <span>Шаблоны</span>
              <span class="switch-track" data-checked="${state.settingsModTemplates}"><span class="switch-thumb"></span></span>
            </button>
            <button type="button" class="switch-row" role="switch" aria-checked="${state.settingsModGraph}" data-action="toggle-setting" data-key="settingsModGraph">
              <span>Граф связей</span>
              <span class="switch-track" data-checked="${state.settingsModGraph}"><span class="switch-thumb"></span></span>
            </button>
            <button type="button" class="switch-row" role="switch" aria-checked="${state.settingsModDatabases}" data-action="toggle-setting" data-key="settingsModDatabases">
              <span>Базы данных (просмотр)</span>
              <span class="switch-track" data-checked="${state.settingsModDatabases}"><span class="switch-thumb"></span></span>
            </button>
          </div>
          <p class="row-meta" style="white-space:normal;margin-top:8px;">
            Холст, наброски и творческая мастерская редактируются на компьютере.
          </p>
        </section>`
    } else if (sec === "plugins") {
      bodyHtml = `
        <section class="mset-section">
          <div class="card card-pad">
            <div class="row-title">Управление плагинами — на компьютере</div>
            <p class="row-meta" style="white-space:normal;margin-top:4px;">
              Установленные плагины синхронизируются с хранилищем; на телефоне доступны только мобильно совместимые экраны.
            </p>
          </div>
        </section>`
    } else if (sec === "sync") {
      bodyHtml = renderSyncSettings().body
    } else {
      bodyHtml = `
        <div class="card card-pad" style="display:flex;flex-direction:column;gap:6px;align-items:center;text-align:center;padding:20px 16px;">
          <div style="font-size:18px;font-weight:700;">Amby Notes</div>
          <div class="row-meta">Версия 0.1.11 · Android</div>
          <p class="row-meta" style="white-space:normal;margin-top:4px;">
            Локальные заметки в Markdown со сквозным шифрованием синхронизации.
          </p>
        </div>
        <button type="button" class="phone-help-docs-card" data-action="open-mobile-docs">
          <span class="phone-help-docs-icon">${icon("book-open")}</span>
          <span class="row-main">
            <span class="row-title">Документация для Android</span>
            <span class="row-meta">Открыть на сайте</span>
          </span>
          ${icon("external-link", "icon-sm")}
        </button>`
    }

    return {
      title: SECTION_TITLES[sec] || "Настройки",
      hideChrome: true,
      hideIsland: true,
      body: `
        <div class="phone-settings-window">
          <div class="mset-topbar">
            <button type="button" class="touch-btn" data-action="${sec === "root" ? "close-settings" : "settings-back"}" aria-label="Назад">
              ${icon("arrow-left")}
            </button>
            <h2 class="phone-settings-title">${esc(SECTION_TITLES[sec] || "Настройки")}</h2>
            <span style="width:44px;" aria-hidden="true"></span>
          </div>
          <div class="mset-body">
            ${bodyHtml}
          </div>
        </div>`,
    }
  }

  function renderDatabase() {
    const itemsHtml =
      state.dbView === "list"
        ? `<div class="card mdb-list-card">
            ${DATABASE_RECORDS.map(
              (
                r,
              ) => `<button type="button" class="mdb-list-row" data-action="open-note" data-note="${r.id}">
                <span class="mdb-row-icon">${icon("file-text", "icon-sm")}</span>
                <span class="row-main">
                  <span class="row-title">${esc(r.title)}</span>
                  <span class="mdb-prop-line">
                    <span class="mdb-prop-pill mdb-prop-status">${esc(r.status)}</span>
                    <span class="mdb-prop-pill">${esc(r.priority)}</span>
                    <span class="mdb-prop-date">${esc(r.date)}</span>
                  </span>
                </span>
                ${icon("chevron-right", "icon-sm")}
              </button>`,
            ).join("")}
          </div>`
        : `<div class="mdb-cards-grid">
            ${DATABASE_RECORDS.map(
              (
                r,
              ) => `<button type="button" class="card mdb-card-item" data-action="open-note" data-note="${r.id}">
                <div class="mdb-card-head">
                  ${icon("file-text", "icon-sm")}
                  <span class="mdb-card-title">${esc(r.title)}</span>
                </div>
                <div class="mdb-card-props">
                  <span class="mdb-prop-pill mdb-prop-status">${esc(r.status)}</span>
                  <span class="mdb-prop-pill">${esc(r.priority)}</span>
                  <span class="mdb-prop-date">${esc(r.date)}</span>
                </div>
              </button>`,
            ).join("")}
          </div>`

    return {
      title: "Задачи спринта",
      crumbs: [
        { kind: "folder", label: "Хранилище", path: ["Хранилище"], current: false },
        { kind: "folder", label: "Проекты", path: ["Хранилище", "Проекты"], current: false },
        {
          kind: "folder",
          label: "Android",
          path: ["Хранилище", "Проекты", "Android"],
          current: false,
        },
        { kind: "item", label: "Задачи спринта", current: true },
      ],
      body: `
        <div class="screen-body mdb-body">
          <div class="mdb-toolbar">
            <div class="phone-menu-segment mdb-view-seg" role="group" aria-label="Вид коллекции">
              <button type="button" class="phone-menu-seg-btn" data-action="db-view" data-view="list" aria-pressed="${state.dbView === "list"}">${icon("list", "icon-sm")}<span>Список</span></button>
              <button type="button" class="phone-menu-seg-btn" data-action="db-view" data-view="cards" aria-pressed="${state.dbView === "cards"}">${icon("layout-grid", "icon-sm")}<span>Карточки</span></button>
            </div>
            <span class="mdb-readonly-pill" title="Только просмотр на телефоне">
              ${icon("lock", "icon-sm")}<span>Просмотр</span>
            </span>
          </div>
          ${itemsHtml}
        </div>`,
    }
  }

  function renderGraphScreen() {
    return {
      title: "Граф заметок",
      body: `
        <div class="screen-body">
          ${renderGraphSvg(true)}
          <section>
            <p class="section-label">Узлы на графе</p>
            <div class="card">
              ${Object.values(NOTES)
                .map(
                  (
                    n,
                  ) => `<button type="button" class="list-row" data-action="open-note" data-note="${n.id}">
                    ${icon("file-text")}
                    <span class="row-main"><span class="row-title">${esc(n.title)}</span><span class="row-meta">${esc(n.folder)} · ${n.tags.join(" ")}</span></span>
                    ${icon("chevron-right", "icon-sm")}
                  </button>`,
                )
                .join("")}
            </div>
          </section>
        </div>`,
    }
  }

  function renderNewTabScreen() {
    const recentNotes = ["plan-0111", "offline-checklist", "daily-16"]
      .map((id) => NOTES[id])
      .filter(Boolean)

    return {
      title: "Новая вкладка",
      crumbs: [],
      allowBack: state.historyBack.length > 0,
      body: `
        <div class="screen-body ntab-body">
          <div class="ntab-card">
            <div class="ntab-heading">Создать или открыть</div>
            <div class="card">
              <button type="button" class="list-row" data-action="create-new-note">
                <span class="mset-row-icon ntab-icon-accent">${icon("file-plus", "icon-sm")}</span>
                <span class="row-main">
                  <span class="row-title">Новая заметка</span>
                  <span class="row-meta">Пустая заметка в редакторе</span>
                </span>
                ${icon("chevron-right", "icon-sm")}
              </button>
              <button type="button" class="list-row" data-action="open-template-sheet">
                <span class="mset-row-icon">${icon("file-text", "icon-sm")}</span>
                <span class="row-main">
                  <span class="row-title">Из шаблона…</span>
                  <span class="row-meta">Встреча, проект, обзор</span>
                </span>
                ${icon("chevron-right", "icon-sm")}
              </button>
              <button type="button" class="list-row" data-action="create-daily-note">
                <span class="mset-row-icon">${icon("calendar-days", "icon-sm")}</span>
                <span class="row-main">
                  <span class="row-title">Дневная заметка</span>
                  <span class="row-meta">Открыть сегодняшнюю запись</span>
                </span>
                ${icon("chevron-right", "icon-sm")}
              </button>
              <button type="button" class="list-row" data-action="create-new-folder">
                <span class="mset-row-icon">${icon("folder-plus", "icon-sm")}</span>
                <span class="row-main">
                  <span class="row-title">Новая папка</span>
                  <span class="row-meta">Создать в корне хранилища</span>
                </span>
                ${icon("chevron-right", "icon-sm")}
              </button>
              <button type="button" class="list-row" data-action="go-search">
                <span class="mset-row-icon">${icon("search", "icon-sm")}</span>
                <span class="row-main">
                  <span class="row-title">Перейти к файлу…</span>
                  <span class="row-meta">Поиск по названиям и тексту</span>
                </span>
                ${icon("chevron-right", "icon-sm")}
              </button>
              <button type="button" class="list-row" data-action="open-desktop-only">
                <span class="mset-row-icon">${icon("layout-grid", "icon-sm")}</span>
                <span class="row-main">
                  <span class="row-title">Новый холст</span>
                  <span class="row-meta">Открывается на компьютере</span>
                </span>
                <span class="mtree-badge">ПК</span>
              </button>
            </div>
          </div>

          <div class="ntab-card">
            <div class="ntab-heading">Недавние</div>
            <div class="card">
              ${recentNotes
                .map(
                  (n) => `<button type="button" class="list-row" data-action="open-note" data-note="${esc(n.id)}">
                    ${icon("file-text", "icon-sm")}
                    <span class="row-main">
                      <span class="row-title">${esc(n.title)}</span>
                      <span class="row-meta">${esc(n.folder)} · ${esc(n.updated)}</span>
                    </span>
                    ${icon("chevron-right", "icon-sm")}
                  </button>`,
                )
                .join("")}
            </div>
          </div>
        </div>`,
    }
  }

  function renderDesktopOnly() {
    const item = state.desktopOnlyItem
    return {
      title: item.title,
      allowBack: true,
      crumbs: [
        { kind: "folder", label: "Хранилище", path: ["Хранилище"], current: false },
        { kind: "folder", label: "Проекты", path: ["Хранилище", "Проекты"], current: false },
        {
          kind: "folder",
          label: "Android",
          path: ["Хранилище", "Проекты", "Android"],
          current: false,
        },
        { kind: "item", label: item.title, current: true },
      ],
      body: `
        <div class="screen-body no-island-pad" style="justify-content:center;">
          <div class="card card-pad" style="display:flex;flex-direction:column;align-items:center;text-align:center;gap:12px;padding:24px 18px;">
            ${icon("monitor", "icon-lg")}
            <h3 style="margin:0;font-size:18px;">Открывается на компьютере</h3>
            <p class="row-meta" style="white-space:normal;font-size:14px;line-height:1.45;">
              ${esc(item.kind)} «${esc(item.title)}» недоступен для редактирования на телефоне. Файл сохранён в хранилище без изменений.
            </p>
            <button type="button" class="touch-btn touch-btn-primary" style="width:100%;" data-action="copy-desktop-link">
              ${icon(state.copiedLink ? "check" : "copy", "icon-sm")}
              ${state.copiedLink ? "Ссылка скопирована" : "Скопировать ссылку"}
            </button>
            <button type="button" class="touch-btn touch-btn-secondary" style="width:100%;" data-action="back">
              Вернуться к списку
            </button>
          </div>
        </div>`,
      hideIsland: true,
    }
  }

  // ── Side Panels (desktop-like sections + refined bottom pill section switcher) ──

  function compareTreeNodes(a, b) {
    switch (state.filesSort) {
      case "name-desc":
        return b.name.localeCompare(a.name, "ru")
      case "created-desc":
        return (b.createdAt || 0) - (a.createdAt || 0)
      case "created-asc":
        return (a.createdAt || 0) - (b.createdAt || 0)
      case "modified-desc":
        return (b.modifiedAt || 0) - (a.modifiedAt || 0)
      case "modified-asc":
        return (a.modifiedAt || 0) - (b.modifiedAt || 0)
      case "custom":
        return (a.manualOrder || 0) - (b.manualOrder || 0)
      case "name-asc":
      default:
        return a.name.localeCompare(b.name, "ru")
    }
  }

  function sortTreeNodes(nodes) {
    const folders = nodes.filter((n) => n.type === "folder").sort(compareTreeNodes)
    const files = nodes.filter((n) => n.type !== "folder").sort(compareTreeNodes)
    return [...folders, ...files]
  }

  function hasTypeFilterRestriction() {
    return Object.values(state.filesTypeFilter).some((v) => !v)
  }

  function isTreeFilterActive() {
    return state.filesSort !== "name-asc" || hasTypeFilterRestriction()
  }

  function filterTreeNodes(nodes, query) {
    const q = (query || "").trim().toLowerCase()
    const typeRestricted = hasTypeFilterRestriction()
    const out = []
    for (const node of nodes) {
      if (node.type === "folder") {
        const folderMatches = q && node.name.toLowerCase().includes(q)
        const filteredChildren = filterTreeNodes(node.children || [], folderMatches ? "" : q)
        if (q) {
          if (folderMatches || filteredChildren.length > 0) {
            out.push({ ...node, children: filteredChildren, _forceOpen: true })
          }
        } else if (!typeRestricted || filteredChildren.length > 0) {
          out.push({ ...node, children: filteredChildren })
        }
      } else {
        const kind = node.fileKind || "note"
        if (!state.filesTypeFilter[kind]) continue
        if (q && !node.name.toLowerCase().includes(q)) continue
        out.push(node)
      }
    }
    return out
  }

  function collectFolderIds(nodes, out = []) {
    for (const n of nodes) {
      if (n.type === "folder") {
        out.push(n.id)
        if (n.children) collectFolderIds(n.children, out)
      }
    }
    return out
  }

  function fileKindIcon(node) {
    if (node.fileKind === "database") return "table-2"
    if (node.fileKind === "canvas") return "monitor"
    if (node.fileKind === "sketch") return "pen-tool"
    return "file-text"
  }

  function renderFileTreeNodes(nodes, depth = 0) {
    return sortTreeNodes(nodes)
      .map((node) => {
        if (node.type === "folder") {
          const isOpen = Boolean(node._forceOpen || state.expandedFolders[node.id])
          const childCount = node.children ? node.children.length : 0
          const childrenHtml =
            isOpen && node.children
              ? `<div class="mtree-children">${renderFileTreeNodes(node.children, depth + 1)}</div>`
              : ""
          return `
            <div class="mtree-branch">
              <div class="mtree-row mtree-folder" role="treeitem" aria-expanded="${isOpen}">
                <button type="button" class="mtree-row-main" data-action="tree-toggle-folder" data-folder-id="${node.id}">
                  <span class="mtree-chevron ${isOpen ? "is-open" : ""}">${icon("chevron-right", "icon-sm")}</span>
                  <span class="mtree-folder-icon">${icon("folder", "icon-sm")}</span>
                  <span class="mtree-label">${esc(node.name)}</span>
                  <span class="mtree-count">${childCount}</span>
                </button>
                <button type="button" class="mtree-more-btn" data-action="open-folder-actions" data-title="${esc(node.name)}" aria-label="Действия с папкой ${esc(node.name)}">
                  ${icon("ellipsis-vertical", "icon-sm")}
                </button>
              </div>
              ${childrenHtml}
            </div>`
        }
        const isActive =
          state.autoRevealFile &&
          state.screen === "note" &&
          node.noteId &&
          node.noteId === state.currentNoteId &&
          node.id === "file-plan"
        const actionAttr = node.action
          ? `data-action="${node.action}"`
          : `data-action="open-note" data-note="${node.noteId || "plan-0111"}"`
        const badgeHtml = node.badge ? `<span class="mtree-badge">${esc(node.badge)}</span>` : ""
        return `
          <div class="mtree-row mtree-file ${isActive ? "is-active" : ""}" role="treeitem">
            <button type="button" class="mtree-row-main" ${actionAttr}>
              <span class="mtree-file-icon">${icon(fileKindIcon(node), "icon-sm")}</span>
              <span class="mtree-label">${esc(node.name)}</span>
              ${badgeHtml}
            </button>
            <button type="button" class="mtree-more-btn" data-action="open-item-actions" data-title="${esc(node.name)}" aria-label="Действия с файлом ${esc(node.name)}">
              ${icon("ellipsis-vertical", "icon-sm")}
            </button>
          </div>`
      })
      .join("")
  }

  function renderPanelSearchRow(sectionId, placeholder, trailingHtml = "") {
    const val = state.sectionSearch[sectionId] || ""
    return `
      <div class="panel-search-row">
        <div class="panel-search-field">
          ${icon("search", "icon-sm")}
          <input id="panel-section-search" data-section-search="${sectionId}" type="search" value="${esc(val)}" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" />
        </div>
        ${trailingHtml}
      </div>`
  }

  function renderPanelTopSearch(sectionId) {
    if (!sectionId) return ""
    if (sectionId === "files") {
      const actionsHtml = `
        <button type="button" class="panel-search-btn ${isTreeFilterActive() ? "is-active" : ""}" data-action="open-tree-filter-sheet" aria-label="Сортировка и фильтр" title="Сортировка и фильтр">
          ${icon("sliders-horizontal", "icon-sm")}
        </button>
        <button type="button" class="panel-search-btn" data-action="open-create-menu" aria-label="Создать" title="Создать">
          ${icon("plus", "icon-sm")}
        </button>`
      const activeChips = []
      if (state.filesSort !== "name-asc") {
        const opt = TREE_SORT_OPTIONS.find((o) => o.id === state.filesSort)
        if (opt) activeChips.push(opt.label)
      }
      if (hasTypeFilterRestriction()) activeChips.push("Фильтр по типам")
      const filterStrip = activeChips.length
        ? `<div class="mtree-active-filters">
            ${activeChips.map((c) => `<span class="mtree-filter-pill">${esc(c)}</span>`).join("")}
            <button type="button" class="mtree-filter-reset" data-action="tree-filter-reset">Сбросить</button>
          </div>`
        : ""
      return `${renderPanelSearchRow("files", "Поиск файлов…", actionsHtml)}${filterStrip}`
    }
    if (sectionId === "tags") {
      const sortBtn = `
        <button type="button" class="panel-search-btn ${state.tagsSort === "name" ? "is-active" : ""}" data-action="open-tags-sort-sheet" aria-label="Порядок тегов" title="Порядок тегов">
          ${icon("arrow-up-down", "icon-sm")}
        </button>`
      return renderPanelSearchRow("tags", "Поиск тегов", sortBtn)
    }
    if (sectionId === "properties") return ""
    const placeholders = {
      favorites: "Поиск в избранном",
      databases: "Поиск баз данных",
      archive: "Найти заметку в архиве…",
      graph: "Поиск в графе",
      properties: "Поиск свойств",
      links: "Поиск ссылок",
      attachments: "Поиск вложений",
      history: "Дата или событие…",
    }
    return renderPanelSearchRow(sectionId, placeholders[sectionId] || "Поиск…")
  }

  function renderPanelSectionContent(sectionId) {
    const note = NOTES[state.currentNoteId] || NOTES["plan-0111"]
    const q = (state.sectionSearch[sectionId] || "").trim().toLowerCase()

    if (!sectionId) {
      return `<div class="empty-box">
        ${icon("panel-left", "icon-lg")}
        <strong style="color:var(--color-fg);">Нет разделов</strong>
        <p style="margin:0;font-size:13px;">Удерживайте раздел в списке другой панели, чтобы перенести его сюда.</p>
      </div>`
    }

    if (sectionId === "files") {
      if (state.mode === "empty") {
        return `
          <div class="empty-box">
            ${icon("folder", "icon-lg")}
            <strong style="color:var(--color-fg);">Хранилище пусто</strong>
            <p style="margin:0;font-size:13px;">Создайте первую заметку кнопкой «+» на островке внизу.</p>
          </div>`
      }

      const filteredTree = filterTreeNodes(FILE_TREE, q)
      return filteredTree.length
        ? `<div class="tree-list" role="tree" aria-label="Файлы хранилища">
            ${renderFileTreeNodes(filteredTree, 0)}
          </div>`
        : `<div class="empty-box">${icon("search", "icon-lg")}<span>Ничего не найдено</span></div>`
    }

    if (sectionId === "tags") {
      const list = TAGS_DATA.filter((t) => !q || t.name.toLowerCase().includes(q)).sort((a, b) =>
        state.tagsSort === "name" ? a.name.localeCompare(b.name, "ru") : b.count - a.count,
      )
      return list.length
        ? `<div class="card">
            ${list
              .map(
                (
                  t,
                ) => `<button type="button" class="list-row" data-action="search-by-tag" data-tag="${esc(t.name)}">
                  ${icon("hash", "icon-sm")}
                  <span class="row-main"><span class="row-title">${esc(t.name)}</span></span>
                  <span class="badge">${t.count}</span>
                </button>`,
              )
              .join("")}
          </div>`
        : `<div class="empty-box">${icon("hash", "icon-lg")}<span>Теги не найдены</span></div>`
    }

    if (sectionId === "favorites") {
      const favs = Object.values(NOTES).filter(
        (n) =>
          n.favorite &&
          (!q || n.title.toLowerCase().includes(q) || n.folder.toLowerCase().includes(q)),
      )
      return favs.length
        ? `<div class="card">
            ${favs
              .map(
                (
                  n,
                ) => `<button type="button" class="list-row" data-action="open-note" data-note="${n.id}">
                  ${icon("star", "icon-sm")}
                  <span class="row-main"><span class="row-title">${esc(n.title)}</span><span class="row-meta">${esc(n.folder)}</span></span>
                </button>`,
              )
              .join("")}
          </div>`
        : `<div class="empty-box">${icon("star", "icon-lg")}<span>Ничего не найдено</span></div>`
    }

    if (sectionId === "databases") {
      const dbs = DATABASES_LIST.filter(
        (d) => !q || d.title.toLowerCase().includes(q) || d.folder.toLowerCase().includes(q),
      )
      return dbs.length
        ? `<div class="mdb-panel-list">
            ${dbs
              .map(
                (d) => `<div class="mdb-panel-row">
                  <button type="button" class="mdb-panel-main" data-action="open-database">
                    <span class="mdb-panel-icon">${icon("table-2", "icon-sm")}</span>
                    <span class="row-main">
                      <span class="row-title">${esc(d.title)}</span>
                      <span class="row-meta">${esc(d.folder)} · ${d.rows}</span>
                    </span>
                  </button>
                  <button type="button" class="mtree-more-btn" data-action="open-item-actions" data-title="${esc(d.title)}" aria-label="Действия с коллекцией ${esc(d.title)}">
                    ${icon("ellipsis-vertical", "icon-sm")}
                  </button>
                </div>`,
              )
              .join("")}
          </div>`
        : `<div class="empty-box">${icon("table-2", "icon-lg")}<span>Базы данных не найдены</span></div>`
    }

    if (sectionId === "archive") {
      const items = ARCHIVE_NOTES.filter(
        (a) => !q || a.title.toLowerCase().includes(q) || a.archivedAt.toLowerCase().includes(q),
      )
      const staging = state.stagingFiles.filter(
        (f) => !q || f.name.toLowerCase().includes(q) || f.origin.toLowerCase().includes(q),
      )
      const stagingHtml = staging.length
        ? `<div style="margin-bottom:12px;">
            <p class="section-label" style="margin:0 0 6px;">Восстановлено после сбоя</p>
            <p class="row-meta" style="white-space:normal;margin:0 0 8px;">
              Эти файлы остались недозаписанными, когда приложение закрылось неожиданно. Верните копию, чтобы сохранить файл; ничего не заменяется.
            </p>
            <div style="display:flex;flex-direction:column;gap:8px;">
              ${staging
                .map(
                  (f) => `<div class="card card-pad" style="display:flex;flex-direction:column;gap:8px;">
                    <div style="display:flex;align-items:flex-start;gap:8px;">
                      ${icon("file-text", "icon-sm")}
                      <div class="row-main">
                        <span class="row-title">${esc(f.name)}</span>
                        <span class="row-meta">${esc(f.origin)} · Восстановлено ${esc(f.recoveredAt)}</span>
                      </div>
                    </div>
                    <p class="row-meta" style="white-space:normal;font-size:13px;background:var(--color-surface-sunken);padding:8px 10px;border-radius:var(--radius-sm);margin:0;">${esc(f.preview)}</p>
                    <div style="display:flex;gap:8px;flex-wrap:wrap;">
                      <button type="button" class="touch-btn touch-btn-secondary" style="flex:1;min-height:44px;" data-action="restore-staging-file" data-id="${esc(f.id)}">Вернуть как копию</button>
                      <button type="button" class="touch-btn touch-btn-danger" style="min-height:44px;" data-action="delete-staging-file" data-id="${esc(f.id)}">Удалить</button>
                    </div>
                  </div>`,
                )
                .join("")}
            </div>
          </div>`
        : ""
      const archiveHtml = items.length
        ? `<div class="card">
            ${items
              .map(
                (
                  a,
                ) => `<button type="button" class="list-row" data-action="open-note" data-note="${a.noteId}">
                  ${icon("archive", "icon-sm")}
                  <span class="row-main"><span class="row-title">${esc(a.title)}</span><span class="row-meta">В архиве с ${esc(a.archivedAt)}</span></span>
                </button>`,
              )
              .join("")}
          </div>`
        : !staging.length
          ? `<div class="empty-box">${icon("archive", "icon-lg")}<span>В архиве ничего не найдено</span></div>`
          : ""
      return `${stagingHtml}${archiveHtml}`
    }

    if (sectionId === "graph") {
      return `
        ${renderGraphSvg(false, q)}
        <button type="button" class="touch-btn touch-btn-primary" style="width:100%;min-height:46px;" data-action="open-graph">
          ${icon("share-2", "icon-sm")} Открыть граф
        </button>`
    }

    if (sectionId === "properties") {
      const propRows = [
        {
          icon: "tag",
          name: "Статус",
          valueHtml: `<span class="phone-prop-pill">В работе</span>`,
        },
        {
          icon: "calendar-days",
          name: "Дата релиза",
          valueHtml: `<span class="phone-prop-val">2026-12-20</span>`,
        },
        {
          icon: "check",
          name: "Готово к проверке",
          valueHtml: `<input type="checkbox" checked class="phone-prop-check" aria-label="Готово к проверке" />`,
        },
        {
          icon: "hash",
          name: "Теги",
          valueHtml: `<span class="phone-prop-tags"><span class="phone-prop-pill">#android</span><span class="phone-prop-pill">#релиз</span></span>`,
        },
      ]

      return `
        <div class="phone-info-panel">
          <div class="phone-info-header">
            <div class="phone-info-title-group">
              <span class="phone-info-title">Свойства</span>
              <span class="phone-info-count">${propRows.length}</span>
            </div>
            <button type="button" class="touch-btn" data-action="item-act" data-msg="Добавление свойства" aria-label="Добавить свойство">
              ${icon("plus", "icon-sm")}
            </button>
          </div>

          <div class="phone-info-rows">
            ${propRows
              .map(
                (p) => `<div class="phone-prop-row">
                  <span class="phone-prop-key">
                    ${icon(p.icon, "icon-sm")}
                    <span class="phone-prop-key-text">${esc(p.name)}</span>
                  </span>
                  <span class="phone-prop-val-wrap">${p.valueHtml}</span>
                </div>`,
              )
              .join("")}
          </div>

          <button type="button" class="phone-add-prop-btn" data-action="item-act" data-msg="Добавление свойства">
            ${icon("plus", "icon-sm")}
            <span>Добавить свойство</span>
          </button>

          <details class="phone-metadata-details">
            <summary class="phone-metadata-summary">
              <span>МЕТАДАННЫЕ</span>
              ${icon("chevron-down", "icon-sm")}
            </summary>
            <div class="phone-metadata-body">
              <div class="phone-meta-row">
                <span class="phone-meta-label">Тип</span>
                <span class="phone-meta-val">Заметка</span>
              </div>
              <div class="phone-meta-row">
                <span class="phone-meta-label">Создано</span>
                <span class="phone-meta-val">15 дек. 2026</span>
              </div>
              <div class="phone-meta-row">
                <span class="phone-meta-label">Изменено</span>
                <span class="phone-meta-val">Сегодня, 14:20</span>
              </div>
              <div class="phone-meta-row">
                <span class="phone-meta-label">ID</span>
                <span class="phone-meta-id-wrap">
                  <code class="phone-meta-code">${esc(note.id)}</code>
                  <button type="button" class="phone-meta-copy" data-action="item-act" data-msg="ID скопирован" aria-label="Скопировать ID">
                    ${icon("copy", "icon-sm")}
                  </button>
                </span>
              </div>
            </div>
          </details>
        </div>`
    }

    if (sectionId === "links") {
      const outgoing = [
        { id: "offline-checklist", title: "Чек-лист офлайн-режима", meta: "Проекты / Android" },
        { id: "daily-16", title: "17 декабря 2026", meta: "Дневник" },
      ]
      const incoming = [
        {
          id: "daily-16",
          title: "17 декабря 2026",
          meta: "Дневник · «Проверить новую навигацию…»",
        },
        {
          id: "offline-checklist",
          title: "Чек-лист офлайн-режима",
          meta: "Проекты / Android · «Связано с планом 0.1.11»",
        },
      ]
      const isOutgoing = state.linksTab !== "incoming"
      const list = (isOutgoing ? outgoing : incoming).filter(
        (item) => !q || item.title.toLowerCase().includes(q) || item.meta.toLowerCase().includes(q),
      )
      const toggle = `
        <div class="panel-segmented" role="group" aria-label="Тип ссылок">
          <button type="button" class="panel-seg-btn" data-action="set-links-tab" data-tab="outgoing" aria-pressed="${isOutgoing}">Исходящие</button>
          <button type="button" class="panel-seg-btn" data-action="set-links-tab" data-tab="incoming" aria-pressed="${!isOutgoing}">Входящие</button>
        </div>`
      const body = list.length
        ? `<div class="card">
            ${list
              .map(
                (
                  item,
                ) => `<button type="button" class="list-row" data-action="open-note" data-note="${item.id}">
                  ${icon(isOutgoing ? "link-2" : "corner-up-left", "icon-sm")}
                  <span class="row-main"><span class="row-title">${esc(item.title)}</span><span class="row-meta">${esc(item.meta)}</span></span>
                </button>`,
              )
              .join("")}
          </div>`
        : `<div class="empty-box">${icon("link-2", "icon-lg")}<span>Ссылки не найдены</span></div>`
      return `${toggle}${body}`
    }

    if (sectionId === "attachments") {
      const rawAtts =
        note.attachments && note.attachments.length
          ? note.attachments
          : NOTES["plan-0111"].attachments
      const atts = rawAtts.filter((a) => !q || a.name.toLowerCase().includes(q))
      return atts.length
        ? `<div style="display:flex;flex-direction:column;gap:8px;">
            ${atts
              .map((a) => {
                if (a.kind === "image") {
                  return `<div class="attachment-card">
                    <span class="att-thumb" aria-hidden="true">
                      <svg width="36" height="36" viewBox="0 0 36 36" fill="none">
                        <rect width="36" height="36" fill="var(--color-accent-soft)"/>
                        <circle cx="12" cy="12" r="3" fill="var(--color-accent)"/>
                        <path d="M4 28l9-10 7 7 5-5 7 8H4z" fill="var(--color-accent)" opacity="0.55"/>
                      </svg>
                    </span>
                    <span class="row-main"><span class="row-title">${esc(a.name)}</span><span class="row-meta">${esc(a.size)} · на телефоне</span></span>
                  </div>`
                }
                if (a.state === "remote") {
                  return `<div class="attachment-card att-row-remote">
                    <span class="att-thumb">${icon("download", "icon-sm")}</span>
                    <span class="row-main"><span class="row-title">${esc(a.name)}</span><span class="row-meta">${esc(a.size)} · не загружен</span></span>
                    <button type="button" class="touch-btn touch-btn-secondary" data-action="download-attachment" data-id="${a.id}" aria-label="Загрузить ${esc(a.name)}">
                      ${icon("download", "icon-sm")}
                    </button>
                  </div>`
                }
                if (a.state === "missing") {
                  return `<div class="attachment-card att-row-missing">
                    <span class="att-thumb" style="color:var(--color-danger-fg);">${icon("file-x", "icon-sm")}</span>
                    <span class="row-main"><span class="row-title">${esc(a.name)}</span><span class="row-meta" style="color:var(--color-danger-fg);">Файл отсутствует</span></span>
                  </div>`
                }
                return `<div class="attachment-card">
                  <span class="att-thumb">${icon("paperclip", "icon-sm")}</span>
                  <span class="row-main"><span class="row-title">${esc(a.name)}</span><span class="row-meta">${esc(a.size)} · на телефоне</span></span>
                </div>`
              })
              .join("")}
          </div>`
        : `<div class="empty-box">${icon("paperclip", "icon-lg")}<span>Вложения не найдены</span></div>`
    }

    // history
    const versions = NOTE_HISTORY.filter(
      (v) => !q || v.time.toLowerCase().includes(q) || v.event.toLowerCase().includes(q),
    )
    return versions.length
      ? `<div class="card">
          ${versions
            .map(
              (v) => `<div class="list-row">
                <span class="row-main"><span class="row-title">${esc(v.time)}</span><span class="row-meta">${esc(v.event)}</span></span>
                ${
                  v.current
                    ? `<span class="badge">Сейчас</span>`
                    : `<button type="button" class="touch-btn touch-btn-secondary" data-action="restore-version">Вернуть</button>`
                }
              </div>`,
            )
            .join("")}
        </div>`
      : `<div class="empty-box">${icon("clock-arrow-left", "icon-lg")}<span>Версии не найдены</span></div>`
  }

  function renderSidePanel() {
    if (!state.openPanel) return ""
    const side = state.openPanel
    const sections = side === "left" ? state.leftSections : state.rightSections
    let activeId = side === "left" ? state.activeLeftSection : state.activeRightSection
    if (!sections.includes(activeId)) {
      activeId = sections[0] || null
      if (side === "left") state.activeLeftSection = activeId
      else state.activeRightSection = activeId
    }

    const activeMeta = activeId ? SECTION_META[activeId] : null
    const pillLabel = activeMeta ? activeMeta.label : "Нет разделов"
    const pillIcon = activeMeta ? activeMeta.icon : side === "left" ? "panel-left" : "panel-right"

    const sectionListPopover = state.sectionListOpen
      ? `<div class="section-list-popover" role="listbox" aria-label="Выбор раздела панели">
          ${
            sections.length
              ? sections
                  .map((id) => {
                    const m = SECTION_META[id]
                    const isCurrent = id === activeId
                    return `<button type="button" class="section-list-item" role="option" aria-selected="${isCurrent}" data-action="panel-section" data-side="${side}" data-section="${id}">
                      ${icon(m.icon, "icon-sm")}
                      <span class="section-list-item-label">${esc(m.label)}</span>
                      ${isCurrent ? icon("check", "icon-sm") : ""}
                    </button>`
                  })
                  .join("")
              : `<div class="section-list-hint" style="padding:10px 6px;">Нет разделов в этой панели</div>`
          }
          ${
            sections.length
              ? `<p class="section-list-hint">Удерживайте пункт (0,5 с), чтобы перенести в другую панель</p>`
              : ""
          }
        </div>`
      : ""

    const movePopover =
      state.sectionMenu && state.sectionMenu.side === side
        ? (() => {
            const m = SECTION_META[state.sectionMenu.sectionId]
            const targetSide = side === "left" ? "right" : "left"
            const targetLabel =
              targetSide === "right" ? "Перенести в правую панель" : "Перенести в левую панель"
            return `
              <div class="section-move-popover" role="menu" aria-label="Действия с разделом ${esc(m.label)}">
                <div class="section-move-label">Раздел «${esc(m.label)}»</div>
                <button type="button" class="touch-btn touch-btn-secondary" style="width:100%;justify-content:flex-start;" data-action="move-section" data-section="${m.id}" data-target="${targetSide}">
                  ${icon(targetSide === "right" ? "panel-right" : "panel-left", "icon-sm")} ${targetLabel}
                </button>
                <button type="button" class="touch-btn" style="width:100%;justify-content:flex-start;" data-action="close-section-menu">
                  Отмена
                </button>
              </div>`
          })()
        : ""

    const topSearchHtml = renderPanelTopSearch(activeId)
    const curVault = state.vaults.find((v) => v.id === state.activeVaultId) || state.vaults[0]
    const vaultMeta = curVault.meta || vaultCountsText()
    const vaultPinnedHtml =
      activeId === "files"
        ? `<div class="panel-vault-pinned">
            <button type="button" class="mtree-vault-bar mtree-vault-bar-bottom" data-action="open-vault-sheet" aria-label="Хранилище ${esc(curVault.name)}">
              <span class="mtree-vault-icon">${icon("hard-drive", "icon-sm")}</span>
              <span class="row-main">
                <span class="mtree-vault-name">${esc(curVault.name)}</span>
                <span class="mtree-vault-meta">${esc(vaultMeta)}</span>
              </span>
              ${icon("chevron-down", "icon-sm")}
            </button>
          </div>`
        : ""

    return `
      <div class="panel-backdrop side-${side}" data-action="panel-backdrop-close" role="dialog" aria-modal="true" aria-label="${side === "left" ? "Левая боковая панель" : "Правая боковая панель"}">
        <aside class="side-panel side-${side}" data-stop="true">
          ${topSearchHtml ? `<div class="panel-top-search">${topSearchHtml}</div>` : ""}
          <div class="side-panel-body">
            ${renderPanelSectionContent(activeId)}
          </div>
          <div class="panel-bottom">
            ${vaultPinnedHtml}
            <div class="panel-switcher-wrap">
              ${sectionListPopover}
              ${movePopover}
              <button type="button" class="section-pill-btn" data-action="toggle-section-list" aria-haspopup="listbox" aria-expanded="${state.sectionListOpen}" aria-label="Раздел панели: ${esc(pillLabel)}">
                <span class="section-pill-main">
                  ${icon(pillIcon, "icon-sm")}
                  <span>${esc(pillLabel)}</span>
                </span>
                <span class="section-pill-chevron">${icon("chevrons-up-down", "icon-sm")}</span>
              </button>
            </div>
          </div>
        </aside>
      </div>`
  }

  // ── Sheets & Dialogs ──────────────────────────────────────────────────────

  function renderSheet() {
    if (!state.sheet) return ""
    const s = state.sheet
    let title = ""
    let body = ""
    let footer = ""

    if (s.type === "create-menu") {
      title = "Создать"
      body = `
        <div class="phone-sheet-list">
          <button type="button" class="phone-sheet-row" data-action="create-new-note">
            ${icon("file-plus", "icon-sm")}<span>Новая заметка</span>
          </button>
          <button type="button" class="phone-sheet-row" data-action="open-template-sheet">
            ${icon("file-text", "icon-sm")}<span>Из шаблона…</span>
          </button>
          <button type="button" class="phone-sheet-row" data-action="create-new-folder">
            ${icon("folder-plus", "icon-sm")}<span>Новая папка</span>
          </button>
          <button type="button" class="phone-sheet-row" data-action="create-daily-note">
            ${icon("calendar-days", "icon-sm")}<span>Дневная заметка</span>
          </button>
        </div>`
    } else if (s.type === "template-picker") {
      title = "Заметка из шаблона"
      body = `
        <div class="phone-sheet-list">
          <button type="button" class="phone-sheet-row" data-action="create-from-template" data-tpl="meeting">
            ${icon("file-text", "icon-sm")}<span>Встреча</span>
          </button>
          <button type="button" class="phone-sheet-row" data-action="create-from-template" data-tpl="project">
            ${icon("file-text", "icon-sm")}<span>Проект</span>
          </button>
          <button type="button" class="phone-sheet-row" data-action="create-from-template" data-tpl="weekly">
            ${icon("file-text", "icon-sm")}<span>Еженедельный обзор</span>
          </button>
        </div>`
    } else if (s.type === "app-menu") {
      title = "Меню"
      const note = NOTES[state.currentNoteId] || NOTES["plan-0111"]
      const isLive = !state.readingMode && !state.sourceMode
      const panelsRowHtml = `
        <div class="phone-menu-panels-grid" role="group" aria-label="Боковые панели">
          <button type="button" class="phone-menu-panel-tile" data-action="open-left-panel">
            ${icon("panel-left", "icon-sm")}<span>Левая панель</span>
          </button>
          <button type="button" class="phone-menu-panel-tile" data-action="open-right-panel">
            ${icon("panel-right", "icon-sm")}<span>Правая панель</span>
          </button>
        </div>`

      const noteSectionHtml =
        state.screen === "note"
          ? `
            <div class="card">
              <button type="button" class="switch-row" role="switch" aria-checked="${state.readingMode}" data-action="toggle-reading-mode">
                <span style="display:flex;align-items:center;gap:10px;">
                  ${icon(state.readingMode ? "lock" : "lock-open", "icon-sm")}
                  <span>Режим чтения</span>
                </span>
                <span class="switch-track" data-checked="${state.readingMode}"><span class="switch-thumb"></span></span>
              </button>
              <button type="button" class="phone-sheet-row" data-action="toggle-note-favorite">
                ${icon("star", "icon-sm")}<span>${note.favorite ? "Убрать из избранного" : "В избранное"}</span>
              </button>
              <button type="button" class="phone-sheet-row" data-action="open-in-new-tab">
                ${icon("external-link", "icon-sm")}<span>Открыть в новой вкладке</span>
              </button>
              <button type="button" class="phone-sheet-row" data-action="rename-note">
                ${icon("type", "icon-sm")}<span>Переименовать</span>
              </button>
              <button type="button" class="phone-sheet-row" data-action="archive-note">
                ${icon("archive", "icon-sm")}<span>В архив</span>
              </button>
            </div>`
          : ""

      body = `
        <div class="phone-sheet-list" style="gap:10px;">
          ${panelsRowHtml}
          ${noteSectionHtml}
          <div class="phone-menu-app-tiles" role="toolbar" aria-label="Приложение">
            <button type="button" class="phone-menu-app-tile" data-action="open-help-sheet">
              ${icon("circle-help")}<span>Справка</span>
            </button>
            <button type="button" class="phone-menu-app-tile" data-action="sync-refresh-sheet">
              ${icon("refresh-cw")}<span>Обновить</span>
            </button>
            <button type="button" class="phone-menu-app-tile" data-action="go-settings">
              ${icon("settings")}<span>Настройки</span>
            </button>
          </div>
        </div>`
    } else if (s.type === "sync-status") {
      title = state.syncConfigured ? "Уведомления и синхронизация" : "Уведомления"
      const parts = renderSyncStatusSheetContent()
      body = parts.body
      footer = parts.footer
    } else if (s.type === "conflicts-list") {
      title =
        state.conflicts.length === 1
          ? "Конфликт версий"
          : `Конфликты версий (${state.conflicts.length})`
      body = state.conflicts.length
        ? `<div class="card">
            ${state.conflicts
              .map(
                (c) => `<div class="conflict-sheet-row">
                  <div class="conflict-sheet-info">
                    <span class="row-title">${esc(c.title)}</span>
                    <span class="row-meta">Изменена на двух устройствах</span>
                    <span class="conflict-sheet-hint">Обе версии сохранены</span>
                  </div>
                  <button type="button" class="touch-btn touch-btn-primary" data-action="go-conflict" data-conflict-id="${c.id}">
                    Сравнить
                  </button>
                </div>`,
              )
              .join("")}
          </div>`
        : `<div class="card empty-box" style="padding:20px 14px;">
            ${icon("circle-check", "icon-lg")}
            <span>Конфликтов нет</span>
          </div>`
    } else if (s.type === "folder-actions") {
      title = s.title || "Папка"
      body = `
        <div class="phone-sheet-list">
          <button type="button" class="phone-sheet-row" data-action="create-new-note">${icon("file-plus", "icon-sm")}<span>Новая заметка в папке</span></button>
          <button type="button" class="phone-sheet-row" data-action="create-new-folder">${icon("folder-plus", "icon-sm")}<span>Новая подпапка</span></button>
          <button type="button" class="phone-sheet-row" data-action="item-act" data-msg="Переименование папки">${icon("type", "icon-sm")}<span>Переименовать</span></button>
          <button type="button" class="phone-sheet-row" data-action="item-act" data-msg="Выберите папку назначения">${icon("folder", "icon-sm")}<span>Переместить</span></button>
          <button type="button" class="phone-sheet-row" data-action="item-act" data-msg="Папка перемещена в архив">${icon("archive", "icon-sm")}<span>В архив</span></button>
        </div>`
    } else if (s.type === "item-actions") {
      title = s.title || "Действия"
      body = `<div class="card">
        <button type="button" class="list-row" data-action="item-act" data-msg="Переименование открыто">${icon("type", "icon-sm")}<span class="row-title">Переименовать</span></button>
        <button type="button" class="list-row" data-action="item-act" data-msg="Выберите папку назначения">${icon("folder", "icon-sm")}<span class="row-title">Переместить</span></button>
        <button type="button" class="list-row" data-action="item-act" data-msg="Добавлено в избранное">${icon("star", "icon-sm")}<span class="row-title">В избранное</span></button>
        <button type="button" class="list-row" data-action="item-act" data-msg="Заметка перемещена в архив">${icon("archive", "icon-sm")}<span class="row-title">В архив</span></button>
      </div>`
    } else if (s.type === "help-about") {
      title = "Справка"
      body = `
        <div class="phone-sheet-list" style="gap:10px;">
          <button type="button" class="phone-help-docs-card" data-action="open-mobile-docs">
            <span class="phone-help-docs-icon">${icon("book-open")}</span>
            <span class="row-main">
              <span class="row-title">Руководство для Android</span>
              <span class="row-meta">Открыть документацию на сайте</span>
            </span>
            ${icon("external-link", "icon-sm")}
          </button>

          <div class="card card-pad" style="display:flex;flex-direction:column;gap:8px;">
            <p class="phone-section-heading" style="margin:0;">ЖЕСТЫ (ДОСТУПНО ОФЛАЙН)</p>
            <div class="phone-help-gesture">
              ${icon("panel-left", "icon-sm")}
              <span><strong>Свайп по экрану</strong> — открыть левую или правую панель</span>
            </div>
            <div class="phone-help-gesture">
              ${icon("folder", "icon-sm")}
              <span><strong>Тап по заголовку</strong> — показать полный путь к заметке</span>
            </div>
            <div class="phone-help-gesture">
              ${icon("chevrons-up-down", "icon-sm")}
              <span><strong>Удержание вкладки или раздела</strong> — действия и перенос</span>
            </div>
            <div class="phone-help-gesture">
              ${icon("chevron-down", "icon-sm")}
              <span><strong>Потянуть шторку вниз</strong> — закрыть меню или список</span>
            </div>
          </div>

          <div class="phone-help-version">
            Amby Notes · Android 0.1.11 · Локальное хранилище
          </div>
        </div>`
    } else if (s.type === "slash") {
      title = "Вставить блок"
      body = `<div class="card">
        <button type="button" class="list-row" data-action="insert-block" data-text="## ">${icon("heading-2", "icon-sm")}<span class="row-title">Заголовок</span></button>
        <button type="button" class="list-row" data-action="insert-block" data-text="- [ ] ">${icon("list-todo", "icon-sm")}<span class="row-title">Список задач</span></button>
        <button type="button" class="list-row" data-action="insert-block" data-text="- ">${icon("list", "icon-sm")}<span class="row-title">Маркированный список</span></button>
      </div>`
    } else if (s.type === "vault-switcher") {
      title = "Хранилища"
      body = `
        <div class="phone-sheet-list" style="gap:12px;">
          <div>
            <p class="phone-section-heading">ВЫБОР ХРАНИЛИЩА</p>
            <div class="card">
              ${state.vaults
                .map((v) => {
                  const isActive = v.id === state.activeVaultId
                  const meta = `${v.location} · ${v.meta || vaultCountsText()}`
                  return `<button type="button" class="list-row mvault-row ${isActive ? "is-active" : ""}" data-action="select-vault" data-vault-id="${esc(v.id)}" aria-pressed="${isActive}">
                    <span class="mvault-icon ${isActive ? "is-active" : ""}">${icon("hard-drive", "icon-sm")}</span>
                    <span class="row-main">
                      <span class="row-title">${esc(v.name)}</span>
                      <span class="row-meta">${esc(meta)}</span>
                    </span>
                    ${isActive ? `<span class="phone-sheet-check">${icon("check", "icon-sm")}</span>` : ""}
                  </button>`
                })
                .join("")}
            </div>
          </div>

          <div class="card">
            <button type="button" class="list-row" data-action="pick-vault-folder">
              <span class="mset-row-icon">${icon("folder-plus", "icon-sm")}</span>
              <span class="row-main">
                <span class="row-title">Выбрать папку…</span>
                <span class="row-meta">Открыть или создать хранилище</span>
              </span>
            </button>
            <button type="button" class="list-row" data-action="open-vault-manage">
              <span class="mset-row-icon">${icon("settings", "icon-sm")}</span>
              <span class="row-main">
                <span class="row-title">Настройки хранилищ</span>
                <span class="row-meta">Переименование, путь и список</span>
              </span>
              ${icon("chevron-right", "icon-sm")}
            </button>
          </div>
        </div>`
    } else if (s.type === "vault-manage") {
      title = "Настройки хранилищ"
      body = `
        <div class="phone-sheet-list" style="gap:10px;">
          ${state.vaults
            .map((v) => {
              const isActive = v.id === state.activeVaultId
              return `<div class="card card-pad" style="display:flex;flex-direction:column;gap:8px;">
                <div style="display:flex;align-items:center;gap:10px;">
                  <span class="mvault-icon ${isActive ? "is-active" : ""}">${icon("hard-drive", "icon-sm")}</span>
                  <div class="row-main">
                    <span class="row-title">${esc(v.name)} ${isActive ? `<span class="mtree-filter-pill" style="margin-left:6px;">Активно</span>` : ""}</span>
                    <span class="row-meta">${esc(v.location)}</span>
                  </div>
                </div>
                <div style="display:flex;gap:8px;">
                  <button type="button" class="touch-btn touch-btn-secondary" style="flex:1;min-height:40px;" data-action="item-act" data-msg="Переименование хранилища «${esc(v.name)}»">Переименовать</button>
                  ${
                    !isActive
                      ? `<button type="button" class="touch-btn touch-btn-danger" style="min-height:40px;" data-action="remove-vault" data-vault-id="${esc(v.id)}">Убрать</button>`
                      : ""
                  }
                </div>
              </div>`
            })
            .join("")}
          <button type="button" class="touch-btn touch-btn-secondary" style="width:100%;min-height:46px;" data-action="pick-vault-folder">
            ${icon("folder-plus", "icon-sm")} Выбрать папку…
          </button>
        </div>`
    } else if (s.type === "tree-filter") {
      title = "Сортировка и вид"
      body = `
        <div class="phone-sheet-list" style="gap:14px;">
          <div>
            <p class="phone-section-heading">СОРТИРОВКА</p>
            <div class="mfilter-sort-grid">
              ${TREE_SORT_OPTIONS.map((opt) => {
                const active = state.filesSort === opt.id
                return `<button type="button" class="mfilter-pill-btn" data-action="set-tree-sort" data-sort="${opt.id}" aria-pressed="${active}">
                  <span>${esc(opt.label)}</span>
                </button>`
              }).join("")}
            </div>
          </div>

          <div>
            <div class="sheet-section-head" style="margin-bottom:6px;">
              <p class="phone-section-heading" style="margin:0;">ТИПЫ ФАЙЛОВ</p>
              <button type="button" class="sheet-link-btn" data-action="tree-type-show-all">Показать все</button>
            </div>
            <div class="mfilter-chips-wrap">
              ${FILE_TYPE_FILTERS.map((ft) => {
                const checked = Boolean(state.filesTypeFilter[ft.id])
                return `<button type="button" class="mfilter-chip" role="checkbox" aria-checked="${checked}" data-action="toggle-tree-type" data-kind="${ft.id}">
                  ${checked ? icon("check", "icon-sm") : ""}
                  <span>${esc(ft.label)}</span>
                </button>`
              }).join("")}
            </div>
          </div>

          <div class="card">
            <button type="button" class="switch-row" role="switch" aria-checked="${state.autoRevealFile}" data-action="toggle-auto-reveal">
              <span>Показывать текущий файл</span>
              <span class="switch-track" data-checked="${state.autoRevealFile}"><span class="switch-thumb"></span></span>
            </button>
          </div>

          <div class="phone-menu-panels-grid">
            <button type="button" class="phone-menu-panel-tile" data-action="tree-expand-all">
              ${icon("chevrons-up-down", "icon-sm")}<span>Развернуть все</span>
            </button>
            <button type="button" class="phone-menu-panel-tile" data-action="tree-collapse-all">
              ${icon("chevrons-down-up", "icon-sm")}<span>Свернуть все</span>
            </button>
          </div>
        </div>`
    } else if (s.type === "tags-sort") {
      title = "Порядок тегов"
      body = `
        <div class="card">
          <button type="button" class="list-row" data-action="set-tags-sort" data-sort="name" aria-pressed="${state.tagsSort === "name"}">
            <span class="row-main"><span class="row-title">По названию</span></span>
            ${state.tagsSort === "name" ? `<span style="color:var(--color-accent-fg);">${icon("check", "icon-sm")}</span>` : ""}
          </button>
          <button type="button" class="list-row" data-action="set-tags-sort" data-sort="count" aria-pressed="${state.tagsSort === "count"}">
            <span class="row-main"><span class="row-title">По числу заметок</span></span>
            ${state.tagsSort === "count" ? `<span style="color:var(--color-accent-fg);">${icon("check", "icon-sm")}</span>` : ""}
          </button>
        </div>`
    } else if (s.type === "wikilink") {
      title = "Ссылка на заметку"
      body = `<div class="card">
        ${Object.values(NOTES)
          .map(
            (n) =>
              `<button type="button" class="list-row" data-action="insert-block" data-text="[[${esc(n.title)}]]">${icon("file-text", "icon-sm")}<span class="row-title">${esc(n.title)}</span></button>`,
          )
          .join("")}
      </div>`
    } else if (s.type === "tabs-list") {
      title = `Открытые вкладки (${state.openTabs.length})`
      body = state.openTabs.length
        ? `<div class="card">
            ${state.openTabs
              .map((id) => {
                const n = NOTES[id]
                if (!n) return ""
                const isActive = state.screen === "note" && state.currentNoteId === id
                return `<div class="tab-sheet-row ${isActive ? "is-active" : ""}">
                  <button type="button" class="tab-sheet-open-btn" data-action="switch-tab" data-note="${esc(id)}" aria-current="${isActive ? "page" : "false"}">
                    ${icon(id.startsWith("daily-") ? "calendar-days" : "file-text", "icon-sm")}
                    <span class="row-main">
                      <span class="row-title">${esc(n.title || "Без названия")}</span>
                      <span class="row-meta">${esc(n.folder || "Хранилище")}</span>
                    </span>
                  </button>
                  <button type="button" class="touch-btn" data-action="close-tab" data-note="${esc(id)}" aria-label="Закрыть вкладку ${esc(n.title || "Без названия")}">
                    ${icon("x", "icon-sm")}
                  </button>
                </div>`
              })
              .join("")}
          </div>`
        : `<div class="card empty-box" style="padding:20px 14px;">
            ${icon("file-text", "icon-lg")}
            <span>Нет открытых вкладок</span>
          </div>`
      if (state.openTabs.length > 0) {
        footer = `
          <div class="tab-sheet-footer">
            <button type="button" class="touch-btn touch-btn-danger" style="width:100%;" id="btn-close-all-tabs" data-action="close-all-tabs">
              Закрыть все
            </button>
          </div>`
      }
    }

    return `
      <div class="sheet-backdrop" data-action="backdrop-close" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="sheet-panel" data-stop="true">
          <div class="sheet-handle"></div>
          <div class="sheet-body">${body}</div>
          ${footer}
        </div>
      </div>`
  }

  function renderDialog() {
    if (!state.dialog) return ""
    const d = state.dialog
    return `
      <div class="dialog-backdrop" role="alertdialog" aria-modal="true" aria-label="${esc(d.title)}">
        <div class="dialog-card">
          <h3 style="margin:0;font-size:17px;">${esc(d.title)}</h3>
          <p class="row-meta" style="white-space:normal;font-size:14px;line-height:1.45;">${esc(d.desc)}</p>
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px;">
            <button type="button" class="touch-btn touch-btn-secondary" data-action="dialog-cancel">Отмена</button>
            <button type="button" class="touch-btn ${d.destructive ? "touch-btn-danger" : "touch-btn-primary"}" data-action="dialog-confirm">${esc(d.confirmLabel)}</button>
          </div>
        </div>
      </div>`
  }

  // ── Persistent Phone Shell & Smooth Layer Updates ────────────────────────
  let shellMounted = false
  let lastScreenKey = ""
  let lastActiveTabId = null
  let prevPathExpanded = false
  let panelCloseTimer = null
  let sheetCloseTimer = null
  let tabStripInitialDone = false

  function ensurePhoneShell() {
    if (shellMounted) return
    const phone = document.getElementById("phone")
    if (!phone) return
    phone.innerHTML = `
      <div class="status-bar" id="status-bar" aria-hidden="true">
        <span>23:25</span>
        <span id="status-bar-net">5G · 84%</span>
      </div>
      <div id="offline-strip-slot"></div>
      <div class="screen-viewport" id="screen-viewport">
        <div class="header-island-wrap" id="header-island-wrap">
          <header class="header-islands-row" id="header-islands-row">
            <div class="header-island header-nav-island is-hidden" id="header-nav-island" role="group" aria-label="История переходов">
              <button type="button" class="touch-btn header-nav-btn" id="btn-header-back" data-action="back" aria-label="Назад по истории">
                ${icon("arrow-left", "icon-sm")}
              </button>
              <button type="button" class="touch-btn header-nav-btn" id="btn-header-forward" data-action="forward" aria-label="Вперёд по истории">
                ${icon("arrow-right", "icon-sm")}
              </button>
            </div>
            <div class="header-island header-title-island" id="header-title-island">
              <button type="button" class="header-title-trigger" id="btn-header-title" data-action="expand-path" aria-expanded="false">
                <h2 class="header-title" id="header-title-text"></h2>
              </button>
              <div class="header-path-bar" id="header-path-bar" aria-hidden="true">
                <nav class="header-breadcrumbs" id="header-breadcrumbs" aria-label="Путь к заметке или папке"></nav>
                <button type="button" class="touch-btn header-path-close" id="btn-path-close" data-action="collapse-path" aria-label="Свернуть путь">
                  ${icon("x", "icon-sm")}
                </button>
              </div>
            </div>
            <div class="header-island header-notif-island" id="header-notif-island"></div>
          </header>
          <div class="tab-strip-wrap" id="tab-strip-wrap">
            <div class="tab-strip-island" id="tab-strip-island" role="tablist" aria-label="Открытые вкладки">
              <div class="tab-strip-scroll" id="tab-strip-scroll"></div>
            </div>
            <div class="tab-chip-menu-slot" id="tab-chip-menu-slot"></div>
          </div>
        </div>
        <div class="screen-content-slot" id="screen-content-slot"></div>
      </div>
      <div class="island-wrap" id="island-wrap">
        <div id="conflict-island-slot" class="conflict-island-slot"></div>
        <div class="bottom-islands-row unified-row" id="bottom-islands-row">
          <nav class="floating-island unified-island" id="floating-island" aria-label="Нижняя навигация">
            <div class="unified-undo-group count-2" id="undo-island-wrap" role="group" aria-label="Отмена и повтор">
              <button type="button" class="island-btn unified-btn undo-island-btn is-visible" id="btn-island-undo" data-action="note-undo" aria-label="Отменить" title="Отменить">
                ${icon("undo-2", "icon-sm")}
              </button>
              <button type="button" class="island-btn unified-btn undo-island-btn is-visible" id="btn-island-redo" data-action="note-redo" aria-label="Повторить" title="Повторить">
                ${icon("redo-2", "icon-sm")}
              </button>
            </div>
            <button type="button" class="island-btn unified-btn" id="btn-island-search" data-action="go-search" aria-current="false" aria-label="Поиск" title="Поиск">
              ${icon("search", "icon-sm")}
            </button>
            <button type="button" class="island-btn island-btn-create unified-create-btn" id="btn-island-create" data-action="open-create-menu" aria-label="Создать" title="Создать">
              ${icon("plus")}
            </button>
            <button type="button" class="island-btn unified-btn" id="btn-tabs-bubble" data-action="open-tabs-sheet" aria-label="Открытые вкладки" title="Вкладки">
              <span class="tab-count-box" id="tabs-bubble-count">3</span>
            </button>
            <div class="unified-menu-wrap is-visible" id="tabs-bubble-wrap">
              <button type="button" class="island-btn unified-btn" id="btn-island-menu" data-action="open-app-menu" aria-current="false" aria-label="Меню" title="Меню">
                ${icon("settings-2", "icon-sm")}
              </button>
            </div>
          </nav>
        </div>
      </div>
      <div class="android-nav-bar" aria-hidden="true"><div class="android-pill"></div></div>
      <div id="tabs-overview-layer"></div>
      <div id="panel-layer"></div>
      <div id="sheet-layer"></div>
      <div id="dialog-layer"></div>
      <div id="toast-layer"></div>
    `
    shellMounted = true
    const stripScroll = document.getElementById("tab-strip-scroll")
    if (stripScroll) {
      stripScroll.addEventListener("scroll", updateTabStripFades, { passive: true })
    }
  }

  function updateHeaderIslands(screenParts) {
    const headerWrap = document.getElementById("header-island-wrap")
    const row = document.getElementById("header-islands-row")
    const navIsland = document.getElementById("header-nav-island")
    const backBtn = document.getElementById("btn-header-back")
    const fwdBtn = document.getElementById("btn-header-forward")
    const titleBtn = document.getElementById("btn-header-title")
    const titleText = document.getElementById("header-title-text")
    const pathBar = document.getElementById("header-path-bar")
    const crumbsEl = document.getElementById("header-breadcrumbs")
    const notifIsland = document.getElementById("header-notif-island")

    const hideHeader = Boolean(screenParts.hideChrome) || (!state.editing && state.islandHidden)
    headerWrap.classList.toggle("island-hidden", hideHeader)

    const canBack = Boolean(screenParts.allowBack) || state.historyBack.length > 0

    navIsland.classList.remove("is-hidden")
    navIsland.classList.add("count-1")
    navIsland.classList.remove("count-2")
    navIsland.setAttribute("aria-hidden", String(state.pathExpanded))

    backBtn.classList.add("is-visible")
    backBtn.classList.toggle("is-disabled", !canBack)
    backBtn.disabled = !canBack
    backBtn.tabIndex = canBack && !state.pathExpanded ? 0 : -1
    backBtn.setAttribute("aria-hidden", "false")

    fwdBtn.classList.remove("is-visible")
    fwdBtn.tabIndex = -1
    fwdBtn.setAttribute("aria-hidden", "true")

    const hasCrumbs = Array.isArray(screenParts.crumbs) && screenParts.crumbs.length > 0
    if (!hasCrumbs && state.pathExpanded) {
      state.pathExpanded = false
    }

    titleText.textContent = screenParts.title || ""
    titleBtn.classList.toggle("is-static", !hasCrumbs)
    if (hasCrumbs) {
      titleBtn.dataset.action = "expand-path"
      titleBtn.setAttribute("aria-expanded", String(state.pathExpanded))
      titleBtn.setAttribute("aria-label", `${screenParts.title || ""} — показать полный путь`)
      titleBtn.tabIndex = state.pathExpanded ? -1 : 0
    } else {
      delete titleBtn.dataset.action
      titleBtn.removeAttribute("aria-expanded")
      titleBtn.removeAttribute("aria-label")
      titleBtn.tabIndex = -1
    }

    row.classList.toggle("path-expanded", state.pathExpanded)
    pathBar.setAttribute("aria-hidden", String(!state.pathExpanded))

    if (hasCrumbs) {
      crumbsEl.innerHTML = screenParts.crumbs
        .map((c, idx) => {
          const sep = idx > 0 ? `<span class="crumb-sep" aria-hidden="true">›</span>` : ""
          const cls = `crumb-btn ${c.current ? "crumb-current" : ""}`
          if (c.kind === "folder") {
            return `${sep}<button type="button" class="${cls}" data-action="crumb-folder" data-path="${esc(c.path.join("/"))}" ${state.pathExpanded ? "" : 'tabindex="-1"'}>${esc(c.label)}</button>`
          }
          if (c.kind === "note") {
            return `${sep}<button type="button" class="${cls}" data-action="crumb-note" data-note="${esc(c.noteId)}" ${state.pathExpanded ? "" : 'tabindex="-1"'}>${esc(c.label)}</button>`
          }
          return `${sep}<button type="button" class="${cls}" data-action="collapse-path" ${state.pathExpanded ? "" : 'tabindex="-1"'}>${esc(c.label)}</button>`
        })
        .join("")

      if (state.pathExpanded && !prevPathExpanded) {
        requestAnimationFrame(() => {
          crumbsEl.scrollLeft = crumbsEl.scrollWidth
        })
      }
    } else {
      crumbsEl.innerHTML = ""
    }
    prevPathExpanded = state.pathExpanded

    const showNotif = !screenParts.hideNotif
    notifIsland.classList.toggle("is-hidden", !showNotif)
    notifIsland.setAttribute("aria-hidden", String(!showNotif || state.pathExpanded))
    notifIsland.innerHTML = showNotif ? renderHeaderSyncAndNotif() : ""
    const syncBtn = notifIsland.querySelector("button")
    if (syncBtn) syncBtn.tabIndex = showNotif && !state.pathExpanded ? 0 : -1
  }

  function updateTabStripFades() {
    const scrollEl = document.getElementById("tab-strip-scroll")
    if (!scrollEl) return
    const maxScroll = scrollEl.scrollWidth - scrollEl.clientWidth
    const canLeft = maxScroll > 2 && scrollEl.scrollLeft > 1
    const canRight = maxScroll > 2 && scrollEl.scrollLeft < maxScroll - 1
    scrollEl.classList.toggle("fade-left", canLeft)
    scrollEl.classList.toggle("fade-right", canRight)
  }

  function updateTabStrip() {
    const wrap = document.getElementById("tab-strip-wrap")
    const scrollEl = document.getElementById("tab-strip-scroll")
    const menuSlot = document.getElementById("tab-chip-menu-slot")
    const showStrip = state.openTabs.length >= 2 && state.screen !== "first-launch"

    wrap.classList.toggle("is-visible", showStrip)
    wrap.setAttribute("aria-hidden", String(!showStrip))

    // Reconcile tab chip nodes in place to preserve scroll and animate entries/exits
    const desiredIds = state.openTabs.filter((id) => Boolean(NOTES[id]))
    const existingMap = new Map()
    scrollEl.querySelectorAll(".tab-chip").forEach((el) => {
      existingMap.set(el.dataset.tabId, el)
    })

    // Remove stale chips that are no longer in desiredIds and not leaving
    existingMap.forEach((el, id) => {
      if (!desiredIds.includes(id) && !leavingTabs.has(id)) {
        el.remove()
        existingMap.delete(id)
      }
    })

    desiredIds.forEach((id, idx) => {
      const note = NOTES[id]
      const isActive = state.screen === "note" && state.currentNoteId === id
      let btn = existingMap.get(id)
      if (!btn) {
        btn = document.createElement("button")
        btn.type = "button"
        btn.className = tabStripInitialDone ? "tab-chip is-entering" : "tab-chip"
        btn.setAttribute("role", "tab")
        btn.dataset.action = "switch-tab"
        btn.dataset.note = id
        btn.dataset.tabId = id
        btn.innerHTML = `<span class="tab-chip-label"></span>`
        if (tabStripInitialDone) {
          btn.addEventListener("animationend", () => btn.classList.remove("is-entering"), {
            once: true,
          })
        }
      }
      btn.querySelector(".tab-chip-label").textContent = note.title || "Без названия"
      btn.classList.toggle("is-active", isActive)
      btn.setAttribute("aria-selected", String(isActive))
      btn.setAttribute("aria-label", `Вкладка: ${note.title || "Без названия"}`)
      btn.tabIndex = showStrip ? 0 : -1

      const currentAtIdx = scrollEl.children[idx]
      if (currentAtIdx !== btn) {
        scrollEl.insertBefore(btn, currentAtIdx || null)
      }
    })

    tabStripInitialDone = true

    // Scroll active tab into view when it changes or strip becomes visible
    if (showStrip && state.screen === "note" && state.currentNoteId !== lastActiveTabId) {
      const activeChip = scrollEl.querySelector(`.tab-chip[data-tab-id="${state.currentNoteId}"]`)
      if (activeChip) {
        requestAnimationFrame(() => {
          activeChip.scrollIntoView({
            inline: "nearest",
            block: "nearest",
            behavior: prefersReducedMotion() ? "auto" : "smooth",
          })
          updateTabStripFades()
        })
      }
    }
    lastActiveTabId = state.screen === "note" ? state.currentNoteId : null
    requestAnimationFrame(updateTabStripFades)

    // Long-press / context menu for a tab chip
    if (showStrip && state.tabChipMenu && NOTES[state.tabChipMenu.noteId]) {
      const targetNote = NOTES[state.tabChipMenu.noteId]
      menuSlot.innerHTML = `
        <div class="tab-chip-menu" role="menu" aria-label="Действия со вкладкой ${esc(targetNote.title || "Без названия")}">
          <div class="tab-chip-menu-title">${esc(targetNote.title || "Без названия")}</div>
          <button type="button" class="touch-btn" style="width:100%;justify-content:flex-start;" data-action="close-tab" data-note="${esc(targetNote.id)}">
            ${icon("x", "icon-sm")} Закрыть
          </button>
          <button type="button" class="touch-btn" style="width:100%;justify-content:flex-start;" data-action="close-other-tabs" data-note="${esc(targetNote.id)}">
            ${icon("copy", "icon-sm")} Закрыть другие
          </button>
        </div>`
    } else {
      menuSlot.innerHTML = ""
    }
  }

  function updateBottomIslands(hideIsland) {
    const wrap = document.getElementById("island-wrap")
    const conflictSlot = document.getElementById("conflict-island-slot")
    const undoWrap = document.getElementById("undo-island-wrap")
    const undoBtn = document.getElementById("btn-island-undo")
    const redoBtn = document.getElementById("btn-island-redo")
    const island = document.getElementById("floating-island")
    const searchBtn = document.getElementById("btn-island-search")
    const menuBtn = document.getElementById("btn-island-menu")
    const tabsWrap = document.getElementById("tabs-bubble-wrap")
    const tabsBtn = document.getElementById("btn-tabs-bubble")
    const tabsCountEl = document.getElementById("tabs-bubble-count")

    wrap.classList.toggle("is-absent", Boolean(hideIsland))
    wrap.classList.toggle("island-hidden", !hideIsland && state.islandHidden)
    wrap.classList.toggle("is-narrow", state.width <= 360)
    if (hideIsland) return

    const isNote = state.screen === "note"
    const hist = isNote ? getNoteHistory(state.currentNoteId) : { undo: [], redo: [] }
    const canUndo = isNote && hist.undo.length > 0
    const canRedo = isNote && hist.redo.length > 0

    // Undo / Redo island is always visible; unavailable buttons are visually disabled
    undoWrap.classList.remove("is-hidden")
    undoWrap.classList.remove("count-1")
    undoWrap.classList.add("count-2")
    undoWrap.setAttribute("aria-hidden", "false")

    undoBtn.classList.add("is-visible")
    undoBtn.classList.toggle("is-disabled", !canUndo)
    undoBtn.disabled = !canUndo
    undoBtn.tabIndex = canUndo ? 0 : -1
    undoBtn.setAttribute("aria-hidden", "false")

    redoBtn.classList.add("is-visible")
    redoBtn.classList.toggle("is-disabled", !canRedo)
    redoBtn.disabled = !canRedo
    redoBtn.tabIndex = canRedo ? 0 : -1
    redoBtn.setAttribute("aria-hidden", "false")

    // Center island is always icon-only (Search · + · Tabs)
    island.classList.add("island-compact")
    searchBtn.setAttribute("aria-current", state.screen === "search" ? "page" : "false")
    menuBtn.setAttribute(
      "aria-current",
      state.screen === "settings" || state.screen === "sync-settings" ? "page" : "false",
    )

    // Right island (Menu) and Tabs button are always visible
    tabsWrap.classList.add("is-visible")
    tabsWrap.setAttribute("aria-hidden", "false")
    tabsBtn.tabIndex = 0
    const tabCount = Math.max(1, state.openTabs.length)
    tabsBtn.setAttribute("aria-label", `Открытые вкладки: ${tabCount}`)
    tabsCountEl.textContent = String(tabCount)

    if (state.conflicts.length > 0) {
      const label =
        state.conflicts.length === 1
          ? `Конфликт: «${esc(state.conflicts[0].title)}»`
          : pluralRu(state.conflicts.length, "конфликт", "конфликта", "конфликтов")
      conflictSlot.innerHTML = `
        <div class="conflict-island" id="conflict-island" role="status" aria-label="${label}">
          <div class="conflict-island-main">
            <span class="conflict-island-icon">${icon("triangle-alert", "icon-sm")}</span>
            <span class="conflict-island-text">${label}</span>
          </div>
          <button type="button" class="conflict-island-btn" id="btn-conflict-expand" data-action="open-conflicts-sheet">
            Развернуть
          </button>
        </div>`
    } else {
      conflictSlot.innerHTML = ""
    }
  }

  function renderTabsOverviewLayer() {
    const layer = document.getElementById("tabs-overview-layer")
    if (!layer) return
    if (!state.tabsOverviewOpen) {
      layer.innerHTML = ""
      return
    }
    const tabIds = state.openTabs.filter((id) => Boolean(NOTES[id]))
    const countLabel = pluralRu(tabIds.length, "вкладка", "вкладки", "вкладок")

    const cardsHtml = tabIds
      .map((id) => {
        const note = NOTES[id]
        const isActive = state.screen === "note" && state.currentNoteId === id
        const hasBody = Boolean(note.paragraphs && note.paragraphs.some((p) => p.trim().length > 0))
        const previewHtml = hasBody
          ? `<div class="tgrid-preview-doc">
              <div class="tgrid-preview-title">${esc(note.title || "Без названия")}</div>
              ${
                note.tags && note.tags.length
                  ? `<div class="tgrid-preview-tags">${note.tags
                      .slice(0, 2)
                      .map((tg) => `<span class="tgrid-preview-tag">${esc(tg)}</span>`)
                      .join("")}</div>`
                  : ""
              }
              <p class="tgrid-preview-text">${esc(note.paragraphs[0] || "")}</p>
              ${note.paragraphs[1] ? `<p class="tgrid-preview-text">${esc(note.paragraphs[1])}</p>` : ""}
            </div>`
          : `<div class="tgrid-preview-empty">${icon("file-text", "icon-lg")}</div>`

        return `
          <div class="tgrid-item">
            <div class="tgrid-card ${isActive ? "is-active" : ""}" data-action="tgrid-select" data-note="${esc(id)}" role="button" tabindex="0" aria-label="Открыть вкладку ${esc(note.title || "Без названия")}">
              <button type="button" class="tgrid-close-btn" data-action="tgrid-close" data-note="${esc(id)}" aria-label="Закрыть вкладку ${esc(note.title || "Без названия")}">
                ${icon("x", "icon-sm")}
              </button>
              ${previewHtml}
            </div>
            <div class="tgrid-caption">${esc(note.title || "Новая вкладка")}</div>
          </div>`
      })
      .join("")

    const actionSheetHtml = state.tabsMenuOpen
      ? `
        <div class="tgrid-menu-backdrop" data-action="tgrid-close-menu">
          <div class="tgrid-menu-sheet" data-stop="true">
            <div class="sheet-handle"></div>
            <div class="card">
              <button type="button" class="phone-sheet-row" data-action="tgrid-new-tab">
                ${icon("plus", "icon-sm")}<span>Новая вкладка</span>
              </button>
              <button type="button" class="phone-sheet-row ${state.lastClosedTab ? "" : "is-disabled"}" ${state.lastClosedTab ? "" : "disabled"} data-action="tgrid-reopen-tab">
                ${icon("undo-2", "icon-sm")}<span>Отменить закрытие вкладки</span>
              </button>
            </div>
            <div class="card">
              <button type="button" class="phone-sheet-row tgrid-danger-row" data-action="tgrid-close-all">
                ${icon("x", "icon-sm")}<span>Закрыть все (${esc(countLabel)})</span>
              </button>
            </div>
          </div>
        </div>`
      : ""

    layer.innerHTML = `
      <div class="tgrid-overlay" role="dialog" aria-modal="true" aria-label="Открытые вкладки">
        <div class="tgrid-scroll">
          ${
            tabIds.length
              ? `<div class="tgrid-grid">${cardsHtml}</div>`
              : `<div class="phone-search-empty" style="margin-top:80px;">${icon("copy", "icon-lg")}<p>Нет открытых вкладок</p></div>`
          }
        </div>
        <div class="tgrid-bottom-bar">
          <button type="button" class="touch-btn tgrid-bar-btn" data-action="tgrid-new-tab" aria-label="Новая вкладка">
            ${icon("plus")}
          </button>
          <button type="button" class="tgrid-count-btn" data-action="tgrid-toggle-menu" aria-expanded="${state.tabsMenuOpen}">
            <span>${esc(countLabel)}</span>
            ${icon("chevron-down", "icon-sm")}
          </button>
          <button type="button" class="tgrid-done-btn" data-action="tgrid-done">
            Готово
          </button>
        </div>
        ${actionSheetHtml}
      </div>`
  }

  function renderPanelLayer() {
    const layer = document.getElementById("panel-layer")
    if (!layer) return
    clearTimeout(panelCloseTimer)

    if (state.openPanel) {
      const existing = layer.querySelector(".panel-backdrop")
      const wasSameSide = existing && existing.classList.contains(`side-${state.openPanel}`)
      const wasOpen = existing && existing.classList.contains("is-open")
      const prevBodyScroll = existing?.querySelector(".side-panel-body")?.scrollTop || 0

      layer.innerHTML = renderSidePanel()
      const nextBackdrop = layer.querySelector(".panel-backdrop")
      const nextBody = nextBackdrop?.querySelector(".side-panel-body")
      if (nextBody && wasSameSide) nextBody.scrollTop = prevBodyScroll

      if (nextBackdrop) {
        if (wasSameSide && wasOpen) {
          nextBackdrop.classList.add("is-open")
        } else if (prefersReducedMotion()) {
          nextBackdrop.classList.add("is-open")
        } else {
          // Trigger calm slide-in transition
          void nextBackdrop.offsetWidth
          nextBackdrop.classList.add("is-open")
        }
      }
    } else {
      const existing = layer.querySelector(".panel-backdrop")
      if (!existing) return
      existing.classList.remove("is-open", "is-dragging")
      const delay = prefersReducedMotion() ? 0 : 280
      if (delay === 0) {
        layer.innerHTML = ""
      } else {
        panelCloseTimer = setTimeout(() => {
          if (!state.openPanel) layer.innerHTML = ""
        }, delay)
      }
    }
  }

  function renderSheetLayer() {
    const layer = document.getElementById("sheet-layer")
    if (!layer) return
    clearTimeout(sheetCloseTimer)

    if (state.sheet) {
      const existing = layer.querySelector(".sheet-backdrop")
      const wasOpen = existing && existing.classList.contains("is-open")
      layer.innerHTML = renderSheet()
      const nextBackdrop = layer.querySelector(".sheet-backdrop")
      if (nextBackdrop) {
        if (wasOpen || prefersReducedMotion()) {
          nextBackdrop.classList.add("is-open")
        } else {
          void nextBackdrop.offsetWidth
          nextBackdrop.classList.add("is-open")
        }
      }
    } else {
      const existing = layer.querySelector(".sheet-backdrop")
      if (!existing) return
      existing.classList.remove("is-open")
      const delay = prefersReducedMotion() ? 0 : 280
      if (delay === 0) {
        layer.innerHTML = ""
      } else {
        sheetCloseTimer = setTimeout(() => {
          if (!state.sheet) layer.innerHTML = ""
        }, delay)
      }
    }
  }

  function renderDialogLayer() {
    const layer = document.getElementById("dialog-layer")
    if (layer) layer.innerHTML = renderDialog()
  }

  function renderToastLayer() {
    const layer = document.getElementById("toast-layer")
    if (!layer) return
    layer.innerHTML = state.toast
      ? `<div class="toast-inline" role="status">${icon("circle-check", "icon-sm")}<span>${esc(state.toast)}</span></div>`
      : ""
  }

  // ── Screen Scroll Auto-Hide Binding (Top & Bottom Islands) ────────────────
  function bindScreenScroll() {
    const scroller = document.querySelector("#phone .screen-body")
    if (!scroller) return
    let lastTop = scroller.scrollTop
    scroller.addEventListener(
      "scroll",
      () => {
        if (scroller.id === "note-scroll") {
          lastNoteScrollAt = Date.now()
          if (bodyTapTrack) {
            bodyTapTrack.moved = true
            if (longPressTimer) {
              clearTimeout(longPressTimer)
              longPressTimer = null
            }
          }
        }
        if (state.editing || state.screen === "first-launch") return
        const cur = scroller.scrollTop
        const headerWrap = document.getElementById("header-island-wrap")
        const bottomWrap = document.getElementById("island-wrap")
        if (!headerWrap && !bottomWrap) return
        if (cur > lastTop + 8 && cur > 24) {
          if (!state.islandHidden) {
            state.islandHidden = true
            if (state.pathExpanded) {
              state.pathExpanded = false
              const row = document.getElementById("header-islands-row")
              if (row) row.classList.remove("path-expanded")
            }
            if (headerWrap) headerWrap.classList.add("island-hidden")
            if (bottomWrap) bottomWrap.classList.add("island-hidden")
          }
        } else if (cur < lastTop - 8 || cur <= 16) {
          if (state.islandHidden) {
            state.islandHidden = false
            if (headerWrap) headerWrap.classList.remove("island-hidden")
            if (bottomWrap) bottomWrap.classList.remove("island-hidden")
          }
        }
        lastTop = cur
      },
      { passive: true },
    )
  }

  // ── Main Render ───────────────────────────────────────────────────────────

  function render() {
    ensurePhoneShell()

    document.documentElement.classList.toggle("dark", state.theme === "dark")
    document.documentElement.dataset.textSize = state.textSize
    document.documentElement.style.setProperty("--phone-width", `${state.width}px`)

    // Update rail controls
    document
      .getElementById("btn-theme-light")
      .setAttribute("aria-pressed", String(state.theme === "light"))
    document
      .getElementById("btn-theme-dark")
      .setAttribute("aria-pressed", String(state.theme === "dark"))
    document.getElementById("btn-w-390").setAttribute("aria-pressed", String(state.width === 390))
    document.getElementById("btn-w-360").setAttribute("aria-pressed", String(state.width === 360))
    document.querySelectorAll("#state-switcher button").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.mode === state.mode))
    })
    document.querySelectorAll("#conflict-switcher button").forEach((btn) => {
      btn.setAttribute(
        "aria-pressed",
        String(Number(btn.dataset.conflicts) === state.conflicts.length),
      )
    })
    document.querySelectorAll("#sync-setup-switcher button").forEach((btn) => {
      btn.setAttribute(
        "aria-pressed",
        String((btn.dataset.syncSetup === "on") === state.syncConfigured),
      )
    })
    document.querySelectorAll("#tabs-preset-switcher button").forEach((btn) => {
      btn.setAttribute(
        "aria-pressed",
        String(Number(btn.dataset.tabsPreset) === state.openTabs.length),
      )
    })
    const activeNoteHist = getNoteHistory(state.currentNoteId)
    const canUndoActive = activeNoteHist.undo.length > 0
    const canRedoActive = activeNoteHist.redo.length > 0
    const undoPresetState =
      canUndoActive && canRedoActive
        ? "both"
        : canUndoActive
          ? "undo"
          : !canUndoActive && !canRedoActive
            ? "none"
            : "redo"
    document.querySelectorAll("#undo-preset-switcher button").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.undoPreset === undoPresetState))
    })

    const leftToggle = document.getElementById("btn-toggle-left-panel")
    const rightToggle = document.getElementById("btn-toggle-right-panel")
    if (leftToggle) leftToggle.setAttribute("aria-pressed", String(state.openPanel === "left"))
    if (rightToggle) rightToggle.setAttribute("aria-pressed", String(state.openPanel === "right"))

    // Update frame index
    const nav = document.getElementById("frame-nav")
    const activeFrameId =
      state.sheet?.type === "sync-status"
        ? "sync-status"
        : state.openPanel === "left"
          ? "panel-left"
          : state.openPanel === "right"
            ? "panel-right"
            : state.screen

    nav.innerHTML = FRAMES.map(
      (
        f,
      ) => `<button type="button" class="frame-nav-btn" data-jump="${f.id}" aria-current="${activeFrameId === f.id ? "page" : "false"}">
        <span class="frame-num">${f.num}</span><span>${f.label}</span>
      </button>`,
    ).join("")

    // Render active screen data
    let screenParts
    switch (state.screen) {
      case "first-launch":
        screenParts = renderFirstLaunch()
        break
      case "note":
        screenParts = renderNote()
        break
      case "search":
        screenParts = renderSearch()
        break
      case "conflict":
        screenParts = renderConflict()
        break
      case "settings":
        screenParts = renderSettings()
        break
      case "sync-settings":
        state.settingsSection = "sync"
        screenParts = renderSettings()
        break
      case "database":
        screenParts = renderDatabase()
        break
      case "graph":
        screenParts = renderGraphScreen()
        break
      case "new-tab":
        screenParts = renderNewTabScreen()
        break
      case "desktop-only":
        screenParts = renderDesktopOnly()
        break
      default:
        screenParts = renderFilesStart()
    }

    // Status bar & offline strip
    const statusNet = document.getElementById("status-bar-net")
    if (statusNet) statusNet.textContent = state.mode === "offline" ? "Авиарежим" : "5G · 84%"
    const offlineSlot = document.getElementById("offline-strip-slot")
    if (offlineSlot) {
      offlineSlot.innerHTML =
        state.mode === "offline"
          ? `<div class="offline-strip" role="status">${icon("cloud-off", "icon-sm")}<span>Нет сети — правки сохраняются на телефоне</span></div>`
          : ""
    }

    // Update persistent header islands, tab strip, and bottom islands
    updateHeaderIslands(screenParts)
    updateTabStrip()
    updateBottomIslands(screenParts.hideIsland)

    // Update screen body (preserve scroll if staying on same screen/note/folder)
    const contentSlot = document.getElementById("screen-content-slot")
    const curScreenKey = `${state.screen}:${state.currentNoteId}:${state.folderPath.join("/")}`
    const prevScroller = contentSlot.querySelector(".screen-body")
    const savedScroll = curScreenKey === lastScreenKey && prevScroller ? prevScroller.scrollTop : 0
    const isNewView = curScreenKey !== lastScreenKey
    lastScreenKey = curScreenKey

    contentSlot.innerHTML = screenParts.body
    const sb = contentSlot.querySelector(".screen-body")
    if (sb) {
      const showStrip = state.openTabs.length >= 2 && state.screen !== "first-launch"
      if (showStrip) sb.classList.add("has-tab-strip")
      if (state.conflicts.length > 0 && !screenParts.hideIsland) {
        sb.classList.add("has-conflict-island")
      }
      if (isNewView && !prefersReducedMotion()) {
        sb.classList.add("list-appear")
      }
      if (savedScroll > 0) sb.scrollTop = savedScroll
    }

    bindScreenScroll()

    // Update overlay layers smoothly
    renderTabsOverviewLayer()
    renderPanelLayer()
    renderSheetLayer()
    renderDialogLayer()
    renderToastLayer()

    // Focus title or continuous note body when editing
    if (state.editing && state.editingTitle) {
      const ti = document.getElementById("active-note-title")
      if (ti) ti.focus()
    } else if (state.editing && !state.readingMode && !state.sourceMode) {
      const ed = document.getElementById("note-body-editor")
      if (ed) {
        const note = NOTES[state.currentNoteId]
        const fallbackIdx = Math.max(
          0,
          Math.min(state.activeParaIndex || 0, Math.max(0, (note?.paragraphs?.length || 1) - 1)),
        )
        const fallbackOffset = (note?.paragraphs?.[fallbackIdx] || "").length
        const target = pendingCaret || { paraIndex: fallbackIdx, offset: fallbackOffset }
        pendingCaret = null
        ed.focus({ preventScroll: true })
        if (target.start && target.end) {
          setSelectionInBody(ed, target.start, target.end)
        } else {
          setSelectionInBody(ed, target, target)
        }
        const curSel = getBodySelection(ed)
        if (curSel) {
          lastBodySelection = { start: curSel.start, end: curSel.end }
          state.activeParaIndex = curSel.start.paraIndex
        }
        scrollCaretIntoView(ed)
      }
    }
  }

  // ── Edge Swipe (Finger-Following), Sheet Pull-Down, Tab Strip Drag & Long-Press Gestures ──
  let swipeTrack = null
  let sheetDrag = null
  let stripDrag = null
  let longPressTimer = null
  let longPressFiredAt = 0

  // Pointer drag-to-reorder for keyboard toolbar items (works with mouse & touch)
  let kbDrag = null
  document.addEventListener("pointerdown", (e) => {
    const grip = e.target.closest("[data-kb-grip]")
    if (!grip) return
    const row = grip.closest("[data-kb-id]")
    const list = document.getElementById("mkb-list")
    if (!row || !list) return
    e.preventDefault()
    e.stopPropagation()
    kbDrag = {
      id: row.dataset.kbId,
      row,
      list,
      startY: e.clientY,
    }
    row.classList.add("is-dragging")
    try {
      grip.setPointerCapture(e.pointerId)
    } catch {
      // ignore if capture unavailable
    }
  })

  document.addEventListener("pointermove", (e) => {
    if (!kbDrag) return
    e.preventDefault()
    const rows = Array.from(kbDrag.list.querySelectorAll("[data-kb-id]"))
    const currentIdx = rows.indexOf(kbDrag.row)
    let targetIdx = currentIdx
    for (let i = 0; i < rows.length; i++) {
      if (i === currentIdx) continue
      const rect = rows[i].getBoundingClientRect()
      const mid = rect.top + rect.height / 2
      if (i < currentIdx && e.clientY < mid) {
        targetIdx = i
        break
      }
      if (i > currentIdx && e.clientY > mid) {
        targetIdx = i
      }
    }
    if (targetIdx !== currentIdx) {
      const fromId = kbDrag.id
      const fromModelIdx = state.settingsKbTools.findIndex((t) => t.id === fromId)
      if (fromModelIdx >= 0) {
        const [moved] = state.settingsKbTools.splice(fromModelIdx, 1)
        state.settingsKbTools.splice(targetIdx, 0, moved)
      }
      const refNode = rows[targetIdx]
      if (targetIdx > currentIdx) {
        refNode.after(kbDrag.row)
      } else {
        refNode.before(kbDrag.row)
      }
      // Update live preview bar immediately
      const preview = document.querySelector(".mkb-preview-bar")
      if (preview) {
        const enabled = state.settingsKbTools.filter((t) => t.enabled)
        preview.innerHTML = enabled.length
          ? enabled
              .map(
                (t) =>
                  `<span class="mkb-preview-btn" title="${esc(t.label)}">${icon(t.icon, "icon-sm")}</span>`,
              )
              .join("")
          : `<span class="row-meta" style="padding:0 8px;">Нет выбранных кнопок</span>`
      }
    }
  })

  function endKbDrag() {
    if (!kbDrag) return
    kbDrag.row.classList.remove("is-dragging")
    kbDrag = null
  }
  document.addEventListener("pointerup", endKbDrag)
  document.addEventListener("pointercancel", endKbDrag)

  // Native vault picker (<select>) change handler matching MobileVaultPicker
  document.addEventListener("change", (e) => {
    if (e.target && e.target.id === "phone-vault-select") {
      if (e.target.value === "manage") {
        e.target.value = "amby"
        closePanel()
        openSheet({ type: "vault-switcher" })
      } else {
        showToast("Хранилище: Amby")
      }
    }
  })

  // Keep editor focus & caret intact when tapping toolbar or simulated keyboard buttons
  document.addEventListener("mousedown", (e) => {
    if (e.target.closest(".format-strip button") || e.target.closest(".kb-panel button")) {
      e.preventDefault()
    }
  })

  document.addEventListener("selectionchange", () => {
    if (!state.editing || state.editingTitle) return
    const ed = document.getElementById("note-body-editor")
    if (!ed) return
    const selInfo = getBodySelection(ed)
    if (selInfo) {
      lastBodySelection = { start: selInfo.start, end: selInfo.end }
      state.activeParaIndex = selInfo.start.paraIndex
    }
  })

  document.addEventListener("pointerdown", (e) => {
    // Track tap vs scroll on the continuous note body (and long-press on inline links)
    const bodyEditor = e.target.closest("#note-body-editor")
    if (bodyEditor) {
      const scroller = document.getElementById("note-scroll")
      const linkEl = e.target.closest(".note-link")
      bodyTapTrack = {
        x0: e.clientX,
        y0: e.clientY,
        scrollTop0: scroller ? scroller.scrollTop : 0,
        moved: false,
        linkEl,
      }
      if (linkEl && !state.readingMode) {
        clearTimeout(longPressTimer)
        const lpX = e.clientX
        const lpY = e.clientY
        longPressTimer = setTimeout(() => {
          longPressFiredAt = Date.now()
          const ed = document.getElementById("note-body-editor")
          if (!ed || state.readingMode) return
          pendingCaret = getPointCaretInBody(ed, lpX, lpY)
          state.activeParaIndex = pendingCaret.paraIndex
          state.editing = true
          state.editingTitle = false
          render()
        }, 450)
      }
    }

    // Long-press (~500 ms) on a tab chip
    const tabChip = e.target.closest(".tab-chip")
    if (tabChip) {
      clearTimeout(longPressTimer)
      const noteId = tabChip.dataset.note
      longPressTimer = setTimeout(() => {
        longPressFiredAt = Date.now()
        state.tabChipMenu = { noteId }
        render()
      }, 500)

      // Also enable smooth pointer drag-to-scroll on the tab strip
      const stripScroll = document.getElementById("tab-strip-scroll")
      if (stripScroll && e.button === 0) {
        stripDrag = {
          el: stripScroll,
          x0: e.clientX,
          scroll0: stripScroll.scrollLeft,
          moved: false,
        }
      }
      return
    }

    // Do not start panel edge-swipe from inside horizontal scrollable header breadcrumbs or tab strip
    if (e.target.closest(".tab-strip-island") || e.target.closest(".header-breadcrumbs")) {
      return
    }

    // Long-press (~500 ms) on a side-panel section list item
    const listItem = e.target.closest(".section-list-item")
    if (listItem) {
      clearTimeout(longPressTimer)
      const sectionId = listItem.dataset.section
      const side = listItem.dataset.side
      longPressTimer = setTimeout(() => {
        longPressFiredAt = Date.now()
        state.sectionMenu = { sectionId, side }
        render()
      }, 500)
      return
    }

    // Pull-down to dismiss bottom sheet from handle, header, or top of scrolled body
    if (state.sheet && !state.dialog) {
      const sheetPanel = e.target.closest("#sheet-layer .sheet-panel")
      const sheetBody = sheetPanel?.querySelector(".sheet-body")
      const onHandleOrHeader = Boolean(e.target.closest(".sheet-handle, .sheet-header"))
      const atBodyTop = Boolean(
        sheetBody && sheetBody.contains(e.target) && sheetBody.scrollTop <= 0,
      )
      if (sheetPanel && (onHandleOrHeader || atBodyTop) && !e.target.closest("button, input, a")) {
        sheetDrag = {
          panel: sheetPanel,
          backdrop: sheetPanel.closest(".sheet-backdrop"),
          y0: e.clientY,
          dy: 0,
          dragging: false,
        }
        return
      }
    }

    // Edge swipe inside phone frame
    const phone = document.getElementById("phone")
    if (!phone || !phone.contains(e.target)) return
    if (state.sheet || state.dialog || state.editing || state.screen === "first-launch") return

    const rect = phone.getBoundingClientRect()
    const relX = e.clientX - rect.left
    const edgeThreshold = 36

    if (!state.openPanel) {
      if (relX <= edgeThreshold) {
        swipeTrack = {
          kind: "open-left",
          side: "left",
          x0: e.clientX,
          y0: e.clientY,
          dragging: false,
          progress: 0,
        }
      } else if (relX >= rect.width - edgeThreshold) {
        swipeTrack = {
          kind: "open-right",
          side: "right",
          x0: e.clientX,
          y0: e.clientY,
          dragging: false,
          progress: 0,
        }
      }
    } else {
      swipeTrack = {
        kind: `close-${state.openPanel}`,
        side: state.openPanel,
        x0: e.clientX,
        y0: e.clientY,
        dragging: false,
        progress: 1,
      }
    }
  })

  document.addEventListener("pointermove", (e) => {
    if (bodyTapTrack) {
      const scroller = document.getElementById("note-scroll")
      const movedDist = Math.hypot(e.clientX - bodyTapTrack.x0, e.clientY - bodyTapTrack.y0)
      const scrolledDist = scroller ? Math.abs(scroller.scrollTop - bodyTapTrack.scrollTop0) : 0
      if (movedDist > 8 || scrolledDist > 3) {
        bodyTapTrack.moved = true
        if (longPressTimer) {
          clearTimeout(longPressTimer)
          longPressTimer = null
        }
      }
    }

    if (longPressTimer) {
      if (Math.abs(e.movementX) > 6 || Math.abs(e.movementY) > 6) {
        clearTimeout(longPressTimer)
        longPressTimer = null
      }
    }

    if (sheetDrag) {
      const { panel, backdrop, dragging, dy } = sheetDrag
      sheetDrag = null
      if (dragging) {
        panel.style.transition = ""
        if (backdrop) backdrop.style.transition = ""
        if (dy > 72) {
          closeSheet()
        } else {
          panel.style.transform = ""
          if (backdrop) backdrop.style.opacity = ""
        }
      }
    }
    if (stripDrag) {
      const dx = e.clientX - stripDrag.x0
      if (Math.abs(dx) > 6) {
        stripDrag.moved = true
        if (longPressTimer) {
          clearTimeout(longPressTimer)
          longPressTimer = null
        }
        stripDrag.el.scrollLeft = stripDrag.scroll0 - dx
      }
      return
    }

    if (sheetDrag) {
      const dy = Math.max(0, e.clientY - sheetDrag.y0)
      if (!sheetDrag.dragging && dy > 10) {
        sheetDrag.dragging = true
        sheetDrag.panel.style.transition = "none"
        if (sheetDrag.backdrop) sheetDrag.backdrop.style.transition = "none"
      }
      if (sheetDrag.dragging) {
        sheetDrag.dy = dy
        sheetDrag.panel.style.transform = `translateY(${dy}px)`
        if (sheetDrag.backdrop) {
          const ratio = Math.max(0, 1 - dy / 280)
          sheetDrag.backdrop.style.opacity = String(0.35 + ratio * 0.65)
        }
      }
      return
    }

    if (!swipeTrack) return
    const dx = e.clientX - swipeTrack.x0
    const dy = e.clientY - swipeTrack.y0
    if (!swipeTrack.dragging && Math.abs(dy) > 36 && Math.abs(dy) > Math.abs(dx)) {
      swipeTrack = null
      return
    }

    const isOpenGesture = swipeTrack.kind === "open-left" || swipeTrack.kind === "open-right"
    const rightDir =
      (swipeTrack.kind === "open-left" && dx > 10) ||
      (swipeTrack.kind === "open-right" && dx < -10) ||
      (swipeTrack.kind === "close-left" && dx < -10) ||
      (swipeTrack.kind === "close-right" && dx > 10)

    if (!swipeTrack.dragging && rightDir) {
      swipeTrack.dragging = true
      if (isOpenGesture) {
        // Mount panel in dragging state so it follows the finger
        clearTimeout(panelCloseTimer)
        state.openPanel = swipeTrack.side
        const layer = document.getElementById("panel-layer")
        if (layer) {
          layer.innerHTML = renderSidePanel()
          const bd = layer.querySelector(".panel-backdrop")
          if (bd) bd.classList.add("is-dragging")
        }
      } else {
        const bd = document.querySelector("#panel-layer .panel-backdrop")
        if (bd) bd.classList.add("is-dragging")
      }
    }

    if (swipeTrack.dragging) {
      const bd = document.querySelector("#panel-layer .panel-backdrop")
      const panel = bd?.querySelector(".side-panel")
      if (!bd || !panel) return
      const w = panel.offsetWidth || 300
      let progress
      if (swipeTrack.kind === "open-left") {
        progress = Math.max(0, Math.min(1, dx / w))
        panel.style.transform = `translateX(${(progress - 1) * 100}%)`
      } else if (swipeTrack.kind === "open-right") {
        progress = Math.max(0, Math.min(1, -dx / w))
        panel.style.transform = `translateX(${(1 - progress) * 100}%)`
      } else if (swipeTrack.kind === "close-left") {
        progress = Math.max(0, Math.min(1, 1 + dx / w))
        panel.style.transform = `translateX(${(progress - 1) * 100}%)`
      } else {
        progress = Math.max(0, Math.min(1, 1 - dx / w))
        panel.style.transform = `translateX(${(1 - progress) * 100}%)`
      }
      swipeTrack.progress = progress
      bd.style.opacity = String(progress)
    }
  })

  function clearPointerState() {
    if (bodyTapTrack) {
      lastBodyTapMoved = bodyTapTrack.moved
      lastBodyTapAt = Date.now()
      bodyTapTrack = null
    }
    if (longPressTimer) {
      clearTimeout(longPressTimer)
      longPressTimer = null
    }
    if (sheetDrag) {
      const { panel, backdrop, dragging, dy } = sheetDrag
      sheetDrag = null
      if (dragging) {
        panel.style.transition = ""
        if (backdrop) backdrop.style.transition = ""
        if (dy > 72) {
          closeSheet()
        } else {
          panel.style.transform = ""
          if (backdrop) backdrop.style.opacity = ""
        }
      }
    }
    if (stripDrag) {
      if (stripDrag.moved) longPressFiredAt = Date.now()
      stripDrag = null
    }
    if (swipeTrack && swipeTrack.dragging) {
      const track = swipeTrack
      swipeTrack = null
      const bd = document.querySelector("#panel-layer .panel-backdrop")
      const panel = bd?.querySelector(".side-panel")
      if (bd) {
        bd.classList.remove("is-dragging")
        bd.style.opacity = ""
      }
      if (panel) panel.style.transform = ""

      const isOpenGesture = track.kind === "open-left" || track.kind === "open-right"
      const shouldStayOpen = isOpenGesture ? track.progress >= 0.25 : track.progress > 0.72
      if (shouldStayOpen) {
        state.openPanel = track.side
        if (bd) bd.classList.add("is-open")
        // Sync rail buttons without remounting panel
        const leftToggle = document.getElementById("btn-toggle-left-panel")
        const rightToggle = document.getElementById("btn-toggle-right-panel")
        if (leftToggle) leftToggle.setAttribute("aria-pressed", String(state.openPanel === "left"))
        if (rightToggle)
          rightToggle.setAttribute("aria-pressed", String(state.openPanel === "right"))
      } else {
        closePanel()
      }
      return
    }
    swipeTrack = null
  }

  document.addEventListener("pointerup", clearPointerState)
  document.addEventListener("pointercancel", clearPointerState)

  // Desktop convenience: right-click on a section list item or tab chip opens its menu
  document.addEventListener("contextmenu", (e) => {
    const tabChip = e.target.closest(".tab-chip")
    if (tabChip) {
      e.preventDefault()
      state.tabChipMenu = { noteId: tabChip.dataset.note }
      render()
      return
    }
    const listItem = e.target.closest(".section-list-item")
    if (!listItem) return
    e.preventDefault()
    state.sectionMenu = { sectionId: listItem.dataset.section, side: listItem.dataset.side }
    render()
  })

  // ── Event Delegation ──────────────────────────────────────────────────────
  document.addEventListener("click", (e) => {
    // Continuous note body tap-to-type & link handling
    const bodyEditor = e.target.closest("#note-body-editor")
    if (bodyEditor) {
      if (Date.now() - longPressFiredAt < 350) {
        e.preventDefault()
        e.stopPropagation()
        return
      }
      const wasScroll =
        (Date.now() - lastBodyTapAt < 400 && lastBodyTapMoved) ||
        Date.now() - lastNoteScrollAt < 180
      if (wasScroll) {
        return
      }
      const linkEl = e.target.closest(".note-link")
      if (linkEl) {
        e.preventDefault()
        e.stopPropagation()
        navigate("note", { noteId: resolveWikilinkTarget(linkEl.dataset.linkTarget) })
        return
      }
      if (!state.readingMode) {
        if (!state.editing || state.editingTitle) {
          const note = NOTES[state.currentNoteId]
          const fallbackIdx = Math.max(
            0,
            Math.min(state.activeParaIndex || 0, Math.max(0, (note?.paragraphs?.length || 1) - 1)),
          )
          const fallbackOffset = (note?.paragraphs?.[fallbackIdx] || "").length
          pendingCaret =
            e.clientX === 0 && e.clientY === 0
              ? { paraIndex: fallbackIdx, offset: fallbackOffset }
              : getPointCaretInBody(bodyEditor, e.clientX, e.clientY)
          state.activeParaIndex = pendingCaret.paraIndex
          state.editing = true
          state.editingTitle = false
          render()
        } else {
          const selInfo = getBodySelection(bodyEditor)
          if (selInfo) {
            lastBodySelection = { start: selInfo.start, end: selInfo.end }
            state.activeParaIndex = selInfo.start.paraIndex
          }
          scrollCaretIntoView(bodyEditor)
        }
      }
      return
    }

    if (
      (e.target.closest(".section-list-item") || e.target.closest(".tab-chip")) &&
      Date.now() - longPressFiredAt < 350
    ) {
      e.preventDefault()
      e.stopPropagation()
      return
    }

    // Dismiss expanded path when clicking outside the header title island
    if (
      state.pathExpanded &&
      !e.target.closest("#header-title-island") &&
      !e.target.closest("#btn-android-back")
    ) {
      state.pathExpanded = false
      render()
      if (
        !e.target.closest("[data-action]") &&
        !e.target.closest(".rail") &&
        !e.target.closest(".stage-bar")
      ) {
        return
      }
    }

    // Dismiss tab chip long-press menu when clicking outside it
    if (state.tabChipMenu && !e.target.closest(".tab-chip-menu")) {
      state.tabChipMenu = null
      render()
      if (
        !e.target.closest("[data-action]") &&
        !e.target.closest(".rail") &&
        !e.target.closest(".stage-bar")
      ) {
        return
      }
    }

    // Dismiss floating section list or move menu when clicking elsewhere inside the side panel
    if (
      (state.sectionListOpen || state.sectionMenu) &&
      e.target.closest(".side-panel") &&
      !e.target.closest(".panel-switcher-wrap")
    ) {
      state.sectionListOpen = false
      state.sectionMenu = null
      render()
      if (!e.target.closest("[data-action]")) return
    }

    const jump = e.target.closest("[data-jump]")
    if (jump) {
      const id = jump.dataset.jump
      if (id === "sync-status") {
        if (state.screen === "first-launch")
          state.screen = state.startScreen === "last-note" ? "note" : "files"
        openSheet({ type: "sync-status" }, "#btn-header-sync")
        return
      }
      if (id === "sync-settings") {
        openSyncSettings()
        return
      }
      if (id === "panel-left") {
        if (state.screen === "first-launch") state.screen = "files"
        state.sheet = null
        openPanel("left")
        return
      }
      if (id === "panel-right") {
        if (state.screen === "first-launch") state.screen = "note"
        state.sheet = null
        openPanel("right")
        return
      }
      if (id === "first-launch") {
        state.firstLaunchStep = "choose"
        navigate("first-launch", { resetStack: true })
        return
      }
      if (id === "conflict") {
        if (state.conflicts.length === 0) setConflictCount(1)
        state.activeConflictId = state.conflicts[0].id
        state.conflictReview = false
        navigate("conflict")
        return
      }
      navigate(id)
      return
    }

    const modeBtn = e.target.closest("#state-switcher [data-mode]")
    if (modeBtn) {
      const nextMode = modeBtn.dataset.mode
      const prevMode = state.mode
      state.mode = nextMode
      if (nextMode === "conflict" && state.conflicts.length === 0) {
        setConflictCount(1)
      } else if (prevMode === "conflict" && nextMode !== "conflict") {
        setConflictCount(0)
      }
      render()
      return
    }

    const conflictBtn = e.target.closest("#conflict-switcher [data-conflicts]")
    if (conflictBtn) {
      setConflictCount(Number(conflictBtn.dataset.conflicts))
      render()
      return
    }

    const syncSetupBtn = e.target.closest("#sync-setup-switcher [data-sync-setup]")
    if (syncSetupBtn) {
      state.syncConfigured = syncSetupBtn.dataset.syncSetup === "on"
      render()
      return
    }

    const tabsPresetBtn = e.target.closest("#tabs-preset-switcher [data-tabs-preset]")
    if (tabsPresetBtn) {
      setTabsPreset(Number(tabsPresetBtn.dataset.tabsPreset))
      return
    }

    const undoPresetBtn = e.target.closest("#undo-preset-switcher [data-undo-preset]")
    if (undoPresetBtn) {
      setUndoPreset(undoPresetBtn.dataset.undoPreset)
      return
    }

    if (e.target.closest("#btn-theme-light")) {
      state.theme = "light"
      render()
      return
    }
    if (e.target.closest("#btn-theme-dark")) {
      state.theme = "dark"
      render()
      return
    }
    if (e.target.closest("#btn-w-390")) {
      state.width = 390
      render()
      return
    }
    if (e.target.closest("#btn-w-360")) {
      state.width = 360
      render()
      return
    }
    if (e.target.closest("#btn-restart-app")) {
      const target = state.startScreen === "last-note" ? "note" : "files"
      navigate(target, { resetStack: true })
      showToast(target === "note" ? "Запуск: последняя заметка" : "Запуск: список файлов")
      return
    }
    if (e.target.closest("#btn-android-back")) {
      handleBack()
      return
    }
    if (e.target.closest("#btn-toggle-left-panel")) {
      if (state.openPanel === "left") closePanel()
      else openPanel("left")
      return
    }
    if (e.target.closest("#btn-toggle-right-panel")) {
      if (state.openPanel === "right") closePanel()
      else openPanel("right")
      return
    }

    // Inside phone actions
    const actEl = e.target.closest("[data-action]")
    if (!actEl) return
    const action = actEl.dataset.action

    if (
      (action === "backdrop-close" || action === "panel-backdrop-close") &&
      e.target.closest("[data-stop]")
    ) {
      return
    }

    switch (action) {
      case "back":
        handleBack()
        break
      case "forward":
        handleForward()
        break
      case "close-sheet":
      case "backdrop-close":
        handleBack()
        break
      case "close-panel":
      case "panel-backdrop-close":
        closePanel()
        break
      case "go-search":
        navigate("search")
        break
      case "close-search":
        handleBack()
        break
      case "go-settings":
        state.sheet = null
        state.settingsSection = "root"
        state.settingsQuery = ""
        navigate("settings")
        break
      case "go-sync-settings":
        state.sheet = null
        state.settingsSection = "sync"
        navigate("settings")
        break
      case "open-settings-section":
        state.settingsSection = actEl.dataset.section || "root"
        render()
        break
      case "settings-back":
        state.settingsSection = "root"
        render()
        break
      case "clear-settings-search":
        state.settingsQuery = ""
        render()
        break
      case "set-theme-mode": {
        const m = actEl.dataset.mode || "light"
        state.settingsThemeMode = m
        if (m === "light" || m === "dark") state.theme = m
        render()
        break
      }
      case "set-app-icon":
        state.settingsAppIcon = actEl.dataset.iconId || "default"
        showToast("Иконка приложения обновлена")
        render()
        break
      case "set-font-family":
        state.settingsFontFamily = actEl.dataset.font || "sans"
        render()
        break
      case "kb-tool-toggle": {
        const tid = actEl.dataset.id
        const item = state.settingsKbTools.find((t) => t.id === tid)
        if (item) {
          item.enabled = !item.enabled
          render()
        }
        break
      }
      case "kb-tool-move": {
        const tid = actEl.dataset.id
        const dir = Number(actEl.dataset.dir)
        const idx = state.settingsKbTools.findIndex((t) => t.id === tid)
        const nextIdx = idx + dir
        if (idx >= 0 && nextIdx >= 0 && nextIdx < state.settingsKbTools.length) {
          const [moved] = state.settingsKbTools.splice(idx, 1)
          state.settingsKbTools.splice(nextIdx, 0, moved)
          render()
        }
        break
      }
      case "kb-tool-reset":
        state.settingsKbTools = [
          { id: "undo", label: "Отмена", icon: "undo-2", enabled: true },
          { id: "bold", label: "Жирный", icon: "bold", enabled: true },
          { id: "list", label: "Список", icon: "list", enabled: true },
          { id: "task", label: "Задача", icon: "list-todo", enabled: true },
          { id: "link", label: "Ссылка", icon: "link-2", enabled: true },
          { id: "photo", label: "Фото", icon: "image-plus", enabled: true },
          { id: "heading", label: "Заголовок", icon: "heading-2", enabled: true },
          { id: "slash", label: "Вставка (/)", icon: "plus", enabled: true },
          { id: "indent", label: "Отступ", icon: "list-indent-increase", enabled: true },
          { id: "redo", label: "Повтор", icon: "redo-2", enabled: true },
        ]
        showToast("Порядок кнопок сброшен")
        render()
        break
      case "toggle-setting": {
        const key = actEl.dataset.key
        if (key && key in state) {
          state[key] = !state[key]
          render()
        }
        break
      }
      case "close-settings":
        state.settingsSection = "root"
        handleBack()
        break
      case "open-left-panel":
        state.sheet = null
        openPanel("left")
        break
      case "open-right-panel":
        state.sheet = null
        openPanel("right")
        break
      case "set-view-live":
        state.readingMode = false
        state.sourceMode = false
        closeSheet()
        render()
        break
      case "set-view-read":
        state.readingMode = true
        state.sourceMode = false
        state.editing = false
        closeSheet()
        render()
        break
      case "set-view-source":
        state.sourceMode = true
        state.readingMode = false
        state.editing = false
        closeSheet()
        render()
        break
      case "open-in-new-tab":
        closeSheet()
        showToast("Открыто в новой вкладке")
        break
      case "sync-refresh-sheet":
        closeSheet()
        showToast("Проверка обновлений…")
        break
      case "open-mobile-docs":
        closeSheet()
        showToast("Открытие документации amby.notes/docs/mobile…")
        break
      case "open-folder-actions":
        openSheet({ type: "folder-actions", title: actEl.dataset.title || "Папка" })
        break
      case "tree-filter-reset":
        state.filesSort = "name-asc"
        state.filesTypeFilter = { note: true, database: true, canvas: true, sketch: true }
        render()
        break
      case "open-create-menu":
        openSheet({ type: "create-menu" }, "#btn-island-create")
        break
      case "open-app-menu":
        openSheet({ type: "app-menu" }, "#btn-island-menu")
        break
      case "open-sync-status":
        openSheet({ type: "sync-status" }, "#btn-header-sync")
        break
      case "open-conflicts-sheet":
        openSheet({ type: "conflicts-list" }, "#btn-conflict-expand")
        break
      case "open-tabs-sheet":
        state.sheet = null
        state.tabsOverviewOpen = true
        state.tabsMenuOpen = false
        render()
        break
      case "tgrid-done":
        state.tabsOverviewOpen = false
        state.tabsMenuOpen = false
        render()
        break
      case "tgrid-toggle-menu":
        state.tabsMenuOpen = !state.tabsMenuOpen
        render()
        break
      case "tgrid-close-menu":
        state.tabsMenuOpen = false
        render()
        break
      case "tgrid-select": {
        const nid = actEl.dataset.note
        state.tabsOverviewOpen = false
        state.tabsMenuOpen = false
        if (nid && NOTES[nid]) navigate("note", { noteId: nid })
        else render()
        break
      }
      case "tgrid-close": {
        const nid = actEl.dataset.note
        if (nid) finalizeCloseTab(nid)
        break
      }
      case "tgrid-new-tab":
        state.tabsOverviewOpen = false
        state.tabsMenuOpen = false
        navigate("new-tab")
        break
      case "tgrid-reopen-tab": {
        if (state.lastClosedTab && NOTES[state.lastClosedTab]) {
          const restored = state.lastClosedTab
          state.lastClosedTab = null
          ensureTab(restored)
          state.tabsMenuOpen = false
          showToast(`Вкладка «${NOTES[restored].title}» восстановлена`)
          render()
        }
        break
      }
      case "tgrid-close-all":
        state.tabsOverviewOpen = false
        state.tabsMenuOpen = false
        closeAllTabs()
        break
      case "expand-path":
        state.pathExpanded = true
        state.tabChipMenu = null
        render()
        break
      case "collapse-path":
        state.pathExpanded = false
        render()
        break
      case "crumb-folder": {
        const rawPath = actEl.dataset.path || "Хранилище"
        openFolder(rawPath.split("/").filter(Boolean))
        break
      }
      case "crumb-note": {
        const nid = actEl.dataset.note
        state.pathExpanded = false
        if (nid && NOTES[nid]) {
          if (state.screen === "note" && state.currentNoteId === nid) {
            render()
          } else {
            navigate("note", { noteId: nid })
          }
        } else {
          render()
        }
        break
      }
      case "open-folder-path": {
        const rawPath = actEl.dataset.path || "Хранилище"
        openFolder(rawPath.split("/").filter(Boolean))
        break
      }
      case "switch-tab": {
        const nid = actEl.dataset.note
        if (nid && NOTES[nid]) {
          state.sheet = null
          state.tabChipMenu = null
          if (state.screen === "note" && state.currentNoteId === nid) {
            render()
          } else {
            navigate("note", { noteId: nid })
          }
        }
        break
      }
      case "close-tab": {
        const nid = actEl.dataset.note
        if (nid) closeTab(nid, { immediate: Boolean(state.sheet?.type === "tabs-list") })
        break
      }
      case "close-other-tabs": {
        const nid = actEl.dataset.note
        if (nid) closeOtherTabs(nid)
        break
      }
      case "close-all-tabs":
        closeAllTabs()
        break
      case "create-new-note": {
        state.newNoteCounter += 1
        const noteId = `new-note-${state.newNoteCounter}`
        NOTES[noteId] = {
          id: noteId,
          title: "",
          folder: "Входящие",
          updated: "Только что",
          favorite: false,
          pinned: false,
          tags: [],
          headings: [],
          paragraphs: [""],
          attachments: [],
        }
        state.activeParaIndex = 0
        state.readingMode = false
        state.sourceMode = false
        navigate("note", { noteId, editing: true, editingTitle: true })
        break
      }
      case "open-template-sheet":
        openSheet({ type: "template-picker" }, "#btn-island-create")
        break
      case "create-from-template": {
        const templates = {
          meeting: {
            title: "Встреча · 17 декабря",
            paragraphs: ["Участники: ", "Повестка: ", "Итоги и задачи: "],
          },
          project: {
            title: "Новый проект",
            paragraphs: ["Цель: ", "Этапы: ", "Открытые вопросы: "],
          },
          weekly: {
            title: "Обзор недели",
            paragraphs: ["Сделано: ", "Фокус следующей недели: ", "Заметки: "],
          },
        }
        const tpl = templates[actEl.dataset.tpl] || templates.meeting
        state.newNoteCounter += 1
        const noteId = `tpl-note-${state.newNoteCounter}`
        NOTES[noteId] = {
          id: noteId,
          title: tpl.title,
          folder: "Входящие",
          updated: "Только что",
          favorite: false,
          pinned: false,
          tags: [],
          headings: [tpl.title],
          paragraphs: [...tpl.paragraphs],
          attachments: [],
        }
        state.activeParaIndex = 0
        state.readingMode = false
        state.sourceMode = false
        navigate("note", { noteId, editing: true, editingTitle: false })
        break
      }
      case "create-new-folder":
        closeSheet()
        showToast("Папка «Новая папка» создана")
        break
      case "create-daily-note":
        state.sheet = null
        navigate("note", { noteId: "daily-16" })
        break
      case "open-note":
        navigate("note", { noteId: actEl.dataset.note })
        break
      case "open-database":
        navigate("database")
        break
      case "open-graph":
        navigate("graph")
        break
      case "open-desktop-only":
        state.copiedLink = false
        navigate("desktop-only")
        break
      case "go-conflict": {
        const cid = actEl.dataset.conflictId
        if (cid) {
          state.activeConflictId = cid
        } else {
          if (state.conflicts.length === 0) setConflictCount(1)
          state.activeConflictId = state.conflicts[0].id
        }
        state.conflictReview = false
        navigate("conflict")
        break
      }
      case "toggle-island":
        state.islandHidden = !state.islandHidden
        render()
        break
      case "note-undo":
        performNoteUndo()
        break
      case "note-redo":
        performNoteRedo()
        break
      case "toggle-note-favorite": {
        const note = NOTES[state.currentNoteId]
        if (note) {
          note.favorite = !note.favorite
          closeSheet()
          showToast(note.favorite ? "Добавлено в избранное" : "Убрано из избранного")
        }
        break
      }
      case "rename-note":
        state.sheet = null
        state.readingMode = false
        state.editing = true
        state.editingTitle = true
        render()
        break
      case "edit-note-title":
        if (state.readingMode) return
        state.editing = true
        state.editingTitle = true
        render()
        break
      case "archive-note":
        closeSheet()
        showToast("Заметка перемещена в архив")
        break
      case "open-left-files":
        state.sheet = null
        state.activeLeftSection = "files"
        openPanel("left")
        break
      case "clear-search":
        state.searchQuery = ""
        state.searchFilter = "all"
        closeSheet()
        break
      case "toggle-db-view":
        state.dbView = state.dbView === "list" ? "cards" : "list"
        closeSheet()
        break
      case "open-right-section": {
        const sec = actEl.dataset.section
        state.sheet = null
        if (state.leftSections.includes(sec)) {
          state.activeLeftSection = sec
          openPanel("left")
        } else {
          state.activeRightSection = sec
          openPanel("right")
        }
        break
      }
      case "toggle-section-list":
        state.sectionListOpen = !state.sectionListOpen
        state.sectionMenu = null
        render()
        break
      case "panel-section": {
        const side = actEl.dataset.side
        const sec = actEl.dataset.section
        if (side === "left") state.activeLeftSection = sec
        else state.activeRightSection = sec
        state.sectionListOpen = false
        state.sectionMenu = null
        render()
        break
      }
      case "move-section":
        moveSection(actEl.dataset.section, actEl.dataset.target)
        break
      case "close-section-menu":
        state.sectionMenu = null
        render()
        break
      case "tree-toggle-folder": {
        const fid = actEl.dataset.folderId
        state.expandedFolders[fid] = !state.expandedFolders[fid]
        render()
        break
      }
      case "open-tree-filter-sheet":
        openSheet({ type: "tree-filter" })
        break
      case "set-tree-sort":
        state.filesSort = actEl.dataset.sort
        render()
        break
      case "toggle-tree-type": {
        const k = actEl.dataset.kind
        state.filesTypeFilter[k] = !state.filesTypeFilter[k]
        render()
        break
      }
      case "tree-type-show-all":
        state.filesTypeFilter = { note: true, database: true, canvas: true, sketch: true }
        render()
        break
      case "toggle-auto-reveal":
        state.autoRevealFile = !state.autoRevealFile
        render()
        break
      case "tree-collapse-all": {
        for (const id of collectFolderIds(FILE_TREE)) {
          state.expandedFolders[id] = false
        }
        closeSheet()
        showToast("Все папки свёрнуты")
        break
      }
      case "tree-expand-all": {
        for (const id of collectFolderIds(FILE_TREE)) {
          state.expandedFolders[id] = true
        }
        closeSheet()
        showToast("Все папки развёрнуты")
        break
      }
      case "open-tags-sort-sheet":
        openSheet({ type: "tags-sort" })
        break
      case "set-tags-sort":
        state.tagsSort = actEl.dataset.sort
        closeSheet()
        break
      case "set-links-tab":
        state.linksTab = actEl.dataset.tab
        render()
        break
      case "open-vault-sheet":
        openSheet({ type: "vault-switcher" })
        break
      case "open-vault-manage":
        openSheet({ type: "vault-manage" })
        break
      case "pick-vault-folder":
        closeSheet()
        showToast("Открыт выбор папки на устройстве…")
        break
      case "select-vault": {
        const vid = actEl.dataset.vaultId || "amby"
        const v = state.vaults.find((item) => item.id === vid)
        if (v) {
          state.activeVaultId = v.id
          closeSheet()
          showToast(`Открыто хранилище «${v.name}»`)
        }
        break
      }
      case "remove-vault": {
        const vid = actEl.dataset.vaultId
        const v = state.vaults.find((item) => item.id === vid)
        if (!v) break
        state.dialog = {
          title: `Убрать «${v.name}» из списка?`,
          desc: "Файлы на устройстве не удаляются — хранилище можно открыть снова через «Выбрать папку».",
          confirmLabel: "Убрать",
          destructive: true,
          onConfirm: () => {
            state.dialog = null
            state.vaults = state.vaults.filter((item) => item.id !== vid)
            showToast(`Хранилище «${v.name}» убрано из списка`)
          },
        }
        render()
        break
      }
      case "search-by-tag":
        state.searchQuery = ""
        state.searchFilter = actEl.dataset.tag === "android" ? "tag" : "all"
        navigate("search")
        showToast(`Фильтр по тегу #${actEl.dataset.tag}`)
        break
      case "open-item-actions":
        openSheet({ type: "item-actions", title: actEl.dataset.title }, `#${actEl.id}`)
        break
      case "open-help-sheet":
        openSheet({ type: "help-about" }, "#btn-island-menu")
        break
      case "open-slash-sheet":
        openSheet({ type: "slash" })
        break
      case "open-wikilink-sheet":
        openSheet({ type: "wikilink" })
        break
      case "toggle-reading-mode":
        state.readingMode = !state.readingMode
        state.editing = false
        state.editingTitle = false
        closeSheet()
        break
      case "toggle-source-mode":
        state.sourceMode = !state.sourceMode
        state.editing = false
        state.editingTitle = false
        closeSheet()
        break
      case "follow-wikilink":
        e.stopPropagation()
        navigate("note", { noteId: resolveWikilinkTarget(actEl.dataset.target) })
        break
      case "hide-keyboard":
        state.editing = false
        state.editingTitle = false
        if (document.activeElement && typeof document.activeElement.blur === "function") {
          document.activeElement.blur()
        }
        render()
        break
      case "kb-key": {
        const note = NOTES[state.currentNoteId]
        if (!note) break
        const key = actEl.dataset.key || ""
        if (state.editingTitle) {
          const ti = document.getElementById("active-note-title")
          recordNoteEdit(note.id, { coalesceKey: "title" })
          if (ti) {
            const start = ti.selectionStart ?? ti.value.length
            const end = ti.selectionEnd ?? start
            note.title = ti.value.slice(0, start) + key + ti.value.slice(end)
            ti.value = note.title
            ti.focus()
            ti.setSelectionRange(start + key.length, start + key.length)
            const hdr = document.getElementById("header-title-text")
            if (hdr) hdr.textContent = note.title || "Без названия"
            const chipLabel = document.querySelector(
              `.tab-chip[data-tab-id="${note.id}"] .tab-chip-label`,
            )
            if (chipLabel) chipLabel.textContent = note.title || "Без названия"
            updateToolbarHistoryButtons(note.id)
          } else {
            note.title += key
            render()
          }
        } else {
          insertTextAtBodyCaret(key, { coalesceKey: "body" })
        }
        break
      }
      case "insert-block": {
        const note = NOTES[state.currentNoteId]
        if (note) {
          const text = actEl.dataset.text || ""
          const idx = Math.max(
            0,
            Math.min(
              lastBodySelection?.start?.paraIndex ?? state.activeParaIndex,
              Math.max(0, note.paragraphs.length - 1),
            ),
          )
          const offset = Math.max(
            0,
            Math.min(
              lastBodySelection?.start?.offset ?? (note.paragraphs[idx] || "").length,
              (note.paragraphs[idx] || "").length,
            ),
          )
          recordNoteEdit(note.id)
          const cur = note.paragraphs[idx] || ""
          if (/^(## |- \[ \] |- )$/.test(text)) {
            note.paragraphs[idx] = cur.startsWith(text) ? cur : `${text}${cur}`
            pendingCaret = {
              paraIndex: idx,
              offset: cur.startsWith(text) ? offset : offset + text.length,
            }
          } else {
            note.paragraphs[idx] = cur.slice(0, offset) + text + cur.slice(offset)
            pendingCaret = { paraIndex: idx, offset: offset + text.length }
          }
          state.activeParaIndex = idx
        }
        state.sheet = null
        render()
        break
      }
      case "fmt":
        applyFormatAction(actEl.dataset.fmt)
        break
      case "download-attachment": {
        const note = NOTES[state.currentNoteId]
        const list = note?.attachments?.length ? note.attachments : NOTES["plan-0111"].attachments
        const att = list.find((a) => a.id === actEl.dataset.id)
        if (att) att.state = "ready"
        showToast("Файл загружен на телефон")
        break
      }
      case "retry-save":
        state.mode = "normal"
        showToast("Заметка сохранена")
        break
      case "set-search":
        state.searchQuery = actEl.dataset.q
        render()
        break
      case "search-filter":
        state.searchFilter = actEl.dataset.filter
        render()
        break
      case "db-view":
        state.dbView = actEl.dataset.view
        render()
        break
      case "copy-desktop-link":
        state.copiedLink = true
        render()
        break
      case "pick-conflict": {
        const active = getActiveConflict()
        const blk = active.blocks.find((b) => b.id === actEl.dataset.block)
        if (blk) blk.choice = actEl.dataset.choice
        render()
        break
      }
      case "review-conflict":
        state.conflictReview = true
        render()
        break
      case "finish-conflict": {
        const active = getActiveConflict()
        state.conflicts = state.conflicts.filter((c) => c.id !== active.id)
        state.activeConflictId = null
        state.conflictReview = false
        if (state.conflicts.length === 0 && state.mode === "conflict") {
          state.mode = "normal"
        }
        navigate("note", { noteId: active.noteId || "plan-0111", resetStack: true })
        showToast("Конфликт решён · предыдущая версия в истории")
        break
      }
      case "sync-refresh":
        showToast(
          state.mode === "offline" ? "Нет сети — отправка отложена" : "Синхронизация выполнена",
        )
        break
      case "toggle-sync-pause":
        state.syncPaused = !state.syncPaused
        render()
        break
      case "toggle-quota-warn":
        state.syncQuotaWarn = !state.syncQuotaWarn
        render()
        break
      case "ask-reset-secure-storage":
        state.dialog = {
          title: "Сбросить защищённое хранилище?",
          desc: "Будут удалены вход в синхронизацию на этом устройстве и сохранённые ключи ИИ; все заметки и файлы останутся, а после сброса нужно заново войти в синхронизацию и ввести ключи ИИ.",
          confirmLabel: "Сбросить",
          destructive: true,
          onConfirm: () => {
            state.dialog = null
            state.syncConfigured = false
            state.syncPaused = false
            showToast(
              "Хранилище сброшено. Войдите в синхронизацию заново и введите ключи ИИ ещё раз.",
            )
          },
        }
        render()
        break
      case "restore-staging-file": {
        const entry = state.stagingFiles.find((f) => f.id === actEl.dataset.id)
        if (entry) {
          showToast(
            `Сохранено как «${entry.origin} / ${entry.name.replace(/\.md$/, "")} (копия).md». Восстановленный файл остался здесь.`,
          )
        }
        break
      }
      case "delete-staging-file": {
        const id = actEl.dataset.id
        const entry = state.stagingFiles.find((f) => f.id === id)
        if (!entry) break
        state.dialog = {
          title: `Удалить «${entry.name}»?`,
          desc: "Он остался после сбоя и может быть единственной копией содержимого. Вернуть его будет нельзя.",
          confirmLabel: "Удалить",
          destructive: true,
          onConfirm: () => {
            state.dialog = null
            state.stagingFiles = state.stagingFiles.filter((f) => f.id !== id)
            showToast("Восстановленный файл удалён")
          },
        }
        render()
        break
      }
      case "ask-disconnect":
        state.dialog = {
          title: "Отключить этот телефон?",
          desc: "Синхронизация остановится. Все заметки и файлы останутся на телефоне.",
          confirmLabel: "Отключить",
          destructive: true,
          onConfirm: () => {
            state.dialog = null
            state.syncPaused = true
            showToast("Телефон отключён · файлы сохранены")
          },
        }
        render()
        break
      case "dialog-cancel":
        state.dialog = null
        render()
        break
      case "dialog-confirm":
        if (state.dialog?.onConfirm) state.dialog.onConfirm()
        break
      case "set-theme":
        state.theme = actEl.dataset.theme
        render()
        break
      case "set-text-size":
        state.textSize = actEl.dataset.size
        render()
        break
      case "set-start-screen":
        state.startScreen = actEl.dataset.start
        render()
        break
      case "restore-version":
        closeSheet()
        showToast("Версия восстановлена · предыдущая в истории")
        break
      case "item-act":
        closeSheet()
        showToast(actEl.dataset.msg)
        break
      case "fl-create-local":
        navigate("files", { resetStack: true })
        showToast("Локальное хранилище создано")
        break
      case "fl-connect":
        state.firstLaunchStep = "server"
        render()
        break
      case "fl-pick-server":
        state.serverChoice = actEl.dataset.server
        render()
        break
      case "fl-to-signin":
        state.firstLaunchStep = "signin"
        render()
        break
      case "fl-finish-signin":
        navigate("files", { resetStack: true })
        showToast("Хранилище подключено")
        break
    }
  })

  document.addEventListener("input", (e) => {
    if (e.target.id === "search-input") {
      state.searchQuery = e.target.value
      render()
      const inp = document.getElementById("search-input")
      if (inp) {
        inp.focus()
        inp.setSelectionRange(inp.value.length, inp.value.length)
      }
    } else if (e.target.id === "settings-ui-scale") {
      state.settingsUiScale = Number(e.target.value)
      const valEl = document.getElementById("mset-ui-scale-val")
      if (valEl) valEl.textContent = `${state.settingsUiScale}%`
    } else if (e.target.id === "settings-editor-font") {
      state.settingsEditorFontPx = Number(e.target.value)
      const valEl = document.getElementById("mset-editor-font-val")
      if (valEl) valEl.textContent = `${state.settingsEditorFontPx} px`
      const preview = document.getElementById("mset-text-preview")
      if (preview) preview.style.fontSize = `${state.settingsEditorFontPx}px`
      document.documentElement.style.setProperty("--note-font-size", `${state.settingsEditorFontPx}px`)
    } else if (e.target.id === "settings-line-height") {
      state.settingsLineHeight = Number(e.target.value)
      const valEl = document.getElementById("mset-line-height-val")
      if (valEl) valEl.textContent = state.settingsLineHeight.toFixed(1)
      const preview = document.getElementById("mset-text-preview")
      if (preview) preview.style.lineHeight = String(state.settingsLineHeight)
    } else if (e.target.id === "settings-search-input") {
      state.settingsQuery = e.target.value
      render()
      const inp = document.getElementById("settings-search-input")
      if (inp) {
        inp.focus()
        inp.setSelectionRange(inp.value.length, inp.value.length)
      }
    } else if (e.target.id === "panel-section-search") {
      const sec = e.target.dataset.sectionSearch
      if (sec) state.sectionSearch[sec] = e.target.value
      render()
      const inp = document.getElementById("panel-section-search")
      if (inp) {
        inp.focus()
        inp.setSelectionRange(inp.value.length, inp.value.length)
      }
    } else if (e.target.id === "active-note-title") {
      const note = NOTES[state.currentNoteId]
      if (note) {
        recordNoteEdit(note.id, { coalesceKey: "title" })
        note.title = e.target.value
        const hdr = document.getElementById("header-title-text")
        if (hdr) hdr.textContent = note.title || "Без названия"
        const chipLabel = document.querySelector(
          `.tab-chip[data-tab-id="${note.id}"] .tab-chip-label`,
        )
        if (chipLabel) chipLabel.textContent = note.title || "Без названия"
        const fUndo = document.getElementById("btn-format-undo")
        const fRedo = document.getElementById("btn-format-redo")
        if (fUndo) fUndo.disabled = false
        if (fRedo) fRedo.disabled = true
      }
    } else if (e.target.id === "note-body-editor") {
      const note = NOTES[state.currentNoteId]
      if (note) {
        syncBodyEditorToNote(e.target, note, { coalesceKey: "body" })
        scrollCaretIntoView(e.target)
      }
    }
  })

  document.addEventListener("keydown", (e) => {
    const tag = e.target?.tagName
    const isContentEditable = Boolean(e.target?.isContentEditable)
    const isTyping = tag === "INPUT" || tag === "TEXTAREA" || isContentEditable

    if (isContentEditable && e.target?.id === "note-body-editor" && (e.metaKey || e.ctrlKey)) {
      const k = e.key.toLowerCase()
      if (k === "z" && !e.shiftKey) {
        e.preventDefault()
        performNoteUndo()
        return
      }
      if ((k === "z" && e.shiftKey) || k === "y") {
        e.preventDefault()
        performNoteRedo()
        return
      }
    }

    if (e.key === "Enter" && e.target?.id === "active-note-title") {
      e.preventDefault()
      state.editingTitle = false
      pendingCaret = { paraIndex: 0, offset: 0 }
      render()
      return
    }

    if (e.key === "Escape" || (e.altKey && e.key === "ArrowLeft")) {
      e.preventDefault()
      handleBack()
      return
    }
    if (e.altKey && e.key === "ArrowRight") {
      e.preventDefault()
      handleForward()
      return
    }
    if (!isTyping && e.key === "[") {
      e.preventDefault()
      if (state.openPanel === "left") closePanel()
      else openPanel("left")
      return
    }
    if (!isTyping && e.key === "]") {
      e.preventDefault()
      if (state.openPanel === "right") closePanel()
      else openPanel("right")
    }
  })

  render()
})()
