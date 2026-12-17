/* Amby Notes Mobile Prototype — clickable Android phone prototype (new navigation).
 * Zero network requests, zero build step, pure offline JS. */
(function () {
  "use strict";

  const ICONS = window.AMBY_ICONS || {};

  function icon(name, cls = "") {
    const inner = ICONS[name] || "";
    return `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  }

  function esc(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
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
  ];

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
  };

  const FILE_TREE = [
    {
      id: "dir-inbox",
      type: "folder",
      name: "Входящие",
      createdAt: 10,
      modifiedAt: 95,
      manualOrder: 1,
      children: [
        { id: "file-inbox-1", type: "file", fileKind: "note", name: "Идея офлайн-поиска", noteId: "offline-checklist", createdAt: 85, modifiedAt: 88, manualOrder: 1 },
        { id: "file-inbox-2", type: "file", fileKind: "sketch", name: "Набросок навигации", action: "open-desktop-only", badge: "Набросок", createdAt: 92, modifiedAt: 95, manualOrder: 2 },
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
            { id: "file-plan", type: "file", fileKind: "note", name: "План релиза 0.1.11", noteId: "plan-0111", createdAt: 70, modifiedAt: 100, manualOrder: 1 },
            { id: "file-offline", type: "file", fileKind: "note", name: "Чек-лист офлайн-режима", noteId: "offline-checklist", createdAt: 60, modifiedAt: 80, manualOrder: 2 },
            { id: "file-db", type: "file", fileKind: "database", name: "Задачи релиза", action: "open-database", badge: "База", createdAt: 50, modifiedAt: 75, manualOrder: 3 },
            { id: "file-canvas", type: "file", fileKind: "canvas", name: "Карта архитектуры", action: "open-desktop-only", badge: "Холст", createdAt: 40, modifiedAt: 65, manualOrder: 4 },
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
            { id: "file-docs", type: "file", fileKind: "note", name: "Документация синхронизации", noteId: "plan-0111", createdAt: 30, modifiedAt: 55, manualOrder: 1 },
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
        { id: "file-daily-17", type: "file", fileKind: "note", name: "17 декабря 2026", noteId: "daily-16", createdAt: 96, modifiedAt: 96, manualOrder: 1 },
        { id: "file-daily-16", type: "file", fileKind: "note", name: "16 декабря 2026", noteId: "daily-16", createdAt: 80, modifiedAt: 82, manualOrder: 2 },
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
        { id: "file-reading", type: "file", fileKind: "note", name: "Список чтения", noteId: "offline-checklist", createdAt: 22, modifiedAt: 45, manualOrder: 1 },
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
        { id: "file-0110", type: "file", fileKind: "note", name: "Релиз 0.1.10", noteId: "plan-0111", createdAt: 10, modifiedAt: 20, manualOrder: 1 },
      ],
    },
  ];

  const TAGS_DATA = [
    { name: "android", count: 4 },
    { name: "релиз", count: 3 },
    { name: "дизайн", count: 2 },
    { name: "день", count: 2 },
    { name: "офлайн", count: 1 },
  ];

  const DATABASES_LIST = [
    { id: "db-release", title: "Задачи релиза", folder: "Проекты / Android", rows: 12 },
    { id: "db-reading", title: "Книги и статьи", folder: "Личное", rows: 28 },
    { id: "db-bugs", title: "Ошибки бета-версии", folder: "Проекты / Android", rows: 7 },
  ];

  const ARCHIVE_NOTES = [
    { id: "arch-0110", title: "Релиз 0.1.10", archivedAt: "12 ноября 2026", noteId: "plan-0111" },
    { id: "arch-nav-v1", title: "Черновик нижней панели v1", archivedAt: "3 ноября 2026", noteId: "offline-checklist" },
    { id: "arch-sync-old", title: "Старый протокол синка", archivedAt: "19 октября 2026", noteId: "plan-0111" },
  ];

  const NOTE_HISTORY = [
    { id: "v4", time: "Сегодня, 14:20", event: "Текущая версия", current: true },
    { id: "v3", time: "Сегодня, 11:04", event: "Перед синхронизацией" },
    { id: "v2", time: "Вчера, 19:12", event: "Автосохранение" },
    { id: "v1", time: "15 декабря, 16:40", event: "Создание заметки" },
  ];

  const TREE_SORT_OPTIONS = [
    { id: "name-asc", label: "Имя: А → Я" },
    { id: "name-desc", label: "Имя: Я → А" },
    { id: "created-desc", label: "Создание: новые → старые" },
    { id: "created-asc", label: "Создание: старые → новые" },
    { id: "modified-desc", label: "Изменение: новые → старые" },
    { id: "modified-asc", label: "Изменение: старые → новые" },
    { id: "custom", label: "Произвольная сортировка" },
  ];

  const FILE_TYPE_FILTERS = [
    { id: "note", label: "Заметки" },
    { id: "database", label: "Базы данных" },
    { id: "canvas", label: "Холсты" },
    { id: "sketch", label: "Наброски" },
  ];

  function countTree(nodes) {
    let files = 0;
    let folders = 0;
    for (const n of nodes) {
      if (n.type === "folder") {
        folders += 1;
        if (n.children) {
          const sub = countTree(n.children);
          files += sub.files;
          folders += sub.folders;
        }
      } else {
        files += 1;
      }
    }
    return { files, folders };
  }

  function pluralRu(n, one, few, many) {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return `${n} ${one}`;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} ${few}`;
    return `${n} ${many}`;
  }

  function vaultCountsText() {
    const c = countTree(FILE_TREE);
    return `${pluralRu(c.files, "файл", "файла", "файлов")}, ${pluralRu(c.folders, "папка", "папки", "папок")}`;
  }

  const FOLDERS = [
    { name: "Входящие", count: 3, desc: "Новые быстрые записи по умолчанию" },
    { name: "Проекты", count: 5, desc: "Рабочие проекты" },
    { name: "Проекты / Android", count: 4, desc: "Мобильное приложение 0.1.11" },
    { name: "Проекты / Веб", count: 2, desc: "Документация и сайт" },
    { name: "Дневник", count: 14, desc: "Ежедневные заметки" },
    { name: "Личное", count: 7, desc: "Идеи и заметки для себя" },
    { name: "Архив", count: 12, desc: "Завершённые материалы" },
  ];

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
  };

  const DATABASE_RECORDS = [
    { id: "plan-0111", title: "План релиза 0.1.11", status: "В работе", priority: "Высокий", date: "17 дек" },
    { id: "offline-checklist", title: "Чек-лист офлайн-режима", status: "Готово", priority: "Высокий", date: "15 дек" },
    { id: "daily-16", title: "Прототип Android A1", status: "На проверке", priority: "Средний", date: "17 дек" },
  ];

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
    showFullPath: false,
    currentNoteId: "plan-0111",
    editing: false,
    editingTitle: false,
    newNoteCounter: 0,
    readingMode: false,
    sourceMode: false,
    activeParaIndex: 2,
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
    expandedFolders: { "dir-inbox": true, "dir-projects": true, "dir-android": true, "dir-journal": true },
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
    toast: null,
    lastFocusSelector: null,
  };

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
  ];

  function cloneConflict(c) {
    return { ...c, blocks: c.blocks.map((b) => ({ ...b })) };
  }

  function setConflictCount(n) {
    const count = Math.max(0, Math.min(2, Number(n) || 0));
    state.conflicts = INITIAL_CONFLICTS.slice(0, count).map(cloneConflict);
    if (count === 0) {
      state.activeConflictId = null;
      if (state.mode === "conflict") state.mode = "normal";
      if (state.sheet?.type === "conflicts-list") state.sheet = null;
    } else if (state.activeConflictId && !state.conflicts.some((c) => c.id === state.activeConflictId)) {
      state.activeConflictId = state.conflicts[0].id;
    }
  }

  function getActiveConflict() {
    if (state.activeConflictId) {
      const found = state.conflicts.find((c) => c.id === state.activeConflictId);
      if (found) return found;
    }
    if (state.conflicts.length > 0) {
      state.activeConflictId = state.conflicts[0].id;
      return state.conflicts[0];
    }
    return cloneConflict(INITIAL_CONFLICTS[0]);
  }

  let toastTimer = null;
  function showToast(text) {
    state.toast = text;
    render();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      state.toast = null;
      render();
    }, 2600);
  }

  function snapshotScreen() {
    return {
      screen: state.screen,
      searchQuery: state.searchQuery,
      searchFilter: state.searchFilter,
      currentNoteId: state.currentNoteId,
      folderPath: [...state.folderPath],
    };
  }

  function applySnapshot(snap) {
    state.screen = snap.screen;
    state.searchQuery = snap.searchQuery;
    state.searchFilter = snap.searchFilter;
    state.currentNoteId = snap.currentNoteId;
    if (snap.folderPath) state.folderPath = [...snap.folderPath];
    state.editing = false;
    state.editingTitle = false;
    state.islandHidden = false;
    state.sheet = null;
    state.dialog = null;
    state.openPanel = null;
    state.sectionListOpen = false;
    state.sectionMenu = null;
  }

  // ── Navigation & Back/Forward History ─────────────────────────────────────
  function navigate(nextScreen, opts = {}) {
    if (opts.resetStack) {
      state.historyBack = [];
      state.historyForward = [];
    } else if (state.screen !== nextScreen || (opts.noteId && opts.noteId !== state.currentNoteId)) {
      state.historyBack.push(snapshotScreen());
      state.historyForward = [];
    }
    state.screen = nextScreen;
    if (opts.noteId) state.currentNoteId = opts.noteId;
    state.editing = Boolean(opts.editing);
    state.editingTitle = Boolean(opts.editingTitle);
    state.islandHidden = false;
    state.sheet = opts.sheet || null;
    state.dialog = null;
    state.openPanel = null;
    state.sectionListOpen = false;
    state.sectionMenu = null;
    render();
  }

  function openSyncSettings() {
    if (state.screen === "sync-settings") {
      state.sheet = null;
      state.openPanel = null;
      render();
      return;
    }
    if (state.screen === "settings") {
      navigate("sync-settings");
      return;
    }
    if (state.screen !== "first-launch") {
      state.historyBack.push(snapshotScreen());
    }
    state.historyBack.push({ ...snapshotScreen(), screen: "settings" });
    state.historyForward = [];
    state.screen = "sync-settings";
    state.editing = false;
    state.editingTitle = false;
    state.islandHidden = false;
    state.sheet = null;
    state.dialog = null;
    state.openPanel = null;
    state.sectionListOpen = false;
    state.sectionMenu = null;
    render();
  }

  function handleForward() {
    if (state.historyForward.length === 0) return;
    state.historyBack.push(snapshotScreen());
    const next = state.historyForward.pop();
    applySnapshot(next);
    render();
  }

  function openSheet(sheet, triggerSelector = null) {
    state.lastFocusSelector = triggerSelector;
    state.sheet = sheet;
    state.sectionListOpen = false;
    state.sectionMenu = null;
    render();
  }

  function closeSheet() {
    state.sheet = null;
    render();
    if (state.lastFocusSelector) {
      const el = document.querySelector(state.lastFocusSelector);
      if (el) el.focus();
      state.lastFocusSelector = null;
    }
  }

  function openPanel(side) {
    state.openPanel = side;
    state.sectionListOpen = false;
    state.sectionMenu = null;
    state.editing = false;
    state.editingTitle = false;
    render();
  }

  function closePanel() {
    state.openPanel = null;
    state.sectionListOpen = false;
    state.sectionMenu = null;
    render();
  }

  function handleBack() {
    // 1. Dismiss keyboard first
    if (state.editing) {
      state.editing = false;
      state.editingTitle = false;
      render();
      return;
    }
    // 2. Dismiss dialog
    if (state.dialog) {
      state.dialog = null;
      render();
      return;
    }
    // 3. Dismiss section-move popover
    if (state.sectionMenu) {
      state.sectionMenu = null;
      render();
      return;
    }
    // 4. Dismiss floating section list before panel
    if (state.sectionListOpen) {
      state.sectionListOpen = false;
      render();
      return;
    }
    // 5. Dismiss sheet
    if (state.sheet) {
      closeSheet();
      return;
    }
    // 6. Dismiss side panel
    if (state.openPanel) {
      closePanel();
      return;
    }
    // 7. First-launch sub-steps
    if (state.screen === "first-launch" && state.firstLaunchStep !== "choose") {
      state.firstLaunchStep = state.firstLaunchStep === "signin" ? "server" : "choose";
      render();
      return;
    }
    // 8. Conflict review returns to block choices; leaving conflict keeps it unresolved
    if (state.screen === "conflict" && state.conflictReview) {
      state.conflictReview = false;
      render();
      return;
    }
    if (state.screen === "conflict") {
      showToast("Конфликт остался нерешённым — обе версии сохранены");
    }
    // 9. Pop screen history
    if (state.historyBack.length > 0) {
      state.historyForward.push(snapshotScreen());
      const prev = state.historyBack.pop();
      applySnapshot(prev);
      render();
      return;
    }
    // Fallback to configured start screen
    const fallback = state.startScreen === "last-note" ? "note" : "files";
    if (state.screen !== fallback) {
      state.screen = fallback;
      state.islandHidden = false;
      render();
    }
  }

  function moveSection(sectionId, targetSide) {
    const fromKey = targetSide === "right" ? "leftSections" : "rightSections";
    const toKey = targetSide === "right" ? "rightSections" : "leftSections";
    const fromActiveKey = targetSide === "right" ? "activeLeftSection" : "activeRightSection";
    const toActiveKey = targetSide === "right" ? "activeRightSection" : "activeLeftSection";

    if (!state[fromKey].includes(sectionId)) return;
    state[fromKey] = state[fromKey].filter((id) => id !== sectionId);
    if (!state[toKey].includes(sectionId)) {
      state[toKey] = [...state[toKey], sectionId];
    }
    if (state[fromActiveKey] === sectionId) {
      state[fromActiveKey] = state[fromKey][0] || null;
    }
    state[toActiveKey] = sectionId;
    state.sectionMenu = null;
    state.sectionListOpen = false;
    const meta = SECTION_META[sectionId];
    const sideName = targetSide === "right" ? "правую" : "левую";
    showToast(`«${meta.fullLabel || meta.label}» перенесено в ${sideName} панель`);
  }

  // ── Sync Icon & Notification Indicator (Header Right, no text pill) ──────
  function syncStatusInfo() {
    if (state.conflicts.length > 0 || state.mode === "conflict") {
      const n = Math.max(1, state.conflicts.length);
      return { cls: "state-conflict", icon: "triangle-alert", text: `Конфликт · ${n}`, dotLevel: "level-decision" };
    }
    if (state.mode === "save-failed") {
      return { cls: "state-danger", icon: "octagon-alert", text: "Ошибка записи", dotLevel: "level-danger" };
    }
    if (state.mode === "offline") {
      return { cls: "state-offline", icon: "cloud-off", text: "Нет сети", dotLevel: "level-warning" };
    }
    if (state.mode === "pending") {
      return { cls: "state-pending", icon: "cloud-upload", text: "Ждут отправки · 2", dotLevel: "" };
    }
    if (state.syncPaused) {
      return { cls: "state-offline", icon: "pause", text: "Синхронизация на паузе", dotLevel: "level-warning" };
    }
    return { cls: "", icon: "cloud-check", text: "Синхронизировано", dotLevel: "" };
  }

  function syncStateOneLine() {
    if (state.conflicts.length > 0 || state.mode === "conflict") return "Конфликт версий · требуется выбор";
    if (state.mode === "save-failed") return "Ошибка записи · черновик в памяти";
    if (state.mode === "offline") return "Нет сети — изменения сохранены на устройстве";
    if (state.mode === "pending") return "Синхронизация…";
    if (state.syncPaused) return "Синхронизация на паузе";
    return "Синхронизировано · 2 мин назад";
  }

  function renderHeaderHistory(allowBackOverride = false) {
    const canBack = allowBackOverride || state.historyBack.length > 0;
    const canForward = state.historyForward.length > 0;
    return `
      <button type="button" class="touch-btn" data-action="back" ${canBack ? "" : "disabled"} aria-label="Назад по истории">
        ${icon("arrow-left", "icon-sm")}
      </button>
      <button type="button" class="touch-btn" data-action="forward" ${canForward ? "" : "disabled"} aria-label="Вперёд по истории">
        ${icon("arrow-right", "icon-sm")}
      </button>`;
  }

  function renderHeaderSyncAndNotif() {
    if (!state.syncConfigured) {
      const hasEvents = state.mode !== "empty" || state.conflicts.length > 0;
      const dotLevel =
        state.conflicts.length > 0
          ? "level-decision"
          : state.mode === "save-failed"
            ? "level-danger"
            : state.mode === "offline"
              ? "level-warning"
              : "";
      return `
        <div class="header-right-cluster">
          <button type="button" class="touch-btn header-sync-btn" id="btn-header-sync" data-action="open-sync-status" aria-label="Уведомления">
            ${icon("bell")}
            ${hasEvents ? `<span class="notif-dot ${dotLevel}" aria-hidden="true"></span>` : ""}
          </button>
        </div>`;
    }
    const info = syncStatusInfo();
    const hasNotif = state.mode !== "empty" || state.conflicts.length > 0;
    return `
      <div class="header-right-cluster">
        <button type="button" class="touch-btn header-sync-btn ${info.cls}" id="btn-header-sync" data-action="open-sync-status" aria-label="Состояние и уведомления: ${esc(info.text)}">
          ${icon(info.icon)}
          ${hasNotif ? `<span class="notif-dot ${info.dotLevel}" aria-hidden="true"></span>` : ""}
        </button>
      </div>`;
  }

  // ── Reusable Offline Graph SVG ────────────────────────────────────────────
  function renderGraphSvg(large = false, query = "") {
    const h = large ? 320 : 190;
    const q = (query || "").trim().toLowerCase();
    const nodes = [
      { label: "План 0.1.11", cx: 140, cy: large ? 140 : 88, ty: large ? 166 : 112, r: 11, cls: "graph-node-active" },
      { label: "Чек-лист", cx: 62, cy: large ? 72 : 46, ty: large ? 56 : 32, r: 8, cls: "graph-node" },
      { label: "17 дек", cx: 222, cy: large ? 80 : 50, ty: large ? 64 : 36, r: 8, cls: "graph-node" },
      { label: "#android", cx: 82, cy: large ? 236 : 148, ty: large ? 258 : 168, r: 7, cls: "graph-node-tag" },
      { label: "#релиз", cx: 210, cy: large ? 228 : 142, ty: large ? 250 : 162, r: 7, cls: "graph-node-tag" },
    ];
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
              const matched = !q || n.label.toLowerCase().includes(q);
              const op = matched ? 1 : 0.22;
              return `<circle class="${n.cls}" cx="${n.cx}" cy="${n.cy}" r="${n.r}" opacity="${op}" />
                <text class="graph-label" x="${n.cx}" y="${n.ty}" text-anchor="middle" opacity="${op}">${esc(n.label)}</text>`;
            })
            .join("")}
        </svg>
      </div>`;
  }

  // ── Compact Sync Status & Notifications Sheet Content ────────────────────
  function renderSyncStatusSheetContent() {
    const info = syncStatusInfo();
    const oneLine = syncStateOneLine();

    const events = [];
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
          </div>`);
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
        </div>`);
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
        </div>`);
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
        </div>`);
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
        </div>`);
    }

    const eventsHtml = events.length
      ? events.join("")
      : `<div class="card empty-box" style="padding:20px 14px;">
          ${icon("circle-check", "icon-lg")}
          <span>Новых уведомлений нет</span>
        </div>`;

    if (!state.syncConfigured) {
      return `
        <section style="display:flex;flex-direction:column;gap:8px;">
          ${eventsHtml}
        </section>`;
    }

    return `
      <div class="sync-status-row">
        <div class="sync-status-main ${info.cls}">
          ${icon(info.icon)}
          <span class="sync-status-text">${esc(oneLine)}</span>
        </div>
        <button type="button" class="touch-btn touch-btn-secondary" id="btn-sync-more" data-action="go-sync-settings">
          Подробнее
        </button>
      </div>

      <section style="display:flex;flex-direction:column;gap:8px;">
        <p class="section-label">Уведомления и события</p>
        ${eventsHtml}
      </section>`;
  }

  // ── Settings → Sync Screen ───────────────────────────────────────────────
  function renderSyncSettings() {
    const info = syncStatusInfo();
    const quotaPct = state.syncQuotaWarn ? 92 : 28;
    return {
      header: `
        <header class="app-header">
          ${renderHeaderHistory(true)}
          <div class="header-title-wrap">
            <h2 class="header-title">Синхронизация</h2>
            <span class="row-meta">Настройки</span>
          </div>
          ${renderHeaderSyncAndNotif()}
        </header>`,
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

          <button type="button" class="touch-btn touch-btn-danger" style="width:100%;min-height:48px;" data-action="ask-disconnect">
            ${icon("log-out", "icon-sm")} Отключить этот телефон
          </button>
        </div>`,
    };
  }

  // ── Screen Renderers ──────────────────────────────────────────────────────

  function renderFirstLaunch() {
    let body = "";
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
      `;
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
      `;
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
      `;
    }
    return {
      header: `
        <header class="app-header">
          ${
            state.firstLaunchStep !== "choose"
              ? `<button type="button" class="touch-btn" data-action="back" aria-label="Назад">${icon("arrow-left", "icon-sm")}</button>`
              : ""
          }
          <div class="header-title-wrap"><h2 class="header-title">Начало работы</h2></div>
        </header>`,
      body: `<div class="screen-body no-island-pad">${body}</div>`,
      hideIsland: true,
    };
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
        </div>`;
    }

    return `
      <div class="card">
        <div class="list-row" style="padding-right:4px;">
          <button type="button" style="flex:1;min-width:0;display:flex;align-items:center;gap:12px;background:none;border:none;text-align:left;cursor:pointer;min-height:44px;padding:0;" data-action="open-note" data-note="plan-0111">
            ${icon("file-text")}
            <span class="row-main">
              <span class="row-title">План релиза 0.1.11</span>
              <span class="row-meta">Сегодня, 14:20 · 3 вложения</span>
            </span>
          </button>
          <button type="button" class="touch-btn" id="btn-row-menu-1${compact ? "-p" : ""}" data-action="open-item-actions" data-title="План релиза 0.1.11" aria-label="Действия с заметкой План релиза 0.1.11">
            ${icon("ellipsis-vertical", "icon-sm")}
          </button>
        </div>
        <div class="list-row" style="padding-right:4px;">
          <button type="button" style="flex:1;min-width:0;display:flex;align-items:center;gap:12px;background:none;border:none;text-align:left;cursor:pointer;min-height:44px;padding:0;" data-action="open-note" data-note="offline-checklist">
            ${icon("file-text")}
            <span class="row-main">
              <span class="row-title">Чек-лист офлайн-режима</span>
              <span class="row-meta">Вчера, 19:05</span>
            </span>
          </button>
          <button type="button" class="touch-btn" id="btn-row-menu-2${compact ? "-p" : ""}" data-action="open-item-actions" data-title="Чек-лист офлайн-режима" aria-label="Действия с заметкой Чек-лист офлайн-режима">
            ${icon("ellipsis-vertical", "icon-sm")}
          </button>
        </div>
        <div class="list-row" style="padding-right:4px;">
          <button type="button" style="flex:1;min-width:0;display:flex;align-items:center;gap:12px;background:none;border:none;text-align:left;cursor:pointer;min-height:44px;padding:0;" data-action="open-note" data-note="daily-16">
            ${icon("calendar-days")}
            <span class="row-main">
              <span class="row-title">17 декабря 2026</span>
              <span class="row-meta">Дневник · Сегодня, 09:15</span>
            </span>
          </button>
          <button type="button" class="touch-btn" id="btn-row-menu-3${compact ? "-p" : ""}" data-action="open-item-actions" data-title="17 декабря 2026" aria-label="Действия с заметкой 17 декабря 2026">
            ${icon("ellipsis-vertical", "icon-sm")}
          </button>
        </div>
        <button type="button" class="list-row" data-action="open-database">
          ${icon("table-2")}
          <span class="row-main">
            <span class="row-title">Задачи спринта</span>
            <span class="row-meta">База данных · 3 записи · только просмотр</span>
          </span>
          ${icon("chevron-right", "icon-sm")}
        </button>
        <button type="button" class="list-row" data-action="open-desktop-only">
          ${icon("monitor")}
          <span class="row-main">
            <span class="row-title">Карта архитектуры</span>
            <span class="row-meta">Холст · только на компьютере</span>
          </span>
          ${icon("chevron-right", "icon-sm")}
        </button>
      </div>`;
  }

  function renderFilesStart() {
    const shortPath =
      state.folderPath.length > 2
        ? `… / ${state.folderPath[state.folderPath.length - 2]} / ${state.folderPath[state.folderPath.length - 1]}`
        : state.folderPath.join(" / ");
    const fullPath = state.folderPath.join(" / ");

    const noticeHtml =
      state.mode === "pending" && state.syncConfigured
        ? `<div class="notice-card level-info" role="status">
            <div class="notice-top">
              <span class="notice-icon level-info">${icon("cloud-upload", "icon-sm")}</span>
              <div>
                <p class="notice-title">Ожидают отправки: 2 заметки</p>
                <p class="notice-desc">Все изменения сохранены на телефоне.</p>
              </div>
            </div>
            <div class="notice-actions">
              <button type="button" class="touch-btn touch-btn-secondary" data-action="go-sync-settings">Детали синхронизации</button>
            </div>
          </div>`
        : "";

    return {
      header: `
        <header class="app-header">
          ${renderHeaderHistory()}
          <div class="header-title-wrap">
            <h2 class="header-title">${esc(state.folderPath[state.folderPath.length - 1])}</h2>
            <button type="button" class="header-path-btn" data-action="toggle-full-path" aria-expanded="${state.showFullPath}" aria-label="Показать полный путь папки">
              ${esc(state.showFullPath ? fullPath : shortPath)}
            </button>
          </div>
          ${renderHeaderSyncAndNotif()}
        </header>`,
      body: `
        <div class="screen-body">
          ${noticeHtml}
          <section>
            <div class="section-head">
              <p class="section-label">Заметки и папки</p>
            </div>
            ${renderFilesListItems(false)}
          </section>
          <p class="row-meta" style="white-space:normal;">
            Свайп от левого края открывает Файлы, Теги, Избранное, Базы данных, Архив и Граф; от правого — Свойства, Ссылки, Вложения и История.
          </p>
        </div>`,
    };
  }

  function renderNote() {
    const note = NOTES[state.currentNoteId] || NOTES["plan-0111"];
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
        : "";

    const readingBanner = state.readingMode
      ? `<div class="badge" style="align-self:flex-start;">${icon("book-open", "icon-sm")} Режим чтения (переключается в меню)</div>`
      : "";

    const paragraphsHtml = state.sourceMode
      ? `<div class="note-code-block"># ${esc(note.title || "Без названия")}\n\n${note.paragraphs.map((p) => esc(p)).join("\n\n")}</div>`
      : note.paragraphs
          .map((p, idx) => {
            if (state.editing && !state.editingTitle && idx === state.activeParaIndex) {
              return `<textarea class="note-editor-input" id="active-note-editor" aria-label="Редактируемый абзац">${esc(p)}</textarea>`;
            }
            const html = esc(p).replace(
              /\[\[([^\]]+)\]\]/g,
              `<button type="button" class="note-link" data-action="follow-wikilink" data-target="$1">$1</button>`,
            );
            const displayHtml = html || `<span style="color:var(--color-fg-subtle);">Нажмите, чтобы начать писать…</span>`;
            return `<p class="note-p ${!state.readingMode ? "editable-hint" : ""}" data-action="tap-paragraph" data-index="${idx}">${displayHtml}</p>`;
          })
          .join("");

    const attachmentsHtml = note.attachments.length
      ? `<div style="display:flex;flex-direction:column;gap:10px;margin-top:4px;">
          <p class="section-label" style="margin:0;">Вложения</p>
          ${note.attachments
            .map((a) => {
              if (a.kind === "image") {
                return `<div class="attachment-thumb">
                  ${icon("image-plus")}
                  <span>${esc(a.name)} · ${esc(a.size)} (загружено автоматически)</span>
                </div>`;
              }
              if (a.state === "remote") {
                return `<div class="attachment-card">
                  ${icon("download")}
                  <div class="row-main">
                    <span class="row-title">${esc(a.name)}</span>
                    <span class="row-meta">Не загружено на телефон · ${esc(a.size)}</span>
                  </div>
                  <button type="button" class="touch-btn touch-btn-secondary" data-action="download-attachment" data-id="${a.id}">Скачать</button>
                </div>`;
              }
              if (a.state === "ready") {
                return `<div class="attachment-card">
                  ${icon("file-text")}
                  <div class="row-main">
                    <span class="row-title">${esc(a.name)}</span>
                    <span class="row-meta">На телефоне · ${esc(a.size)}</span>
                  </div>
                  <span class="badge">Готово</span>
                </div>`;
              }
              return `<div class="attachment-card missing">
                <span class="notice-icon level-danger">${icon("file-x")}</span>
                <div class="row-main">
                  <span class="row-title">${esc(a.name)}</span>
                  <span class="row-meta" style="color:var(--color-danger-fg);">Файл не найден — отсутствует в хранилище</span>
                </div>
              </div>`;
            })
            .join("")}
        </div>`
      : "";

    const editorBarHtml = state.editing
      ? `
        <div class="format-strip" role="toolbar" aria-label="Панель форматирования">
          <div class="format-strip-scroll">
            <button type="button" class="touch-btn" data-action="note-undo" aria-label="Отменить">${icon("undo-2", "icon-sm")}</button>
            <button type="button" class="touch-btn" data-action="fmt" data-fmt="bold" aria-label="Жирный">${icon("bold", "icon-sm")}</button>
            <button type="button" class="touch-btn" data-action="fmt" data-fmt="list" aria-label="Список">${icon("list", "icon-sm")}</button>
            <button type="button" class="touch-btn" data-action="fmt" data-fmt="todo" aria-label="Задача">${icon("list-todo", "icon-sm")}</button>
            <button type="button" class="touch-btn" data-action="open-wikilink-sheet" aria-label="Ссылка">${icon("link-2", "icon-sm")}</button>
            <button type="button" class="touch-btn" data-action="fmt" data-fmt="photo" aria-label="Фото">${icon("image-plus", "icon-sm")}</button>
            <button type="button" class="touch-btn" data-action="fmt" data-fmt="h2" aria-label="Заголовок">${icon("heading-2", "icon-sm")}</button>
            <button type="button" class="touch-btn" data-action="open-slash-sheet" aria-label="Вставить блок (/)"><strong style="font-size:15px;">/</strong></button>
            <button type="button" class="touch-btn" data-action="fmt" data-fmt="indent" aria-label="Отступ">${icon("list-indent-increase", "icon-sm")}</button>
            <button type="button" class="touch-btn" data-action="note-redo" aria-label="Повторить">${icon("redo-2", "icon-sm")}</button>
          </div>
          <div class="format-strip-pin">
            <button type="button" class="touch-btn" data-action="hide-keyboard" aria-label="Скрыть клавиатуру">${icon("keyboard-off", "icon-sm")}</button>
          </div>
        </div>
        <div class="kb-panel" aria-label="Экранная клавиатура">
          <div class="kb-row">${"йцукенгшщзх".split("").map((k) => `<button type="button" class="kb-key" data-action="kb-key" data-key="${k}" aria-label="${k}">${k}</button>`).join("")}</div>
          <div class="kb-row">${"фывапролджэ".split("").map((k) => `<button type="button" class="kb-key" data-action="kb-key" data-key="${k}" aria-label="${k}">${k}</button>`).join("")}</div>
          <div class="kb-row">${"ячсмитьбю".split("").map((k) => `<button type="button" class="kb-key" data-action="kb-key" data-key="${k}" aria-label="${k}">${k}</button>`).join("")}</div>
          <div class="kb-row">
            <button type="button" class="kb-key kb-key-wide" data-action="kb-key" data-key=" " aria-label="Пробел">Пробел</button>
            <button type="button" class="kb-key" style="max-width:72px;flex:2;" data-action="hide-keyboard" aria-label="Готово">Готово</button>
          </div>
        </div>`
      : "";

    const titleHtml =
      state.editing && state.editingTitle
        ? `<input id="active-note-title" class="note-title-input" type="text" value="${esc(note.title)}" placeholder="Без названия" aria-label="Заголовок заметки" />`
        : `<h1 class="note-h1" data-action="edit-note-title">${esc(note.title || "Без названия")}</h1>`;

    return {
      header: `
        <header class="app-header">
          ${renderHeaderHistory()}
          <button type="button" class="header-title-wrap" style="background:none;border:none;text-align:left;cursor:pointer;min-height:44px;justify-content:center;" data-action="toggle-island" aria-label="Показать или скрыть островки навигации">
            <h2 class="header-title">${esc(note.title || "Без названия")}</h2>
            <span class="row-meta">${esc(note.folder)}</span>
          </button>
          ${renderHeaderSyncAndNotif()}
        </header>`,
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
    };
  }

  function renderSearch() {
    const q = state.searchQuery.trim().toLowerCase();
    const allNotes = Object.values(NOTES);
    const filtered = allNotes.filter((n) => {
      if (state.searchFilter === "folder" && !n.folder.includes("Проекты")) return false;
      if (state.searchFilter === "tag" && !n.tags.includes("#android")) return false;
      return true;
    });
    const titleMatches = filtered.filter((n) => n.title.toLowerCase().includes(q));
    const textMatches = filtered.filter(
      (n) => !titleMatches.includes(n) && n.paragraphs.some((p) => p.toLowerCase().includes(q)),
    );

    const resultsHtml = !q
      ? `<section>
          <p class="section-label">Недавние запросы</p>
          <div class="card">
            <button type="button" class="list-row" data-action="set-search" data-q="офлайн">${icon("clock-arrow-left", "icon-sm")}<span class="row-title">офлайн</span></button>
            <button type="button" class="list-row" data-action="set-search" data-q="релиз">${icon("clock-arrow-left", "icon-sm")}<span class="row-title">релиз</span></button>
          </div>
        </section>`
      : titleMatches.length + textMatches.length === 0
        ? `<div class="card empty-box">
            ${icon("search", "icon-lg")}
            <strong style="color:var(--color-fg);">Ничего не найдено</strong>
            <p style="margin:0;font-size:14px;">Попробуйте другой запрос или снимите фильтры.</p>
          </div>`
        : `${
            titleMatches.length
              ? `<section>
                  <p class="section-label">В названиях</p>
                  <div class="card">
                    ${titleMatches
                      .map(
                        (n) => `<button type="button" class="list-row" data-action="open-note" data-note="${n.id}">
                          ${icon("file-text")}
                          <span class="row-main"><span class="row-title">${esc(n.title)}</span><span class="row-meta">${esc(n.folder)}</span></span>
                          ${icon("chevron-right", "icon-sm")}
                        </button>`,
                      )
                      .join("")}
                  </div>
                </section>`
              : ""
          }
          ${
            textMatches.length
              ? `<section>
                  <p class="section-label">В тексте</p>
                  <div class="card">
                    ${textMatches
                      .map(
                        (n) => `<button type="button" class="list-row" data-action="open-note" data-note="${n.id}">
                          ${icon("file-text")}
                          <span class="row-main"><span class="row-title">${esc(n.title)}</span><span class="row-meta">${esc(n.paragraphs[0])}</span></span>
                          ${icon("chevron-right", "icon-sm")}
                        </button>`,
                      )
                      .join("")}
                  </div>
                </section>`
              : ""
          }`;

    return {
      header: `
        <header class="app-header">
          ${renderHeaderHistory()}
          <div class="header-title-wrap"><h2 class="header-title">Поиск</h2></div>
          ${renderHeaderSyncAndNotif()}
        </header>`,
      body: `
        <div class="screen-body">
          <input class="text-input" id="search-input" type="search" value="${esc(state.searchQuery)}" placeholder="Поиск по заметкам…" aria-label="Поиск по заметкам" />
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="chip-btn" data-action="search-filter" data-filter="all" aria-pressed="${state.searchFilter === "all"}">Все</button>
            <button type="button" class="chip-btn" data-action="search-filter" data-filter="folder" aria-pressed="${state.searchFilter === "folder"}">${icon("folder", "icon-sm")} Проекты</button>
            <button type="button" class="chip-btn" data-action="search-filter" data-filter="tag" aria-pressed="${state.searchFilter === "tag"}">${icon("hash", "icon-sm")} android</button>
          </div>
          ${resultsHtml}
        </div>`,
    };
  }

  function renderConflict() {
    const conflict = getActiveConflict();
    const blocks = conflict.blocks;
    const resolvedCount = blocks.filter((b) => b.choice !== null).length;
    const allResolved = resolvedCount === blocks.length;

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
                    : `${b.mine}\n${b.other}`;
              return `<p class="note-p" style="font-size:15px;white-space:pre-line;">${esc(txt)}</p>`;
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
        </button>`;

    return {
      header: `
        <header class="app-header">
          ${renderHeaderHistory(true)}
          <div class="header-title-wrap"><h2 class="header-title">Сравнение версий</h2></div>
          ${renderHeaderSyncAndNotif()}
        </header>`,
      body: `<div class="screen-body no-island-pad">${bodyHtml}</div>`,
      hideIsland: true,
    };
  }

  function renderSettings() {
    return {
      header: `
        <header class="app-header">
          ${renderHeaderHistory()}
          <div class="header-title-wrap"><h2 class="header-title">Настройки</h2></div>
          ${renderHeaderSyncAndNotif()}
        </header>`,
      body: `
        <div class="screen-body">
          <section>
            <p class="section-label">Внешний вид</p>
            <div class="card card-pad" style="display:flex;flex-direction:column;gap:12px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <span style="font-size:15px;">Тема</span>
                <div style="display:flex;gap:8px;">
                  <button type="button" class="chip-btn" data-action="set-theme" data-theme="light" aria-pressed="${state.theme === "light"}">${icon("sun", "icon-sm")} Светлая</button>
                  <button type="button" class="chip-btn" data-action="set-theme" data-theme="dark" aria-pressed="${state.theme === "dark"}">${icon("moon", "icon-sm")} Тёмная</button>
                </div>
              </div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <span style="font-size:15px;">Размер текста</span>
                <div style="display:flex;gap:8px;">
                  <button type="button" class="chip-btn" data-action="set-text-size" data-size="normal" aria-pressed="${state.textSize === "normal"}" aria-label="Размер текста 17 пикселей">17</button>
                  <button type="button" class="chip-btn" data-action="set-text-size" data-size="large" aria-pressed="${state.textSize === "large"}" aria-label="Размер текста 19 пикселей">19</button>
                  <button type="button" class="chip-btn" data-action="set-text-size" data-size="xlarge" aria-pressed="${state.textSize === "xlarge"}" aria-label="Размер текста 21 пиксель">21</button>
                </div>
              </div>
            </div>
          </section>

          <section>
            <p class="section-label">Запуск и хранилище</p>
            <div class="card card-pad" style="display:flex;flex-direction:column;gap:10px;margin-bottom:10px;">
              <span style="font-size:15px;">При запуске открывать</span>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="button" class="chip-btn" data-action="set-start-screen" data-start="last-note" aria-pressed="${state.startScreen === "last-note"}">Последнюю заметку</button>
                <button type="button" class="chip-btn" data-action="set-start-screen" data-start="files" aria-pressed="${state.startScreen === "files"}">Список файлов</button>
              </div>
            </div>
            <div class="card">
              <button type="button" class="list-row" data-action="go-sync-settings">
                ${icon("cloud-check")}
                <span class="row-main"><span class="row-title">Синхронизация и устройства</span><span class="row-meta">${esc(syncStatusInfo().text)}</span></span>
                ${icon("chevron-right", "icon-sm")}
              </button>
            </div>
          </section>

          <div class="card card-pad">
            <div class="row-title">Amby Notes · 0.1.11</div>
            <div class="row-meta">Локальное хранилище в памяти приложения</div>
          </div>
        </div>`,
    };
  }

  function renderDatabase() {
    const itemsHtml =
      state.dbView === "list"
        ? `<div class="card">
            ${DATABASE_RECORDS.map(
              (r) => `<button type="button" class="list-row" data-action="open-note" data-note="${r.id}">
                ${icon("file-text")}
                <span class="row-main">
                  <span class="row-title">${esc(r.title)}</span>
                  <span class="row-meta">${esc(r.status)} · ${esc(r.priority)} · ${esc(r.date)}</span>
                </span>
                ${icon("chevron-right", "icon-sm")}
              </button>`,
            ).join("")}
          </div>`
        : `<div class="db-cards">
            ${DATABASE_RECORDS.map(
              (r) => `<button type="button" class="card card-pad" style="text-align:left;cursor:pointer;display:flex;flex-direction:column;gap:8px;" data-action="open-note" data-note="${r.id}">
                <div class="row-title">${esc(r.title)}</div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <span class="badge">${esc(r.status)}</span>
                  <span class="badge">${esc(r.priority)}</span>
                  <span class="badge">${esc(r.date)}</span>
                </div>
              </button>`,
            ).join("")}
          </div>`;

    return {
      header: `
        <header class="app-header">
          ${renderHeaderHistory()}
          <div class="header-title-wrap">
            <h2 class="header-title">Задачи спринта</h2>
            <span class="row-meta">База данных · только просмотр</span>
          </div>
          ${renderHeaderSyncAndNotif()}
        </header>`,
      body: `
        <div class="screen-body">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="badge">${icon("lock", "icon-sm")} Только просмотр</span>
            <div style="display:flex;gap:8px;">
              <button type="button" class="chip-btn" data-action="db-view" data-view="list" aria-pressed="${state.dbView === "list"}">${icon("list", "icon-sm")} Список</button>
              <button type="button" class="chip-btn" data-action="db-view" data-view="cards" aria-pressed="${state.dbView === "cards"}">${icon("layout-grid", "icon-sm")} Карточки</button>
            </div>
          </div>
          ${itemsHtml}
        </div>`,
    };
  }

  function renderGraphScreen() {
    return {
      header: `
        <header class="app-header">
          ${renderHeaderHistory()}
          <div class="header-title-wrap">
            <h2 class="header-title">Граф заметок</h2>
            <span class="row-meta">5 узлов · офлайн-просмотр</span>
          </div>
          ${renderHeaderSyncAndNotif()}
        </header>`,
      body: `
        <div class="screen-body">
          ${renderGraphSvg(true)}
          <section>
            <p class="section-label">Узлы на графе</p>
            <div class="card">
              ${Object.values(NOTES)
                .map(
                  (n) => `<button type="button" class="list-row" data-action="open-note" data-note="${n.id}">
                    ${icon("file-text")}
                    <span class="row-main"><span class="row-title">${esc(n.title)}</span><span class="row-meta">${esc(n.folder)} · ${n.tags.join(" ")}</span></span>
                    ${icon("chevron-right", "icon-sm")}
                  </button>`,
                )
                .join("")}
            </div>
          </section>
        </div>`,
    };
  }

  function renderDesktopOnly() {
    const item = state.desktopOnlyItem;
    return {
      header: `
        <header class="app-header">
          ${renderHeaderHistory(true)}
          <div class="header-title-wrap"><h2 class="header-title">${esc(item.title)}</h2></div>
          ${renderHeaderSyncAndNotif()}
        </header>`,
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
    };
  }

  // ── Side Panels (desktop-like sections + refined bottom pill section switcher) ──

  function compareTreeNodes(a, b) {
    switch (state.filesSort) {
      case "name-desc":
        return b.name.localeCompare(a.name, "ru");
      case "created-desc":
        return (b.createdAt || 0) - (a.createdAt || 0);
      case "created-asc":
        return (a.createdAt || 0) - (b.createdAt || 0);
      case "modified-desc":
        return (b.modifiedAt || 0) - (a.modifiedAt || 0);
      case "modified-asc":
        return (a.modifiedAt || 0) - (b.modifiedAt || 0);
      case "custom":
        return (a.manualOrder || 0) - (b.manualOrder || 0);
      case "name-asc":
      default:
        return a.name.localeCompare(b.name, "ru");
    }
  }

  function sortTreeNodes(nodes) {
    const folders = nodes.filter((n) => n.type === "folder").sort(compareTreeNodes);
    const files = nodes.filter((n) => n.type !== "folder").sort(compareTreeNodes);
    return [...folders, ...files];
  }

  function hasTypeFilterRestriction() {
    return Object.values(state.filesTypeFilter).some((v) => !v);
  }

  function isTreeFilterActive() {
    return state.filesSort !== "name-asc" || hasTypeFilterRestriction();
  }

  function filterTreeNodes(nodes, query) {
    const q = (query || "").trim().toLowerCase();
    const typeRestricted = hasTypeFilterRestriction();
    const out = [];
    for (const node of nodes) {
      if (node.type === "folder") {
        const folderMatches = q && node.name.toLowerCase().includes(q);
        const filteredChildren = filterTreeNodes(node.children || [], folderMatches ? "" : q);
        if (q) {
          if (folderMatches || filteredChildren.length > 0) {
            out.push({ ...node, children: filteredChildren, _forceOpen: true });
          }
        } else if (!typeRestricted || filteredChildren.length > 0) {
          out.push({ ...node, children: filteredChildren });
        }
      } else {
        const kind = node.fileKind || "note";
        if (!state.filesTypeFilter[kind]) continue;
        if (q && !node.name.toLowerCase().includes(q)) continue;
        out.push(node);
      }
    }
    return out;
  }

  function collectFolderIds(nodes, out = []) {
    for (const n of nodes) {
      if (n.type === "folder") {
        out.push(n.id);
        if (n.children) collectFolderIds(n.children, out);
      }
    }
    return out;
  }

  function fileKindIcon(node) {
    if (node.fileKind === "database") return "table-2";
    if (node.fileKind === "canvas") return "monitor";
    if (node.fileKind === "sketch") return "pen-tool";
    return "file-text";
  }

  function renderFileTreeNodes(nodes, depth = 0) {
    return sortTreeNodes(nodes)
      .map((node) => {
        const padLeft = 10 + depth * 16;
        if (node.type === "folder") {
          const isOpen = Boolean(node._forceOpen || state.expandedFolders[node.id]);
          const childrenHtml = isOpen && node.children ? renderFileTreeNodes(node.children, depth + 1) : "";
          return `
            <button type="button" class="tree-row tree-folder" style="padding-left:${padLeft}px;" data-action="tree-toggle-folder" data-folder-id="${node.id}" aria-expanded="${isOpen}">
              <span class="tree-chevron">${icon(isOpen ? "chevron-down" : "chevron-right", "icon-sm")}</span>
              ${icon("folder", "icon-sm")}
              <span class="tree-label">${esc(node.name)}</span>
            </button>
            ${childrenHtml}`;
        }
        const isActive =
          state.autoRevealFile &&
          state.screen === "note" &&
          node.noteId &&
          node.noteId === state.currentNoteId &&
          node.id === "file-plan";
        const actionAttr = node.action
          ? `data-action="${node.action}"`
          : `data-action="open-note" data-note="${node.noteId || "plan-0111"}"`;
        const badgeHtml = node.badge ? `<span class="tree-badge">${esc(node.badge)}</span>` : "";
        return `
          <button type="button" class="tree-row tree-file ${isActive ? "tree-active" : ""}" style="padding-left:${padLeft + 18}px;" ${actionAttr}>
            ${icon(fileKindIcon(node), "icon-sm")}
            <span class="tree-label">${esc(node.name)}</span>
            ${badgeHtml}
          </button>`;
      })
      .join("");
  }

  function renderPanelSearchRow(sectionId, placeholder, trailingHtml = "") {
    const val = state.sectionSearch[sectionId] || "";
    return `
      <div class="panel-search-row">
        <div class="panel-search-field">
          ${icon("search", "icon-sm")}
          <input id="panel-section-search" data-section-search="${sectionId}" type="search" value="${esc(val)}" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" />
        </div>
        ${trailingHtml}
      </div>`;
  }

  function renderPanelTopSearch(sectionId) {
    if (!sectionId) return "";
    if (sectionId === "files") {
      const filterBtn = `
        <button type="button" class="panel-search-btn ${isTreeFilterActive() ? "is-active" : ""}" data-action="open-tree-filter-sheet" aria-label="Сортировка, фильтр и вид дерева" title="Сортировка, фильтр и вид дерева">
          ${icon("sliders-horizontal", "icon-sm")}
        </button>`;
      return renderPanelSearchRow("files", "Поиск файлов", filterBtn);
    }
    if (sectionId === "tags") {
      const sortBtn = `
        <button type="button" class="panel-search-btn ${state.tagsSort === "name" ? "is-active" : ""}" data-action="open-tags-sort-sheet" aria-label="Порядок тегов" title="Порядок тегов">
          ${icon("arrow-up-down", "icon-sm")}
        </button>`;
      return renderPanelSearchRow("tags", "Поиск тегов", sortBtn);
    }
    const placeholders = {
      favorites: "Поиск в избранном",
      databases: "Поиск баз данных",
      archive: "Найти заметку в архиве…",
      graph: "Поиск в графе",
      properties: "Поиск свойств",
      links: "Поиск ссылок",
      attachments: "Поиск вложений",
      history: "Дата или событие…",
    };
    return renderPanelSearchRow(sectionId, placeholders[sectionId] || "Поиск…");
  }

  function renderPanelSectionContent(sectionId) {
    const note = NOTES[state.currentNoteId] || NOTES["plan-0111"];
    const q = (state.sectionSearch[sectionId] || "").trim().toLowerCase();

    if (!sectionId) {
      return `<div class="empty-box">
        ${icon("panel-left", "icon-lg")}
        <strong style="color:var(--color-fg);">Нет разделов</strong>
        <p style="margin:0;font-size:13px;">Удерживайте раздел в списке другой панели, чтобы перенести его сюда.</p>
      </div>`;
    }

    if (sectionId === "files") {
      if (state.mode === "empty") {
        return `
          <div class="empty-box">
            ${icon("folder", "icon-lg")}
            <strong style="color:var(--color-fg);">Хранилище пусто</strong>
            <p style="margin:0;font-size:13px;">Создайте первую заметку кнопкой «+» на островке внизу.</p>
          </div>`;
      }

      const filteredTree = filterTreeNodes(FILE_TREE, q);
      return filteredTree.length
        ? `<div class="tree-list" role="tree" aria-label="Файлы хранилища">
            ${renderFileTreeNodes(filteredTree, 0)}
          </div>`
        : `<div class="empty-box">${icon("search", "icon-lg")}<span>Ничего не найдено</span></div>`;
    }

    if (sectionId === "tags") {
      const list = TAGS_DATA.filter((t) => !q || t.name.toLowerCase().includes(q)).sort((a, b) =>
        state.tagsSort === "name" ? a.name.localeCompare(b.name, "ru") : b.count - a.count,
      );
      return list.length
        ? `<div class="card">
            ${list
              .map(
                (t) => `<button type="button" class="list-row" data-action="search-by-tag" data-tag="${esc(t.name)}">
                  ${icon("hash", "icon-sm")}
                  <span class="row-main"><span class="row-title">${esc(t.name)}</span></span>
                  <span class="badge">${t.count}</span>
                </button>`,
              )
              .join("")}
          </div>`
        : `<div class="empty-box">${icon("hash", "icon-lg")}<span>Теги не найдены</span></div>`;
    }

    if (sectionId === "favorites") {
      const favs = Object.values(NOTES).filter(
        (n) => n.favorite && (!q || n.title.toLowerCase().includes(q) || n.folder.toLowerCase().includes(q)),
      );
      return favs.length
        ? `<div class="card">
            ${favs
              .map(
                (n) => `<button type="button" class="list-row" data-action="open-note" data-note="${n.id}">
                  ${icon("star", "icon-sm")}
                  <span class="row-main"><span class="row-title">${esc(n.title)}</span><span class="row-meta">${esc(n.folder)}</span></span>
                </button>`,
              )
              .join("")}
          </div>`
        : `<div class="empty-box">${icon("star", "icon-lg")}<span>Ничего не найдено</span></div>`;
    }

    if (sectionId === "databases") {
      const dbs = DATABASES_LIST.filter(
        (d) => !q || d.title.toLowerCase().includes(q) || d.folder.toLowerCase().includes(q),
      );
      return dbs.length
        ? `<div class="card">
            ${dbs
              .map(
                (d) => `<button type="button" class="list-row" data-action="open-database">
                  ${icon("table-2", "icon-sm")}
                  <span class="row-main"><span class="row-title">${esc(d.title)}</span><span class="row-meta">${esc(d.folder)} · ${d.rows}</span></span>
                  <span class="badge">Чтение</span>
                </button>`,
              )
              .join("")}
          </div>`
        : `<div class="empty-box">${icon("table-2", "icon-lg")}<span>Базы данных не найдены</span></div>`;
    }

    if (sectionId === "archive") {
      const items = ARCHIVE_NOTES.filter(
        (a) => !q || a.title.toLowerCase().includes(q) || a.archivedAt.toLowerCase().includes(q),
      );
      return items.length
        ? `<div class="card">
            ${items
              .map(
                (a) => `<button type="button" class="list-row" data-action="open-note" data-note="${a.noteId}">
                  ${icon("archive", "icon-sm")}
                  <span class="row-main"><span class="row-title">${esc(a.title)}</span><span class="row-meta">В архиве с ${esc(a.archivedAt)}</span></span>
                </button>`,
              )
              .join("")}
          </div>`
        : `<div class="empty-box">${icon("archive", "icon-lg")}<span>В архиве ничего не найдено</span></div>`;
    }

    if (sectionId === "graph") {
      return `
        ${renderGraphSvg(false, q)}
        <button type="button" class="touch-btn touch-btn-primary" style="width:100%;min-height:46px;" data-action="open-graph">
          ${icon("share-2", "icon-sm")} Открыть граф
        </button>`;
    }

    if (sectionId === "properties") {
      const props = [
        {
          key: "Статус",
          val: "В работе",
          html: `<label style="font-size:13px;color:var(--color-fg-muted);display:flex;flex-direction:column;gap:4px;">Статус
            <input class="text-input" value="В работе" aria-label="Статус" />
          </label>`,
        },
        {
          key: "Дата релиза",
          val: "2026-12-20",
          html: `<label style="font-size:13px;color:var(--color-fg-muted);display:flex;flex-direction:column;gap:4px;">Дата релиза
            <input class="text-input" value="2026-12-20" aria-label="Дата релиза" />
          </label>`,
        },
        {
          key: "Готово к проверке",
          val: "да",
          html: `<div style="display:flex;align-items:center;justify-content:space-between;min-height:44px;">
            <span style="font-size:15px;">Готово к проверке</span>
            <input type="checkbox" checked style="width:22px;height:22px;" aria-label="Готово к проверке" />
          </div>`,
        },
        {
          key: "Формула",
          val: "сложное свойство",
          html: `<div class="notice-card level-info">
            <div class="notice-top">
              <span class="notice-icon level-info">${icon("info", "icon-sm")}</span>
              <p class="notice-desc" style="margin:0;">Сложное свойство «формула» сохранено без изменений — редактируется на компьютере.</p>
            </div>
          </div>`,
        },
      ].filter((p) => !q || p.key.toLowerCase().includes(q) || p.val.toLowerCase().includes(q));

      return props.length
        ? `<div class="card card-pad" style="display:flex;flex-direction:column;gap:10px;">
            ${props.map((p) => p.html).join("")}
          </div>`
        : `<div class="empty-box">${icon("sliders-horizontal", "icon-lg")}<span>Свойства не найдены</span></div>`;
    }

    if (sectionId === "links") {
      const outgoing = [
        { id: "offline-checklist", title: "Чек-лист офлайн-режима", meta: "Проекты / Android" },
        { id: "daily-16", title: "17 декабря 2026", meta: "Дневник" },
      ];
      const incoming = [
        { id: "daily-16", title: "17 декабря 2026", meta: "Дневник · «Проверить новую навигацию…»" },
        { id: "offline-checklist", title: "Чек-лист офлайн-режима", meta: "Проекты / Android · «Связано с планом 0.1.11»" },
      ];
      const isOutgoing = state.linksTab !== "incoming";
      const list = (isOutgoing ? outgoing : incoming).filter(
        (item) => !q || item.title.toLowerCase().includes(q) || item.meta.toLowerCase().includes(q),
      );
      const toggle = `
        <div class="panel-segmented" role="group" aria-label="Тип ссылок">
          <button type="button" class="panel-seg-btn" data-action="set-links-tab" data-tab="outgoing" aria-pressed="${isOutgoing}">Исходящие</button>
          <button type="button" class="panel-seg-btn" data-action="set-links-tab" data-tab="incoming" aria-pressed="${!isOutgoing}">Входящие</button>
        </div>`;
      const body = list.length
        ? `<div class="card">
            ${list
              .map(
                (item) => `<button type="button" class="list-row" data-action="open-note" data-note="${item.id}">
                  ${icon(isOutgoing ? "link-2" : "corner-up-left", "icon-sm")}
                  <span class="row-main"><span class="row-title">${esc(item.title)}</span><span class="row-meta">${esc(item.meta)}</span></span>
                </button>`,
              )
              .join("")}
          </div>`
        : `<div class="empty-box">${icon("link-2", "icon-lg")}<span>Ссылки не найдены</span></div>`;
      return `${toggle}${body}`;
    }

    if (sectionId === "attachments") {
      const rawAtts = note.attachments && note.attachments.length ? note.attachments : NOTES["plan-0111"].attachments;
      const atts = rawAtts.filter((a) => !q || a.name.toLowerCase().includes(q));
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
                  </div>`;
                }
                if (a.state === "remote") {
                  return `<div class="attachment-card att-row-remote">
                    <span class="att-thumb">${icon("download", "icon-sm")}</span>
                    <span class="row-main"><span class="row-title">${esc(a.name)}</span><span class="row-meta">${esc(a.size)} · не загружен</span></span>
                    <button type="button" class="touch-btn touch-btn-secondary" data-action="download-attachment" data-id="${a.id}" aria-label="Загрузить ${esc(a.name)}">
                      ${icon("download", "icon-sm")}
                    </button>
                  </div>`;
                }
                if (a.state === "missing") {
                  return `<div class="attachment-card att-row-missing">
                    <span class="att-thumb" style="color:var(--color-danger-fg);">${icon("file-x", "icon-sm")}</span>
                    <span class="row-main"><span class="row-title">${esc(a.name)}</span><span class="row-meta" style="color:var(--color-danger-fg);">Файл отсутствует</span></span>
                  </div>`;
                }
                return `<div class="attachment-card">
                  <span class="att-thumb">${icon("paperclip", "icon-sm")}</span>
                  <span class="row-main"><span class="row-title">${esc(a.name)}</span><span class="row-meta">${esc(a.size)} · на телефоне</span></span>
                </div>`;
              })
              .join("")}
          </div>`
        : `<div class="empty-box">${icon("paperclip", "icon-lg")}<span>Вложения не найдены</span></div>`;
    }

    // history
    const versions = NOTE_HISTORY.filter(
      (v) => !q || v.time.toLowerCase().includes(q) || v.event.toLowerCase().includes(q),
    );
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
      : `<div class="empty-box">${icon("clock-arrow-left", "icon-lg")}<span>Версии не найдены</span></div>`;
  }

  function renderSidePanel() {
    if (!state.openPanel) return "";
    const side = state.openPanel;
    const sections = side === "left" ? state.leftSections : state.rightSections;
    let activeId = side === "left" ? state.activeLeftSection : state.activeRightSection;
    if (!sections.includes(activeId)) {
      activeId = sections[0] || null;
      if (side === "left") state.activeLeftSection = activeId;
      else state.activeRightSection = activeId;
    }

    const activeMeta = activeId ? SECTION_META[activeId] : null;
    const pillLabel = activeMeta ? activeMeta.label : "Нет разделов";
    const pillIcon = activeMeta ? activeMeta.icon : side === "left" ? "panel-left" : "panel-right";

    const sectionListPopover = state.sectionListOpen
      ? `<div class="section-list-popover" role="listbox" aria-label="Выбор раздела панели">
          ${
            sections.length
              ? sections
                  .map((id) => {
                    const m = SECTION_META[id];
                    const isCurrent = id === activeId;
                    return `<button type="button" class="section-list-item" role="option" aria-selected="${isCurrent}" data-action="panel-section" data-side="${side}" data-section="${id}">
                      ${icon(m.icon, "icon-sm")}
                      <span class="section-list-item-label">${esc(m.label)}</span>
                      ${isCurrent ? icon("check", "icon-sm") : ""}
                    </button>`;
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
      : "";

    const movePopover =
      state.sectionMenu && state.sectionMenu.side === side
        ? (() => {
            const m = SECTION_META[state.sectionMenu.sectionId];
            const targetSide = side === "left" ? "right" : "left";
            const targetLabel =
              targetSide === "right" ? "Перенести в правую панель" : "Перенести в левую панель";
            return `
              <div class="section-move-popover" role="menu" aria-label="Действия с разделом ${esc(m.label)}">
                <div class="section-move-label">Раздел «${esc(m.label)}»</div>
                <button type="button" class="touch-btn touch-btn-secondary" style="width:100%;justify-content:flex-start;" data-action="move-section" data-section="${m.id}" data-target="${targetSide}">
                  ${icon(targetSide === "right" ? "panel-right" : "panel-left", "icon-sm")} ${targetLabel}
                </button>
                <button type="button" class="touch-btn" style="width:100%;justify-content:flex-start;" data-action="close-section-menu">
                  Отмена
                </button>
              </div>`;
          })()
        : "";

    const topSearchHtml = renderPanelTopSearch(activeId);
    const vaultPinnedHtml =
      activeId === "files"
        ? `<div class="panel-vault-pinned">
            <button type="button" class="panel-vault-header" data-action="open-vault-sheet" aria-label="Выбрать хранилище: Amby">
              <span class="panel-vault-title">Amby ${icon("chevron-down", "icon-sm")}</span>
              <span class="panel-vault-meta">${esc(vaultCountsText())}</span>
            </button>
          </div>`
        : "";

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
      </div>`;
  }

  // ── Sheets & Dialogs ──────────────────────────────────────────────────────

  function renderSheet() {
    if (!state.sheet) return "";
    const s = state.sheet;
    let title = "";
    let body = "";
    let footer = "";

    if (s.type === "create-menu") {
      title = "Создать";
      body = `
        <div class="card">
          <button type="button" class="list-row" data-action="create-new-note">
            ${icon("file-text")}<span class="row-main"><span class="row-title">Новая заметка</span><span class="row-meta">Пустая заметка в редакторе</span></span>
          </button>
          <button type="button" class="list-row" data-action="open-template-sheet">
            ${icon("layout-grid")}<span class="row-main"><span class="row-title">Заметка из шаблона…</span><span class="row-meta">Встреча, проект или обзор недели</span></span>
            ${icon("chevron-right", "icon-sm")}
          </button>
          <button type="button" class="list-row" data-action="create-new-folder">
            ${icon("folder-plus")}<span class="row-main"><span class="row-title">Новая папка</span><span class="row-meta">Создать в текущем разделе</span></span>
          </button>
          <button type="button" class="list-row" data-action="create-daily-note">
            ${icon("calendar-days")}<span class="row-main"><span class="row-title">Дневная заметка</span><span class="row-meta">Открыть 17 декабря 2026</span></span>
          </button>
        </div>`;
    } else if (s.type === "template-picker") {
      title = "Заметка из шаблона";
      body = `
        <div class="card">
          <button type="button" class="list-row" data-action="create-from-template" data-tpl="meeting">
            ${icon("file-text")}<span class="row-main"><span class="row-title">Встреча</span><span class="row-meta">Участники, повестка, итоги</span></span>
          </button>
          <button type="button" class="list-row" data-action="create-from-template" data-tpl="project">
            ${icon("file-text")}<span class="row-main"><span class="row-title">Проект</span><span class="row-meta">Цель, этапы, открытые вопросы</span></span>
          </button>
          <button type="button" class="list-row" data-action="create-from-template" data-tpl="weekly">
            ${icon("file-text")}<span class="row-main"><span class="row-title">Еженедельный обзор</span><span class="row-meta">Сделано, фокус, заметки</span></span>
          </button>
        </div>`;
    } else if (s.type === "app-menu") {
      title = "Меню";
      const info = syncStatusInfo();
      if (state.screen === "note") {
        const note = NOTES[state.currentNoteId] || NOTES["plan-0111"];
        body = `
          <div class="card">
            <button type="button" class="list-row" data-action="toggle-reading-mode">
              ${icon("book-open")}<span class="row-main"><span class="row-title">${state.readingMode ? "Режим правки" : "Режим чтения"}</span><span class="row-meta">${state.readingMode ? "Разрешить редактирование заметки" : "Отключает случайный вход в правку"}</span></span>
            </button>
            <button type="button" class="list-row" data-action="toggle-source-mode">
              ${icon("code-xml")}<span class="row-main"><span class="row-title">${state.sourceMode ? "Обычный вид" : "Исходный код"}</span><span class="row-meta">Просмотр Markdown без форматирования</span></span>
            </button>
            <button type="button" class="list-row" data-action="toggle-note-favorite">
              ${icon("star")}<span class="row-main"><span class="row-title">${note.favorite ? "Убрать из избранного" : "Закрепить в избранном"}</span></span>
            </button>
            <button type="button" class="list-row" data-action="rename-note">
              ${icon("type")}<span class="row-main"><span class="row-title">Переименовать</span></span>
            </button>
            <button type="button" class="list-row" data-action="item-act" data-msg="Выберите папку назначения">
              ${icon("folder")}<span class="row-main"><span class="row-title">Переместить</span></span>
            </button>
            <button type="button" class="list-row" data-action="item-act" data-msg="Заметка готова к отправке">
              ${icon("share-2")}<span class="row-main"><span class="row-title">Поделиться</span></span>
            </button>
            <button type="button" class="list-row" data-action="open-right-section" data-section="history">
              ${icon("clock-arrow-left")}<span class="row-main"><span class="row-title">Версии</span><span class="row-meta">История изменений заметки</span></span>
              ${icon("chevron-right", "icon-sm")}
            </button>
            <button type="button" class="list-row" data-action="archive-note">
              ${icon("archive")}<span class="row-main"><span class="row-title">В архив</span><span class="row-meta">Переместить в раздел «Архив»</span></span>
            </button>
          </div>`;
      } else if (state.screen === "files") {
        body = `
          <div class="card">
            <button type="button" class="list-row" data-action="open-left-files">
              ${icon("folder")}<span class="row-main"><span class="row-title">Дерево файлов</span><span class="row-meta">Открыть левую панель</span></span>
              ${icon("chevron-right", "icon-sm")}
            </button>
            <button type="button" class="list-row" data-action="open-tree-filter-sheet">
              ${icon("sliders-horizontal")}<span class="row-main"><span class="row-title">Сортировка и фильтр дерева</span></span>
              ${icon("chevron-right", "icon-sm")}
            </button>
          </div>`;
      } else if (state.screen === "search") {
        body = `
          <div class="card">
            <button type="button" class="list-row" data-action="clear-search">
              ${icon("rotate-ccw")}<span class="row-main"><span class="row-title">Сбросить поиск</span></span>
            </button>
          </div>`;
      } else if (state.screen === "database") {
        body = `
          <div class="card">
            <button type="button" class="list-row" data-action="toggle-db-view">
              ${icon("layout-grid")}<span class="row-main"><span class="row-title">${state.dbView === "list" ? "Вид: карточки" : "Вид: список"}</span></span>
            </button>
          </div>`;
      } else {
        body = `<p class="row-meta" style="margin:4px 2px;white-space:normal;">Настройки, синхронизация и справка закреплены внизу.</p>`;
      }

      const hasNotif = state.mode !== "empty";
      footer = `
        <div class="sheet-footer-icons" role="toolbar" aria-label="Приложение">
          <button type="button" class="sheet-footer-icon-btn" data-action="go-settings" aria-label="Настройки" title="Настройки">
            ${icon("settings")}
          </button>
          <button type="button" class="sheet-footer-icon-btn" data-action="go-sync-settings" aria-label="Синхронизация (настройки): ${esc(info.text)}" title="Синхронизация">
            ${icon(info.icon)}
            ${hasNotif ? `<span class="notif-dot ${info.dotLevel}" aria-hidden="true"></span>` : ""}
          </button>
          <button type="button" class="sheet-footer-icon-btn" data-action="open-help-sheet" aria-label="Справка и о программе" title="Справка">
            ${icon("circle-help")}
          </button>
        </div>`;
    } else if (s.type === "sync-status") {
      title = state.syncConfigured ? "Состояние и уведомления" : "Уведомления";
      body = renderSyncStatusSheetContent();
    } else if (s.type === "conflicts-list") {
      title =
        state.conflicts.length === 1
          ? "Конфликт версий"
          : `Конфликты версий (${state.conflicts.length})`;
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
          </div>`;
    } else if (s.type === "item-actions") {
      title = s.title || "Действия";
      body = `<div class="card">
        <button type="button" class="list-row" data-action="item-act" data-msg="Переименование открыто">${icon("type", "icon-sm")}<span class="row-title">Переименовать</span></button>
        <button type="button" class="list-row" data-action="item-act" data-msg="Выберите папку назначения">${icon("folder", "icon-sm")}<span class="row-title">Переместить</span></button>
        <button type="button" class="list-row" data-action="item-act" data-msg="Добавлено в избранное">${icon("star", "icon-sm")}<span class="row-title">В избранное</span></button>
        <button type="button" class="list-row" data-action="item-act" data-msg="Заметка перемещена в архив">${icon("archive", "icon-sm")}<span class="row-title">В архив</span></button>
      </div>`;
    } else if (s.type === "help-about") {
      title = "Справка и о программе";
      body = `
        <div class="card card-pad" style="display:flex;flex-direction:column;gap:8px;">
          <div class="row-title">Amby Notes · Android 0.1.11</div>
          <p class="row-meta" style="white-space:normal;line-height:1.45;">
            Локальное хранилище Markdown в памяти телефона. Все заметки и вложения открываются без интернета.
          </p>
        </div>
        <div class="card card-pad" style="display:flex;flex-direction:column;gap:6px;font-size:13px;color:var(--color-fg-muted);">
          <strong style="color:var(--color-fg);">Жесты навигации</strong>
          <span>• Свайп от левого/правого края — боковые панели</span>
          <span>• Удержание раздела внизу панели — перенос на другую сторону</span>
          <span>• Прокрутка заметки вверх или тап по заголовку — вернуть островок</span>
        </div>`;
    } else if (s.type === "slash") {
      title = "Вставить блок";
      body = `<div class="card">
        <button type="button" class="list-row" data-action="insert-block" data-text="## ">${icon("heading-2", "icon-sm")}<span class="row-title">Заголовок</span></button>
        <button type="button" class="list-row" data-action="insert-block" data-text="- [ ] ">${icon("list-todo", "icon-sm")}<span class="row-title">Список задач</span></button>
        <button type="button" class="list-row" data-action="insert-block" data-text="- ">${icon("list", "icon-sm")}<span class="row-title">Маркированный список</span></button>
      </div>`;
    } else if (s.type === "vault-switcher") {
      title = "Хранилища";
      body = `
        <div class="card">
          <button type="button" class="list-row" data-action="select-vault">
            ${icon("hard-drive", "icon-sm")}
            <span class="row-main"><span class="row-title">Amby</span><span class="row-meta">Локальное хранилище · ${esc(vaultCountsText())}</span></span>
            ${icon("check", "icon-sm")}
          </button>
        </div>
        <div class="notice-card level-info">
          <div class="notice-top">
            <span class="notice-icon level-info">${icon("info", "icon-sm")}</span>
            <p class="notice-desc" style="margin:0;">Другие хранилища — позже.</p>
          </div>
        </div>`;
    } else if (s.type === "tree-filter") {
      title = "Сортировка, фильтр и вид дерева";
      body = `
        <p class="sheet-section-title">Порядок сортировки</p>
        <div class="card">
          ${TREE_SORT_OPTIONS.map((opt) => {
            const active = state.filesSort === opt.id;
            return `<button type="button" class="list-row" data-action="set-tree-sort" data-sort="${opt.id}" aria-pressed="${active}">
              <span class="row-main"><span class="row-title">${esc(opt.label)}</span></span>
              ${active ? `<span style="color:var(--color-accent-fg);">${icon("check", "icon-sm")}</span>` : ""}
            </button>`;
          }).join("")}
        </div>
        <div class="sheet-section-head">
          <p class="sheet-section-title">Фильтр по типу файлов</p>
          <button type="button" class="sheet-link-btn" data-action="tree-type-show-all">Показать все</button>
        </div>
        <div class="card">
          ${FILE_TYPE_FILTERS.map((ft) => {
            const checked = Boolean(state.filesTypeFilter[ft.id]);
            return `<button type="button" class="check-row" role="checkbox" aria-checked="${checked}" data-action="toggle-tree-type" data-kind="${ft.id}">
              <span class="check-box" data-checked="${checked}">${checked ? icon("check", "icon-sm") : ""}</span>
              <span>${esc(ft.label)}</span>
            </button>`;
          }).join("")}
        </div>
        <div class="card">
          <button type="button" class="switch-row" role="switch" aria-checked="${state.autoRevealFile}" data-action="toggle-auto-reveal">
            <span>Автоматически показывать текущий файл</span>
            <span class="switch-track" data-checked="${state.autoRevealFile}"><span class="switch-thumb"></span></span>
          </button>
        </div>
        <div class="card">
          <button type="button" class="list-row" data-action="tree-collapse-all">
            ${icon("chevrons-down-up", "icon-sm")}
            <span class="row-main"><span class="row-title">Свернуть все папки</span></span>
          </button>
          <button type="button" class="list-row" data-action="tree-expand-all">
            ${icon("chevrons-up-down", "icon-sm")}
            <span class="row-main"><span class="row-title">Развернуть все папки</span></span>
          </button>
        </div>`;
    } else if (s.type === "tags-sort") {
      title = "Порядок тегов";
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
        </div>`;
    } else if (s.type === "wikilink") {
      title = "Ссылка на заметку";
      body = `<div class="card">
        ${Object.values(NOTES)
          .map(
            (n) => `<button type="button" class="list-row" data-action="insert-block" data-text="[[${esc(n.title)}]]">${icon("file-text", "icon-sm")}<span class="row-title">${esc(n.title)}</span></button>`,
          )
          .join("")}
      </div>`;
    }

    return `
      <div class="sheet-backdrop" data-action="backdrop-close" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="sheet-panel" data-stop="true">
          <div class="sheet-handle"></div>
          <div class="sheet-header">
            <h3 class="sheet-title">${esc(title)}</h3>
            <button type="button" class="touch-btn" data-action="close-sheet" aria-label="Закрыть">${icon("x", "icon-sm")}</button>
          </div>
          <div class="sheet-body">${body}</div>
          ${footer}
        </div>
      </div>`;
  }

  function renderDialog() {
    if (!state.dialog) return "";
    const d = state.dialog;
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
      </div>`;
  }

  function renderFloatingIsland(hideIsland) {
    if (hideIsland) return "";
    const isNote = state.screen === "note";
    const iconsOnly = isNote && state.width <= 360;
    const hiddenCls = state.islandHidden ? "island-hidden" : "";
    const islandCls = [
      "floating-island",
      isNote ? "island-note" : "",
      iconsOnly ? "island-icons-only" : "",
    ]
      .filter(Boolean)
      .join(" ");

    const undoRedoHtml = isNote
      ? `
          <button type="button" class="island-btn island-btn-icon" id="btn-island-undo" data-action="note-undo" aria-label="Отменить" title="Отменить">
            ${icon("undo-2", "icon-sm")}
          </button>
          <button type="button" class="island-btn island-btn-icon" id="btn-island-redo" data-action="note-redo" aria-label="Повторить" title="Повторить">
            ${icon("redo-2", "icon-sm")}
          </button>`
      : "";

    const conflictIslandHtml =
      state.conflicts.length > 0
        ? (() => {
            const label =
              state.conflicts.length === 1
                ? `Конфликт: «${esc(state.conflicts[0].title)}»`
                : pluralRu(state.conflicts.length, "конфликт", "конфликта", "конфликтов");
            return `
              <div class="conflict-island" id="conflict-island" role="status" aria-label="${label}">
                <div class="conflict-island-main">
                  <span class="conflict-island-icon">${icon("triangle-alert", "icon-sm")}</span>
                  <span class="conflict-island-text">${label}</span>
                </div>
                <button type="button" class="conflict-island-btn" id="btn-conflict-expand" data-action="open-conflicts-sheet">
                  Развернуть
                </button>
              </div>`;
          })()
        : "";

    return `
      <div class="island-wrap ${hiddenCls}" id="island-wrap">
        ${conflictIslandHtml}
        <nav class="${islandCls}" aria-label="Нижняя навигация">
          ${undoRedoHtml}
          <button type="button" class="island-btn" id="btn-island-search" data-action="go-search" aria-current="${state.screen === "search" ? "page" : "false"}" aria-label="Поиск" title="Поиск">
            ${icon("search", "icon-sm")}${iconsOnly ? "" : "<span>Поиск</span>"}
          </button>
          <button type="button" class="island-btn island-btn-create" id="btn-island-create" data-action="open-create-menu" aria-label="Создать" title="Создать">
            ${icon("plus")}
          </button>
          <button type="button" class="island-btn" id="btn-island-menu" data-action="open-app-menu" aria-current="${state.screen === "settings" || state.screen === "sync-settings" ? "page" : "false"}" aria-label="Меню" title="Меню">
            ${icon("settings-2", "icon-sm")}${iconsOnly ? "" : "<span>Меню</span>"}
          </button>
        </nav>
      </div>`;
  }

  // ── Screen Scroll Auto-Hide Binding (Top & Bottom Islands) ────────────────
  function bindScreenScroll() {
    const scroller = document.querySelector("#phone .screen-body");
    if (!scroller) return;
    let lastTop = scroller.scrollTop;
    scroller.addEventListener(
      "scroll",
      () => {
        if (state.editing || state.screen === "first-launch") return;
        const cur = scroller.scrollTop;
        const headerWrap = document.getElementById("header-island-wrap");
        const bottomWrap = document.getElementById("island-wrap");
        if (!headerWrap && !bottomWrap) return;
        if (cur > lastTop + 8 && cur > 24) {
          if (!state.islandHidden) {
            state.islandHidden = true;
            if (headerWrap) headerWrap.classList.add("island-hidden");
            if (bottomWrap) bottomWrap.classList.add("island-hidden");
          }
        } else if (cur < lastTop - 8 || cur <= 16) {
          if (state.islandHidden) {
            state.islandHidden = false;
            if (headerWrap) headerWrap.classList.remove("island-hidden");
            if (bottomWrap) bottomWrap.classList.remove("island-hidden");
          }
        }
        lastTop = cur;
      },
      { passive: true },
    );
  }

  // ── Main Render ───────────────────────────────────────────────────────────

  function render() {
    document.documentElement.classList.toggle("dark", state.theme === "dark");
    document.documentElement.dataset.textSize = state.textSize;
    document.documentElement.style.setProperty("--phone-width", `${state.width}px`);

    // Update rail controls
    document.getElementById("btn-theme-light").setAttribute("aria-pressed", String(state.theme === "light"));
    document.getElementById("btn-theme-dark").setAttribute("aria-pressed", String(state.theme === "dark"));
    document.getElementById("btn-w-390").setAttribute("aria-pressed", String(state.width === 390));
    document.getElementById("btn-w-360").setAttribute("aria-pressed", String(state.width === 360));
    document.querySelectorAll("#state-switcher button").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.mode === state.mode));
    });
    document.querySelectorAll("#conflict-switcher button").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(Number(btn.dataset.conflicts) === state.conflicts.length));
    });
    document.querySelectorAll("#sync-setup-switcher button").forEach((btn) => {
      btn.setAttribute("aria-pressed", String((btn.dataset.syncSetup === "on") === state.syncConfigured));
    });

    const leftToggle = document.getElementById("btn-toggle-left-panel");
    const rightToggle = document.getElementById("btn-toggle-right-panel");
    if (leftToggle) leftToggle.setAttribute("aria-pressed", String(state.openPanel === "left"));
    if (rightToggle) rightToggle.setAttribute("aria-pressed", String(state.openPanel === "right"));

    // Update frame index
    const nav = document.getElementById("frame-nav");
    const activeFrameId =
      state.sheet?.type === "sync-status"
        ? "sync-status"
        : state.openPanel === "left"
          ? "panel-left"
          : state.openPanel === "right"
            ? "panel-right"
            : state.screen;

    nav.innerHTML = FRAMES.map(
      (f) => `<button type="button" class="frame-nav-btn" data-jump="${f.id}" aria-current="${activeFrameId === f.id ? "page" : "false"}">
        <span class="frame-num">${f.num}</span><span>${f.label}</span>
      </button>`,
    ).join("");

    // Render active screen inside phone
    let screenParts;
    switch (state.screen) {
      case "first-launch": screenParts = renderFirstLaunch(); break;
      case "note": screenParts = renderNote(); break;
      case "search": screenParts = renderSearch(); break;
      case "conflict": screenParts = renderConflict(); break;
      case "settings": screenParts = renderSettings(); break;
      case "sync-settings": screenParts = renderSyncSettings(); break;
      case "database": screenParts = renderDatabase(); break;
      case "graph": screenParts = renderGraphScreen(); break;
      case "desktop-only": screenParts = renderDesktopOnly(); break;
      default: screenParts = renderFilesStart();
    }

    const offlineStrip =
      state.mode === "offline"
        ? `<div class="offline-strip" role="status">${icon("cloud-off", "icon-sm")}<span>Нет сети — правки сохраняются на телефоне</span></div>`
        : "";

    const toastHtml = state.toast
      ? `<div class="toast-inline" role="status">${icon("circle-check", "icon-sm")}<span>${esc(state.toast)}</span></div>`
      : "";

    const headerHiddenCls = !state.editing && state.islandHidden ? "island-hidden" : "";
    const phone = document.getElementById("phone");
    phone.innerHTML = `
      <div class="status-bar" aria-hidden="true">
        <span>23:25</span>
        <span>${state.mode === "offline" ? "Авиарежим" : "5G · 84%"}</span>
      </div>
      ${offlineStrip}
      <div class="screen-viewport">
        <div class="header-island-wrap ${headerHiddenCls}" id="header-island-wrap">
          ${screenParts.header}
        </div>
        ${screenParts.body}
      </div>
      ${renderFloatingIsland(screenParts.hideIsland)}
      <div class="android-nav-bar" aria-hidden="true"><div class="android-pill"></div></div>
      ${renderSidePanel()}
      ${renderSheet()}
      ${renderDialog()}
      ${toastHtml}
    `;

    if (state.conflicts.length > 0 && !screenParts.hideIsland) {
      const sb = phone.querySelector(".screen-body");
      if (sb) sb.classList.add("has-conflict-island");
    }

    bindScreenScroll();

    // Focus title or editor when editing
    if (state.editing && state.editingTitle) {
      const ti = document.getElementById("active-note-title");
      if (ti) ti.focus();
    } else if (state.editing) {
      const ed = document.getElementById("active-note-editor");
      if (ed) {
        ed.focus();
        ed.scrollIntoView({ block: "nearest" });
      }
    }
  }

  // ── Edge Swipe & Long-Press Gestures ──────────────────────────────────────
  let swipeTrack = null;
  let longPressTimer = null;
  let longPressFiredAt = 0;

  document.addEventListener("pointerdown", (e) => {
    // Long-press (~500 ms) on a side-panel section list item
    const listItem = e.target.closest(".section-list-item");
    if (listItem) {
      clearTimeout(longPressTimer);
      const sectionId = listItem.dataset.section;
      const side = listItem.dataset.side;
      longPressTimer = setTimeout(() => {
        longPressFiredAt = Date.now();
        state.sectionMenu = { sectionId, side };
        render();
      }, 500);
      return;
    }

    // Edge swipe inside phone frame
    const phone = document.getElementById("phone");
    if (!phone || !phone.contains(e.target)) return;
    if (state.sheet || state.dialog || state.editing || state.screen === "first-launch") return;

    const rect = phone.getBoundingClientRect();
    const relX = e.clientX - rect.left;
    const edgeThreshold = 36;

    if (!state.openPanel) {
      if (relX <= edgeThreshold) {
        swipeTrack = { kind: "open-left", x0: e.clientX, y0: e.clientY };
      } else if (relX >= rect.width - edgeThreshold) {
        swipeTrack = { kind: "open-right", x0: e.clientX, y0: e.clientY };
      }
    } else {
      swipeTrack = { kind: `close-${state.openPanel}`, x0: e.clientX, y0: e.clientY };
    }
  });

  document.addEventListener("pointermove", (e) => {
    if (longPressTimer) {
      // Cancel long-press if user starts scrolling horizontally
      if (Math.abs(e.movementX) > 6 || Math.abs(e.movementY) > 6) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    }
    if (!swipeTrack) return;
    const dx = e.clientX - swipeTrack.x0;
    const dy = e.clientY - swipeTrack.y0;
    if (Math.abs(dy) > 48 && Math.abs(dy) > Math.abs(dx)) {
      swipeTrack = null;
      return;
    }
    if (swipeTrack.kind === "open-left" && dx > 42) {
      swipeTrack = null;
      openPanel("left");
    } else if (swipeTrack.kind === "open-right" && dx < -42) {
      swipeTrack = null;
      openPanel("right");
    } else if (swipeTrack.kind === "close-left" && dx < -48) {
      swipeTrack = null;
      closePanel();
    } else if (swipeTrack.kind === "close-right" && dx > 48) {
      swipeTrack = null;
      closePanel();
    }
  });

  function clearPointerState() {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
    swipeTrack = null;
  }

  document.addEventListener("pointerup", clearPointerState);
  document.addEventListener("pointercancel", clearPointerState);

  // Desktop convenience: right-click on a section list item also opens the move menu
  document.addEventListener("contextmenu", (e) => {
    const listItem = e.target.closest(".section-list-item");
    if (!listItem) return;
    e.preventDefault();
    state.sectionMenu = { sectionId: listItem.dataset.section, side: listItem.dataset.side };
    render();
  });

  // ── Event Delegation ──────────────────────────────────────────────────────
  document.addEventListener("click", (e) => {
    if (e.target.closest(".section-list-item") && Date.now() - longPressFiredAt < 350) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    // Dismiss floating section list or move menu when clicking elsewhere inside the side panel
    if ((state.sectionListOpen || state.sectionMenu) && e.target.closest(".side-panel") && !e.target.closest(".panel-switcher-wrap")) {
      state.sectionListOpen = false;
      state.sectionMenu = null;
      render();
      if (!e.target.closest("[data-action]")) return;
    }

    const jump = e.target.closest("[data-jump]");
    if (jump) {
      const id = jump.dataset.jump;
      if (id === "sync-status") {
        if (state.screen === "first-launch") state.screen = state.startScreen === "last-note" ? "note" : "files";
        openSheet({ type: "sync-status" }, "#btn-header-sync");
        return;
      }
      if (id === "sync-settings") {
        openSyncSettings();
        return;
      }
      if (id === "panel-left") {
        if (state.screen === "first-launch") state.screen = "files";
        state.sheet = null;
        openPanel("left");
        return;
      }
      if (id === "panel-right") {
        if (state.screen === "first-launch") state.screen = "note";
        state.sheet = null;
        openPanel("right");
        return;
      }
      if (id === "first-launch") {
        state.firstLaunchStep = "choose";
        navigate("first-launch", { resetStack: true });
        return;
      }
      if (id === "conflict") {
        if (state.conflicts.length === 0) setConflictCount(1);
        state.activeConflictId = state.conflicts[0].id;
        state.conflictReview = false;
        navigate("conflict");
        return;
      }
      navigate(id);
      return;
    }

    const modeBtn = e.target.closest("#state-switcher [data-mode]");
    if (modeBtn) {
      const nextMode = modeBtn.dataset.mode;
      const prevMode = state.mode;
      state.mode = nextMode;
      if (nextMode === "conflict" && state.conflicts.length === 0) {
        setConflictCount(1);
      } else if (prevMode === "conflict" && nextMode !== "conflict") {
        setConflictCount(0);
      }
      render();
      return;
    }

    const conflictBtn = e.target.closest("#conflict-switcher [data-conflicts]");
    if (conflictBtn) {
      setConflictCount(Number(conflictBtn.dataset.conflicts));
      render();
      return;
    }

    const syncSetupBtn = e.target.closest("#sync-setup-switcher [data-sync-setup]");
    if (syncSetupBtn) {
      state.syncConfigured = syncSetupBtn.dataset.syncSetup === "on";
      render();
      return;
    }

    if (e.target.closest("#btn-theme-light")) { state.theme = "light"; render(); return; }
    if (e.target.closest("#btn-theme-dark")) { state.theme = "dark"; render(); return; }
    if (e.target.closest("#btn-w-390")) { state.width = 390; render(); return; }
    if (e.target.closest("#btn-w-360")) { state.width = 360; render(); return; }
    if (e.target.closest("#btn-restart-app")) {
      const target = state.startScreen === "last-note" ? "note" : "files";
      navigate(target, { resetStack: true });
      showToast(target === "note" ? "Запуск: последняя заметка" : "Запуск: список файлов");
      return;
    }
    if (e.target.closest("#btn-android-back")) { handleBack(); return; }
    if (e.target.closest("#btn-toggle-left-panel")) {
      if (state.openPanel === "left") closePanel();
      else openPanel("left");
      return;
    }
    if (e.target.closest("#btn-toggle-right-panel")) {
      if (state.openPanel === "right") closePanel();
      else openPanel("right");
      return;
    }

    // Inside phone actions
    const actEl = e.target.closest("[data-action]");
    if (!actEl) return;
    const action = actEl.dataset.action;

    if ((action === "backdrop-close" || action === "panel-backdrop-close") && e.target.closest("[data-stop]")) {
      return;
    }

    switch (action) {
      case "back": handleBack(); break;
      case "forward": handleForward(); break;
      case "close-sheet":
      case "backdrop-close": handleBack(); break;
      case "close-panel":
      case "panel-backdrop-close": closePanel(); break;
      case "go-search": navigate("search"); break;
      case "go-settings": state.sheet = null; navigate("settings"); break;
      case "go-sync-settings": openSyncSettings(); break;
      case "open-create-menu": openSheet({ type: "create-menu" }, "#btn-island-create"); break;
      case "open-app-menu": openSheet({ type: "app-menu" }, "#btn-island-menu"); break;
      case "open-sync-status": openSheet({ type: "sync-status" }, "#btn-header-sync"); break;
      case "open-conflicts-sheet": openSheet({ type: "conflicts-list" }, "#btn-conflict-expand"); break;
      case "create-new-note": {
        state.newNoteCounter += 1;
        const noteId = `new-note-${state.newNoteCounter}`;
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
        };
        state.activeParaIndex = 0;
        state.readingMode = false;
        state.sourceMode = false;
        navigate("note", { noteId, editing: true, editingTitle: true });
        break;
      }
      case "open-template-sheet":
        openSheet({ type: "template-picker" }, "#btn-island-create");
        break;
      case "create-from-template": {
        const templates = {
          meeting: { title: "Встреча · 17 декабря", paragraphs: ["Участники: ", "Повестка: ", "Итоги и задачи: "] },
          project: { title: "Новый проект", paragraphs: ["Цель: ", "Этапы: ", "Открытые вопросы: "] },
          weekly: { title: "Обзор недели", paragraphs: ["Сделано: ", "Фокус следующей недели: ", "Заметки: "] },
        };
        const tpl = templates[actEl.dataset.tpl] || templates.meeting;
        state.newNoteCounter += 1;
        const noteId = `tpl-note-${state.newNoteCounter}`;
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
        };
        state.activeParaIndex = 0;
        state.readingMode = false;
        state.sourceMode = false;
        navigate("note", { noteId, editing: true, editingTitle: false });
        break;
      }
      case "create-new-folder":
        closeSheet();
        showToast("Папка «Новая папка» создана");
        break;
      case "create-daily-note":
        state.sheet = null;
        navigate("note", { noteId: "daily-16" });
        break;
      case "open-note": navigate("note", { noteId: actEl.dataset.note }); break;
      case "open-database": navigate("database"); break;
      case "open-graph": navigate("graph"); break;
      case "open-desktop-only": state.copiedLink = false; navigate("desktop-only"); break;
      case "go-conflict": {
        const cid = actEl.dataset.conflictId;
        if (cid) {
          state.activeConflictId = cid;
        } else {
          if (state.conflicts.length === 0) setConflictCount(1);
          state.activeConflictId = state.conflicts[0].id;
        }
        state.conflictReview = false;
        navigate("conflict");
        break;
      }
      case "toggle-full-path": state.showFullPath = !state.showFullPath; render(); break;
      case "toggle-island": state.islandHidden = !state.islandHidden; render(); break;
      case "note-undo": showToast("Изменение отменено"); break;
      case "note-redo": showToast("Изменение возвращено"); break;
      case "toggle-note-favorite": {
        const note = NOTES[state.currentNoteId];
        if (note) {
          note.favorite = !note.favorite;
          closeSheet();
          showToast(note.favorite ? "Добавлено в избранное" : "Убрано из избранного");
        }
        break;
      }
      case "rename-note":
        state.sheet = null;
        state.readingMode = false;
        state.editing = true;
        state.editingTitle = true;
        render();
        break;
      case "edit-note-title":
        if (state.readingMode) return;
        state.editing = true;
        state.editingTitle = true;
        render();
        break;
      case "archive-note":
        closeSheet();
        showToast("Заметка перемещена в архив");
        break;
      case "open-left-files":
        state.sheet = null;
        state.activeLeftSection = "files";
        openPanel("left");
        break;
      case "clear-search":
        state.searchQuery = "";
        state.searchFilter = "all";
        closeSheet();
        break;
      case "toggle-db-view":
        state.dbView = state.dbView === "list" ? "cards" : "list";
        closeSheet();
        break;
      case "open-right-section": {
        const sec = actEl.dataset.section;
        state.sheet = null;
        if (state.leftSections.includes(sec)) {
          state.activeLeftSection = sec;
          openPanel("left");
        } else {
          state.activeRightSection = sec;
          openPanel("right");
        }
        break;
      }
      case "toggle-section-list":
        state.sectionListOpen = !state.sectionListOpen;
        state.sectionMenu = null;
        render();
        break;
      case "panel-section": {
        const side = actEl.dataset.side;
        const sec = actEl.dataset.section;
        if (side === "left") state.activeLeftSection = sec;
        else state.activeRightSection = sec;
        state.sectionListOpen = false;
        state.sectionMenu = null;
        render();
        break;
      }
      case "move-section":
        moveSection(actEl.dataset.section, actEl.dataset.target);
        break;
      case "close-section-menu":
        state.sectionMenu = null;
        render();
        break;
      case "tree-toggle-folder": {
        const fid = actEl.dataset.folderId;
        state.expandedFolders[fid] = !state.expandedFolders[fid];
        render();
        break;
      }
      case "open-tree-filter-sheet":
        openSheet({ type: "tree-filter" });
        break;
      case "set-tree-sort":
        state.filesSort = actEl.dataset.sort;
        render();
        break;
      case "toggle-tree-type": {
        const k = actEl.dataset.kind;
        state.filesTypeFilter[k] = !state.filesTypeFilter[k];
        render();
        break;
      }
      case "tree-type-show-all":
        state.filesTypeFilter = { note: true, database: true, canvas: true, sketch: true };
        render();
        break;
      case "toggle-auto-reveal":
        state.autoRevealFile = !state.autoRevealFile;
        render();
        break;
      case "tree-collapse-all": {
        for (const id of collectFolderIds(FILE_TREE)) {
          state.expandedFolders[id] = false;
        }
        closeSheet();
        showToast("Все папки свёрнуты");
        break;
      }
      case "tree-expand-all": {
        for (const id of collectFolderIds(FILE_TREE)) {
          state.expandedFolders[id] = true;
        }
        closeSheet();
        showToast("Все папки развёрнуты");
        break;
      }
      case "open-tags-sort-sheet":
        openSheet({ type: "tags-sort" });
        break;
      case "set-tags-sort":
        state.tagsSort = actEl.dataset.sort;
        closeSheet();
        break;
      case "set-links-tab":
        state.linksTab = actEl.dataset.tab;
        render();
        break;
      case "open-vault-sheet":
        openSheet({ type: "vault-switcher" });
        break;
      case "select-vault":
        closeSheet();
        showToast("Хранилище «Amby» активно");
        break;
      case "search-by-tag":
        state.searchQuery = "";
        state.searchFilter = actEl.dataset.tag === "android" ? "tag" : "all";
        navigate("search");
        showToast(`Фильтр по тегу #${actEl.dataset.tag}`);
        break;
      case "open-item-actions": openSheet({ type: "item-actions", title: actEl.dataset.title }, `#${actEl.id}`); break;
      case "open-help-sheet": openSheet({ type: "help-about" }, "#btn-island-menu"); break;
      case "open-slash-sheet": openSheet({ type: "slash" }); break;
      case "open-wikilink-sheet": openSheet({ type: "wikilink" }); break;
      case "toggle-reading-mode": state.readingMode = !state.readingMode; state.editing = false; state.editingTitle = false; closeSheet(); break;
      case "toggle-source-mode": state.sourceMode = !state.sourceMode; state.editing = false; state.editingTitle = false; closeSheet(); break;
      case "follow-wikilink":
        e.stopPropagation();
        navigate("note", { noteId: "offline-checklist" });
        break;
      case "tap-paragraph":
        if (state.readingMode) return;
        state.activeParaIndex = Number(actEl.dataset.index);
        state.editing = true;
        state.editingTitle = false;
        render();
        break;
      case "hide-keyboard": state.editing = false; state.editingTitle = false; render(); break;
      case "kb-key": {
        const note = NOTES[state.currentNoteId];
        if (note) {
          if (state.editingTitle) note.title += actEl.dataset.key;
          else note.paragraphs[state.activeParaIndex] += actEl.dataset.key;
        }
        render();
        break;
      }
      case "insert-block": {
        const note = NOTES[state.currentNoteId];
        if (note) note.paragraphs[state.activeParaIndex] += ` ${actEl.dataset.text}`;
        state.sheet = null;
        render();
        break;
      }
      case "fmt": showToast("Форматирование применено"); break;
      case "download-attachment": {
        const note = NOTES[state.currentNoteId];
        const list = note?.attachments?.length ? note.attachments : NOTES["plan-0111"].attachments;
        const att = list.find((a) => a.id === actEl.dataset.id);
        if (att) att.state = "ready";
        showToast("Файл загружен на телефон");
        break;
      }
      case "retry-save": state.mode = "normal"; showToast("Заметка сохранена"); break;
      case "set-search": state.searchQuery = actEl.dataset.q; render(); break;
      case "search-filter": state.searchFilter = actEl.dataset.filter; render(); break;
      case "db-view": state.dbView = actEl.dataset.view; render(); break;
      case "copy-desktop-link": state.copiedLink = true; render(); break;
      case "pick-conflict": {
        const active = getActiveConflict();
        const blk = active.blocks.find((b) => b.id === actEl.dataset.block);
        if (blk) blk.choice = actEl.dataset.choice;
        render();
        break;
      }
      case "review-conflict": state.conflictReview = true; render(); break;
      case "finish-conflict": {
        const active = getActiveConflict();
        state.conflicts = state.conflicts.filter((c) => c.id !== active.id);
        state.activeConflictId = null;
        state.conflictReview = false;
        if (state.conflicts.length === 0 && state.mode === "conflict") {
          state.mode = "normal";
        }
        navigate("note", { noteId: active.noteId || "plan-0111", resetStack: true });
        showToast("Конфликт решён · предыдущая версия в истории");
        break;
      }
      case "sync-refresh": showToast(state.mode === "offline" ? "Нет сети — отправка отложена" : "Синхронизация выполнена"); break;
      case "toggle-sync-pause": state.syncPaused = !state.syncPaused; render(); break;
      case "toggle-quota-warn": state.syncQuotaWarn = !state.syncQuotaWarn; render(); break;
      case "ask-disconnect":
        state.dialog = {
          title: "Отключить этот телефон?",
          desc: "Синхронизация остановится. Все заметки и файлы останутся на телефоне.",
          confirmLabel: "Отключить",
          destructive: true,
          onConfirm: () => {
            state.dialog = null;
            state.syncPaused = true;
            showToast("Телефон отключён · файлы сохранены");
          },
        };
        render();
        break;
      case "dialog-cancel": state.dialog = null; render(); break;
      case "dialog-confirm": if (state.dialog?.onConfirm) state.dialog.onConfirm(); break;
      case "set-theme": state.theme = actEl.dataset.theme; render(); break;
      case "set-text-size": state.textSize = actEl.dataset.size; render(); break;
      case "set-start-screen": state.startScreen = actEl.dataset.start; render(); break;
      case "restore-version": closeSheet(); showToast("Версия восстановлена · предыдущая в истории"); break;
      case "item-act": closeSheet(); showToast(actEl.dataset.msg); break;
      case "fl-create-local": navigate("files", { resetStack: true }); showToast("Локальное хранилище создано"); break;
      case "fl-connect": state.firstLaunchStep = "server"; render(); break;
      case "fl-pick-server": state.serverChoice = actEl.dataset.server; render(); break;
      case "fl-to-signin": state.firstLaunchStep = "signin"; render(); break;
      case "fl-finish-signin": navigate("files", { resetStack: true }); showToast("Хранилище подключено"); break;
    }
  });

  document.addEventListener("input", (e) => {
    if (e.target.id === "search-input") {
      state.searchQuery = e.target.value;
      render();
      const inp = document.getElementById("search-input");
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    } else if (e.target.id === "panel-section-search") {
      const sec = e.target.dataset.sectionSearch;
      if (sec) state.sectionSearch[sec] = e.target.value;
      render();
      const inp = document.getElementById("panel-section-search");
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    } else if (e.target.id === "active-note-title") {
      const note = NOTES[state.currentNoteId];
      if (note) {
        note.title = e.target.value;
        const hdr = document.querySelector(".app-header .header-title");
        if (hdr) hdr.textContent = note.title || "Без названия";
      }
    } else if (e.target.id === "active-note-editor") {
      const note = NOTES[state.currentNoteId];
      if (note) note.paragraphs[state.activeParaIndex] = e.target.value;
    }
  });

  document.addEventListener("keydown", (e) => {
    const tag = e.target?.tagName;
    const isTyping = tag === "INPUT" || tag === "TEXTAREA";

    if (e.key === "Enter" && e.target?.id === "active-note-title") {
      e.preventDefault();
      state.editingTitle = false;
      render();
      return;
    }

    if (e.key === "Escape" || (e.altKey && e.key === "ArrowLeft")) {
      e.preventDefault();
      handleBack();
      return;
    }
    if (e.altKey && e.key === "ArrowRight") {
      e.preventDefault();
      handleForward();
      return;
    }
    if (!isTyping && e.key === "[") {
      e.preventDefault();
      if (state.openPanel === "left") closePanel();
      else openPanel("left");
      return;
    }
    if (!isTyping && e.key === "]") {
      e.preventDefault();
      if (state.openPanel === "right") closePanel();
      else openPanel("right");
    }
  });

  render();
})();
