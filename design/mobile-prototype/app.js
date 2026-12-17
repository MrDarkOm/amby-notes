/* Amby Notes Mobile Prototype — clickable 10-screen Android phone prototype.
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
    { id: "home", num: "02", label: "Главная" },
    { id: "notes", num: "03", label: "Заметки и папка" },
    { id: "note", num: "04", label: "Заметка: чтение и правка" },
    { id: "capture", num: "05", label: "Быстрая запись (+)" },
    { id: "search", num: "06", label: "Поиск" },
    { id: "details", num: "07", label: "Детали заметки" },
    { id: "conflict", num: "08", label: "Конфликт версий" },
    { id: "sync", num: "09", label: "Синхронизация" },
    { id: "more", num: "10", label: "Ещё и настройки" },
    { id: "database", num: "А", label: "База данных (просмотр)" },
    { id: "desktop-only", num: "Б", label: "Только на компьютере" },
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
      paragraphs: [
        "Мобильная версия работает как полноценное устройство: заметки хранятся локально в хранилище приложения и открываются без сети.",
        "Связанная заметка: [[Чек-лист офлайн-режима]] — проверьте перед сборкой APK.",
        "При прокрутке курсор не ставится. Нажмите на абзац, чтобы начать правку — активная строка останется над клавиатурой.",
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
      paragraphs: [
        "1. Создание нового хранилища работает без подключения к интернету.",
        "2. Изображения загружаются автоматически, остальные вложения — по нажатию.",
        "3. Незагруженный файл визуально отличается от отсутствующего.",
      ],
      attachments: [],
    },
    "daily-16": {
      id: "daily-16",
      title: "16 декабря 2026",
      folder: "Дневник",
      updated: "Сегодня, 09:15",
      favorite: false,
      pinned: true,
      tags: ["#день"],
      paragraphs: [
        "Утвердить 10 мобильных экранов до начала кода мобильной оболочки.",
        "Проверить «Назад»: клавиатура → лист/меню → экран.",
      ],
      attachments: [],
    },
  };

  const DATABASE_RECORDS = [
    { id: "plan-0111", title: "План релиза 0.1.11", status: "В работе", priority: "Высокий", date: "16 дек" },
    { id: "offline-checklist", title: "Чек-лист офлайн-режима", status: "Готово", priority: "Высокий", date: "15 дек" },
    { id: "daily-16", title: "Прототип Android A1", status: "На проверке", priority: "Средний", date: "16 дек" },
  ];

  // ── Application State ─────────────────────────────────────────────────────
  const state = {
    theme: "light",
    width: 390,
    textSize: "normal", // normal | large | xlarge
    mode: "normal", // normal | empty | offline | pending | save-failed | conflict
    screen: "home",
    stack: [], // previous screen snapshots for Back
    activeTab: "home",
    firstLaunchStep: "choose", // choose | server | signin
    serverChoice: "amby",
    folderPath: ["Хранилище", "Проекты", "Android"],
    showFullPath: false,
    currentNoteId: "plan-0111",
    editing: false,
    readingMode: false,
    sourceMode: false,
    activeParaIndex: 2,
    bottomBarHidden: false,
    searchQuery: "офлайн",
    searchFilter: "all", // all | folder | tag
    dbView: "list", // list | cards
    desktopOnlyItem: { kind: "Холст", title: "Карта архитектуры", link: "amby://vault/Проекты/Карта-архитектуры.canvas" },
    copiedLink: false,
    // Active overlays (Back dismisses keyboard -> dialog -> sheet -> screen)
    sheet: null, // null | { type, tab?, payload? }
    dialog: null, // null | { title, desc, confirmLabel, destructive, onConfirm }
    captureDraft: { text: "", folder: "Входящие", photoAttached: false },
    inboxCount: 3,
    trashItems: [{ id: "old-draft", title: "Черновик встречи", origin: "Проекты / Android", deleted: "Вчера" }],
    conflictBlocks: [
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
    conflictReview: false,
    syncPaused: false,
    syncQuotaWarn: false,
    toast: null,
    lastFocusSelector: null,
  };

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

  // ── Navigation & Back Priority (keyboard -> dialog -> sheet -> screen) ───
  function navigate(nextScreen, opts = {}) {
    if (opts.resetStack) {
      state.stack = [];
    } else if (state.screen !== nextScreen) {
      state.stack.push({
        screen: state.screen,
        activeTab: state.activeTab,
        searchQuery: state.searchQuery,
        searchFilter: state.searchFilter,
        currentNoteId: state.currentNoteId,
      });
    }
    state.screen = nextScreen;
    if (opts.tab) state.activeTab = opts.tab;
    if (opts.noteId) state.currentNoteId = opts.noteId;
    state.editing = Boolean(opts.editing);
    state.bottomBarHidden = nextScreen === "note";
    state.sheet = opts.sheet || null;
    state.dialog = null;
    render();
  }

  function openSheet(sheet, triggerSelector = null) {
    state.lastFocusSelector = triggerSelector;
    state.sheet = sheet;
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

  function handleBack() {
    // 1. Dismiss keyboard first
    if (state.editing) {
      state.editing = false;
      render();
      return;
    }
    // 2. Dismiss dialog
    if (state.dialog) {
      state.dialog = null;
      render();
      return;
    }
    // 3. Dismiss sheet / menu (with unsaved capture check)
    if (state.sheet) {
      if (state.sheet.type === "capture" && state.captureDraft.text.trim()) {
        state.dialog = {
          title: "Закрыть без сохранения?",
          desc: "Текст в быстрой записи не сохранён и будет потерян.",
          confirmLabel: "Закрыть",
          destructive: true,
          onConfirm: () => {
            state.captureDraft = { text: "", folder: "Входящие", photoAttached: false };
            state.dialog = null;
            closeSheet();
          },
        };
        render();
        return;
      }
      closeSheet();
      return;
    }
    // 4. First-launch sub-steps
    if (state.screen === "first-launch" && state.firstLaunchStep !== "choose") {
      state.firstLaunchStep = state.firstLaunchStep === "signin" ? "server" : "choose";
      render();
      return;
    }
    // 5. Conflict review returns to block choices; leaving conflict keeps it unresolved
    if (state.screen === "conflict" && state.conflictReview) {
      state.conflictReview = false;
      render();
      return;
    }
    if (state.screen === "conflict") {
      showToast("Конфликт остался нерешённым — обе версии сохранены");
    }
    // 6. Pop screen stack
    if (state.stack.length > 0) {
      const prev = state.stack.pop();
      state.screen = prev.screen;
      state.activeTab = prev.activeTab;
      state.searchQuery = prev.searchQuery;
      state.searchFilter = prev.searchFilter;
      state.currentNoteId = prev.currentNoteId;
      state.bottomBarHidden = state.screen === "note";
      render();
      return;
    }
    // Default fallback to Home
    if (state.screen !== "home") {
      state.screen = "home";
      state.activeTab = "home";
      state.bottomBarHidden = false;
      render();
    }
  }

  // ── Sync Status Badge (always icon + text, distinguishable without color) ─
  function syncStatusInfo() {
    if (state.mode === "conflict") {
      return { cls: "state-conflict", icon: "triangle-alert", text: "Конфликт · 1" };
    }
    if (state.mode === "save-failed") {
      return { cls: "state-danger", icon: "octagon-alert", text: "Ошибка записи" };
    }
    if (state.mode === "offline") {
      return { cls: "state-offline", icon: "cloud-off", text: "Нет сети" };
    }
    if (state.mode === "pending") {
      return { cls: "state-pending", icon: "cloud-upload", text: "Ждут · 2" };
    }
    if (state.syncPaused) {
      return { cls: "state-offline", icon: "pause", text: "На паузе" };
    }
    return { cls: "", icon: "cloud-check", text: "Синхр." };
  }

  function renderSyncPill(id = "btn-sync-pill") {
    const info = syncStatusInfo();
    return `<button type="button" class="sync-pill ${info.cls}" id="${id}" data-action="open-sync-sheet" aria-label="Состояние синхронизации: ${info.text}">
      ${icon(info.icon, "icon-sm")}<span>${info.text}</span>
    </button>`;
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
          Создание локального хранилища работает полностью офлайн. Синхронизацию можно подключить позже в «Ещё».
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
              ? `<button type="button" class="touch-btn" data-action="back" aria-label="Назад">${icon("chevron-left")}</button>`
              : ""
          }
          <div class="header-title-wrap"><h2 class="header-title">Начало работы</h2></div>
        </header>`,
      body: `<div class="screen-body">${body}</div>`,
      hideBar: true,
    };
  }

  function renderHome() {
    if (state.mode === "empty") {
      return {
        header: `
          <header class="app-header">
            <div class="header-title-wrap"><h2 class="header-title">Главная</h2></div>
            ${renderSyncPill()}
          </header>`,
        body: `
          <div class="screen-body">
            <div class="card empty-box">
              ${icon("file-text", "icon-lg")}
              <strong style="color:var(--color-fg);font-size:16px;">Хранилище пока пусто</strong>
              <p style="margin:0;font-size:14px;line-height:1.45;">
                Создайте первую заметку — она сохранится локально в папке «Входящие».
              </p>
              <button type="button" class="touch-btn touch-btn-primary" data-action="open-capture">
                ${icon("plus", "icon-sm")} Создать первую заметку
              </button>
            </div>
          </div>`,
      };
    }

    const noticeHtml =
      state.mode === "conflict"
        ? `<div class="notice-card level-decision" role="status">
            <div class="notice-top">
              <span class="notice-icon level-decision">${icon("triangle-alert", "icon-sm")}</span>
              <div>
                <p class="notice-title">Заметка «План релиза 0.1.11» изменена на двух устройствах</p>
                <p class="notice-desc">Обе версии сохранены. Выберите нужные блоки.</p>
              </div>
            </div>
            <div class="notice-actions">
              <button type="button" class="touch-btn touch-btn-primary" data-action="go-conflict">Сравнить</button>
            </div>
          </div>`
        : state.mode === "pending"
          ? `<div class="notice-card level-info" role="status">
              <div class="notice-top">
                <span class="notice-icon level-info">${icon("cloud-upload", "icon-sm")}</span>
                <div>
                  <p class="notice-title">Ожидают отправки: 2 заметки</p>
                  <p class="notice-desc">Все изменения сохранены на телефоне.</p>
                </div>
              </div>
              <div class="notice-actions">
                <button type="button" class="touch-btn touch-btn-secondary" data-action="go-sync">Открыть синхронизацию</button>
              </div>
            </div>`
          : "";

    return {
      header: `
        <header class="app-header">
          <div class="header-title-wrap"><h2 class="header-title">Главная</h2></div>
          ${renderSyncPill()}
        </header>`,
      body: `
        <div class="screen-body">
          ${noticeHtml}
          <section>
            <div class="section-head"><p class="section-label">Сегодня</p></div>
            <div class="card">
              <button type="button" class="list-row" data-action="open-note" data-note="daily-16">
                ${icon("calendar-days")}
                <span class="row-main">
                  <span class="row-title">Дневная заметка · 16 дек</span>
                  <span class="row-meta">Дневник · Сегодня, 09:15</span>
                </span>
                ${icon("chevron-right", "icon-sm")}
              </button>
              <button type="button" class="list-row" data-action="go-notes-inbox">
                ${icon("inbox")}
                <span class="row-main">
                  <span class="row-title">Входящие</span>
                  <span class="row-meta">Сюда попадают новые быстрые записи</span>
                </span>
                <span class="badge">${state.inboxCount}</span>
              </button>
            </div>
          </section>

          <section>
            <div class="section-head"><p class="section-label">Продолжить</p></div>
            <div class="card">
              <button type="button" class="list-row" data-action="open-note" data-note="plan-0111">
                ${icon("file-text")}
                <span class="row-main">
                  <span class="row-title">План релиза 0.1.11</span>
                  <span class="row-meta">Проекты / Android · Сегодня, 14:20</span>
                </span>
                ${icon("chevron-right", "icon-sm")}
              </button>
              <button type="button" class="list-row" data-action="open-note" data-note="offline-checklist">
                ${icon("file-text")}
                <span class="row-main">
                  <span class="row-title">Чек-лист офлайн-режима</span>
                  <span class="row-meta">Проекты / Android · Вчера, 19:05</span>
                </span>
                ${icon("chevron-right", "icon-sm")}
              </button>
            </div>
          </section>

          <section>
            <div class="section-head"><p class="section-label">Избранное и базы</p></div>
            <div class="card">
              <button type="button" class="list-row" data-action="open-database">
                ${icon("table-2")}
                <span class="row-main">
                  <span class="row-title">Задачи спринта</span>
                  <span class="row-meta">База данных · только просмотр</span>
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
            </div>
          </section>
        </div>`,
    };
  }

  function renderNotes() {
    const shortPath =
      state.folderPath.length > 2
        ? `… / ${state.folderPath[state.folderPath.length - 2]} / ${state.folderPath[state.folderPath.length - 1]}`
        : state.folderPath.join(" / ");
    const fullPath = state.folderPath.join(" / ");

    const emptyHtml = `
      <div class="card empty-box">
        ${icon("folder", "icon-lg")}
        <strong style="color:var(--color-fg);">Папка пуста</strong>
        <p style="margin:0;font-size:14px;">Нажмите «+» внизу, чтобы создать заметку.</p>
      </div>`;

    const listHtml = `
      <div class="card">
        <div class="list-row" style="padding-right:4px;">
          <button type="button" style="flex:1;min-width:0;display:flex;align-items:center;gap:12px;background:none;border:none;text-align:left;cursor:pointer;min-height:44px;padding:0;" data-action="open-note" data-note="plan-0111">
            ${icon("file-text")}
            <span class="row-main">
              <span class="row-title">План релиза 0.1.11</span>
              <span class="row-meta">Сегодня, 14:20 · 3 вложения</span>
            </span>
          </button>
          <button type="button" class="touch-btn" id="btn-row-menu-1" data-action="open-item-actions" data-title="План релиза 0.1.11" aria-label="Действия с заметкой План релиза 0.1.11">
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
          <button type="button" class="touch-btn" id="btn-row-menu-2" data-action="open-item-actions" data-title="Чек-лист офлайн-режима" aria-label="Действия с заметкой Чек-лист офлайн-режима">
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
      </div>
      <p class="row-meta" style="white-space:normal;">
        Нажмите «⋮» (или долгое нажатие на телефоне), чтобы переименовать, переместить, добавить в избранное или убрать в корзину.
      </p>`;

    return {
      header: `
        <header class="app-header">
          <div class="header-title-wrap">
            <h2 class="header-title">${esc(state.folderPath[state.folderPath.length - 1])}</h2>
            <button type="button" class="header-path-btn" data-action="toggle-full-path" aria-expanded="${state.showFullPath}">
              ${esc(state.showFullPath ? fullPath : shortPath)}
            </button>
          </div>
          ${renderSyncPill()}
        </header>`,
      body: `<div class="screen-body">${state.mode === "empty" ? emptyHtml : listHtml}</div>`,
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

    const conflictCard =
      state.mode === "conflict"
        ? `<div class="notice-card level-decision" role="status">
            <div class="notice-top">
              <span class="notice-icon level-decision">${icon("triangle-alert", "icon-sm")}</span>
              <div>
                <p class="notice-title">Заметка «${esc(note.title)}» изменена на двух устройствах</p>
                <p class="notice-desc">Обе версии сохранены. Выберите нужные блоки.</p>
              </div>
            </div>
            <div class="notice-actions">
              <button type="button" class="touch-btn touch-btn-primary" data-action="go-conflict">Сравнить</button>
            </div>
          </div>`
        : "";

    const readingBanner = state.readingMode
      ? `<div class="badge" style="align-self:flex-start;">${icon("book-open", "icon-sm")} Режим чтения (переключается в «⋮»)</div>`
      : "";

    const paragraphsHtml = state.sourceMode
      ? `<div class="note-code-block"># ${esc(note.title)}\n\n${note.paragraphs.map((p) => esc(p)).join("\n\n")}</div>`
      : note.paragraphs
          .map((p, idx) => {
            if (state.editing && idx === state.activeParaIndex) {
              return `<textarea class="note-editor-input" id="active-note-editor" aria-label="Редактируемый абзац">${esc(p)}</textarea>`;
            }
            // Render [[link]] as tappable button that follows link without opening keyboard!
            const html = esc(p).replace(
              /\[\[([^\]]+)\]\]/g,
              `<button type="button" class="note-link" data-action="follow-wikilink" data-target="$1">$1</button>`,
            );
            return `<p class="note-p ${!state.readingMode ? "editable-hint" : ""}" data-action="tap-paragraph" data-index="${idx}">${html}</p>`;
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
          <button type="button" class="touch-btn" data-action="fmt" data-fmt="undo" aria-label="Отменить">${icon("undo-2", "icon-sm")}</button>
          <button type="button" class="touch-btn" data-action="fmt" data-fmt="redo" aria-label="Повторить">${icon("redo-2", "icon-sm")}</button>
          <button type="button" class="touch-btn" data-action="open-slash-sheet" aria-label="Вставить блок (/)"><strong style="font-size:15px;">/</strong></button>
          <button type="button" class="touch-btn" data-action="fmt" data-fmt="h2" aria-label="Заголовок">${icon("heading-2", "icon-sm")}</button>
          <button type="button" class="touch-btn" data-action="fmt" data-fmt="list" aria-label="Список">${icon("list", "icon-sm")}</button>
          <button type="button" class="touch-btn" data-action="fmt" data-fmt="todo" aria-label="Задача">${icon("list-todo", "icon-sm")}</button>
          <button type="button" class="touch-btn" data-action="fmt" data-fmt="bold" aria-label="Жирный">${icon("bold", "icon-sm")}</button>
          <button type="button" class="touch-btn" data-action="open-wikilink-sheet" aria-label="Ссылка на заметку"><strong>[[</strong></button>
          <button type="button" class="touch-btn" data-action="fmt" data-fmt="photo" aria-label="Фото">${icon("image-plus", "icon-sm")}</button>
          <button type="button" class="touch-btn" data-action="fmt" data-fmt="outdent" aria-label="Уменьшить отступ">${icon("list-indent-decrease", "icon-sm")}</button>
          <button type="button" class="touch-btn" data-action="fmt" data-fmt="indent" aria-label="Увеличить отступ">${icon("list-indent-increase", "icon-sm")}</button>
          <button type="button" class="touch-btn" data-action="hide-keyboard" aria-label="Скрыть клавиатуру">${icon("keyboard-off", "icon-sm")}</button>
        </div>
        <div class="kb-panel" aria-label="Экранная клавиатура">
          <div class="kb-row">${"йцукенгшщзх".split("").map((k) => `<button type="button" class="kb-key" data-action="kb-key" data-key="${k}">${k}</button>`).join("")}</div>
          <div class="kb-row">${"фывапролджэ".split("").map((k) => `<button type="button" class="kb-key" data-action="kb-key" data-key="${k}">${k}</button>`).join("")}</div>
          <div class="kb-row">${"ячсмитьбю".split("").map((k) => `<button type="button" class="kb-key" data-action="kb-key" data-key="${k}">${k}</button>`).join("")}</div>
          <div class="kb-row">
            <button type="button" class="kb-key kb-key-wide" data-action="kb-key" data-key=" ">Пробел</button>
            <button type="button" class="kb-key" style="max-width:72px;flex:2;" data-action="hide-keyboard">Готово</button>
          </div>
        </div>`
      : "";

    return {
      header: `
        <header class="app-header">
          <button type="button" class="touch-btn" data-action="back" aria-label="Назад">${icon("chevron-left")}</button>
          <div class="header-title-wrap" data-action="toggle-bottom-bar" style="cursor:pointer;">
            <h2 class="header-title">${esc(note.title)}</h2>
            <span class="row-meta">${esc(note.folder)} · нажмите для панели</span>
          </div>
          ${renderSyncPill()}
          <button type="button" class="touch-btn" id="btn-note-menu" data-action="open-note-menu" aria-label="Меню заметки">${icon("ellipsis-vertical")}</button>
        </header>`,
      body: `
        <div class="screen-body" id="note-scroll">
          ${saveFailedCard}
          ${conflictCard}
          ${readingBanner}
          <article class="note-surface">
            <h1 class="note-h1">${esc(note.title)}</h1>
            ${paragraphsHtml}
            ${attachmentsHtml}
          </article>
        </div>
        ${editorBarHtml}`,
      hideBar: state.editing || state.bottomBarHidden,
    };
  }

  function renderSearch() {
    const q = state.searchQuery.trim().toLowerCase();
    const allNotes = Object.values(NOTES);
    const titleMatches = allNotes.filter((n) => n.title.toLowerCase().includes(q));
    const textMatches = allNotes.filter(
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
          <div class="header-title-wrap"><h2 class="header-title">Поиск</h2></div>
          ${renderSyncPill()}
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
    const resolvedCount = state.conflictBlocks.filter((b) => b.choice !== null).length;
    const allResolved = resolvedCount === state.conflictBlocks.length;

    const bodyHtml = state.conflictReview
      ? `<div class="card card-pad" style="display:flex;flex-direction:column;gap:12px;">
          <p class="section-label" style="margin:0;">Итоговый текст заметки</p>
          ${state.conflictBlocks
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
              <p class="notice-title">План релиза 0.1.11 · Конфликт версий</p>
              <p class="notice-desc">Выбрано ${resolvedCount} из ${state.conflictBlocks.length}. «Назад» оставит конфликт нерешённым.</p>
            </div>
          </div>
        </div>
        ${state.conflictBlocks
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
          Проверить итог (${resolvedCount}/${state.conflictBlocks.length})
        </button>`;

    return {
      header: `
        <header class="app-header">
          <button type="button" class="touch-btn" data-action="back" aria-label="Назад">${icon("chevron-left")}</button>
          <div class="header-title-wrap"><h2 class="header-title">Сравнение версий</h2></div>
        </header>`,
      body: `<div class="screen-body">${bodyHtml}</div>`,
      hideBar: true,
    };
  }

  function renderSync() {
    const info = syncStatusInfo();
    const quotaPct = state.syncQuotaWarn ? 92 : 28;
    return {
      header: `
        <header class="app-header">
          <button type="button" class="touch-btn" data-action="back" aria-label="Назад">${icon("chevron-left")}</button>
          <div class="header-title-wrap"><h2 class="header-title">Синхронизация</h2></div>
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
      hideBar: true,
    };
  }

  function renderMore() {
    return {
      header: `
        <header class="app-header">
          <div class="header-title-wrap"><h2 class="header-title">Ещё</h2></div>
          ${renderSyncPill()}
        </header>`,
      body: `
        <div class="screen-body">
          <section>
            <p class="section-label">Внешний вид</p>
            <div class="card card-pad" style="display:flex;flex-direction:column;gap:12px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <span style="font-size:15px;">Тема</span>
                <div style="display:flex;gap:8px;">
                  <button type="button" class="chip-btn" data-action="set-theme" data-theme="light" aria-pressed="${state.theme === "light"}">${icon("sun", "icon-sm")} Светлая</button>
                  <button type="button" class="chip-btn" data-action="set-theme" data-theme="dark" aria-pressed="${state.theme === "dark"}">${icon("moon", "icon-sm")} Тёмная</button>
                </div>
              </div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <span style="font-size:15px;">Размер текста</span>
                <div style="display:flex;gap:8px;">
                  <button type="button" class="chip-btn" data-action="set-text-size" data-size="normal" aria-pressed="${state.textSize === "normal"}">17</button>
                  <button type="button" class="chip-btn" data-action="set-text-size" data-size="large" aria-pressed="${state.textSize === "large"}">19</button>
                  <button type="button" class="chip-btn" data-action="set-text-size" data-size="xlarge" aria-pressed="${state.textSize === "xlarge"}">21</button>
                </div>
              </div>
            </div>
          </section>

          <section>
            <p class="section-label">Хранилище и запись</p>
            <div class="card">
              <button type="button" class="list-row" data-action="go-sync">
                ${icon("cloud-check")}
                <span class="row-main"><span class="row-title">Синхронизация и устройства</span><span class="row-meta">${esc(syncStatusInfo().text)}</span></span>
                ${icon("chevron-right", "icon-sm")}
              </button>
              <button type="button" class="list-row" data-action="open-capture">
                ${icon("inbox")}
                <span class="row-main"><span class="row-title">Быстрая запись</span><span class="row-meta">Папка по умолчанию: ${esc(state.captureDraft.folder)}</span></span>
                ${icon("chevron-right", "icon-sm")}
              </button>
              <button type="button" class="list-row" id="btn-open-notices" data-action="open-notices-sheet">
                ${icon("bell")}
                <span class="row-main"><span class="row-title">Уведомления</span><span class="row-meta">Журнал и события приложения</span></span>
                ${icon("chevron-right", "icon-sm")}
              </button>
              <button type="button" class="list-row" id="btn-open-trash" data-action="open-trash-sheet">
                ${icon("trash")}
                <span class="row-main"><span class="row-title">Корзина</span><span class="row-meta">${state.trashItems.length ? `Заметок: ${state.trashItems.length}` : "Пусто"}</span></span>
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
          <button type="button" class="touch-btn" data-action="back" aria-label="Назад">${icon("chevron-left")}</button>
          <div class="header-title-wrap">
            <h2 class="header-title">Задачи спринта</h2>
            <span class="row-meta">База данных · только просмотр</span>
          </div>
        </header>`,
      body: `
        <div class="screen-body">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <span class="badge">${icon("lock", "icon-sm")} Только просмотр на телефоне</span>
            <div style="display:flex;gap:8px;">
              <button type="button" class="chip-btn" data-action="db-view" data-view="list" aria-pressed="${state.dbView === "list"}">${icon("list", "icon-sm")} Список</button>
              <button type="button" class="chip-btn" data-action="db-view" data-view="cards" aria-pressed="${state.dbView === "cards"}">${icon("layout-grid", "icon-sm")} Карточки</button>
            </div>
          </div>
          ${itemsHtml}
        </div>`,
    };
  }

  function renderDesktopOnly() {
    const item = state.desktopOnlyItem;
    return {
      header: `
        <header class="app-header">
          <button type="button" class="touch-btn" data-action="back" aria-label="Назад">${icon("chevron-left")}</button>
          <div class="header-title-wrap"><h2 class="header-title">${esc(item.title)}</h2></div>
        </header>`,
      body: `
        <div class="screen-body" style="justify-content:center;">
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
      hideBar: true,
    };
  }

  // ── Sheets & Dialogs ──────────────────────────────────────────────────────

  function renderSheet() {
    if (!state.sheet) return "";
    const s = state.sheet;
    let title = "";
    let body = "";

    if (s.type === "capture") {
      title = "Быстрая запись";
      body = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <button type="button" class="chip-btn" data-action="cycle-capture-folder">
            ${icon("inbox", "icon-sm")} В папку: <strong>${esc(state.captureDraft.folder)}</strong>
          </button>
          <span class="row-meta">Новая заметка</span>
        </div>
        <textarea class="textarea-input" id="capture-textarea" placeholder="Запишите мысль — она сохранится отдельным файлом в «${esc(state.captureDraft.folder)}»…" aria-label="Текст быстрой записи">${esc(state.captureDraft.text)}</textarea>
        ${
          state.captureDraft.photoAttached
            ? `<div class="attachment-card">${icon("image-plus")}<span class="row-main"><span class="row-title">Фото_20261216.jpg</span><span class="row-meta">Прикреплено · 1,1 МБ</span></span><button type="button" class="touch-btn" data-action="toggle-capture-photo" aria-label="Убрать фото">${icon("x", "icon-sm")}</button></div>`
            : ""
        }
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <button type="button" class="touch-btn touch-btn-secondary" data-action="toggle-capture-photo">
            ${icon("camera", "icon-sm")} ${state.captureDraft.photoAttached ? "Убрать фото" : "Прикрепить фото"}
          </button>
          <button type="button" class="touch-btn touch-btn-primary" data-action="save-capture">Сохранить</button>
        </div>`;
    } else if (s.type === "note-menu") {
      title = "Действия с заметкой";
      body = `
        <div class="card">
          <button type="button" class="list-row" data-action="toggle-reading-mode">
            ${icon("book-open")}<span class="row-main"><span class="row-title">${state.readingMode ? "Выключить режим чтения" : "Режим чтения"}</span><span class="row-meta">Отключает случайный вход в правку</span></span>
          </button>
          <button type="button" class="list-row" data-action="open-details-sheet" data-tab="properties">
            ${icon("sliders-horizontal")}<span class="row-main"><span class="row-title">Свойства</span><span class="row-meta">Поля заголовка заметки</span></span>
          </button>
          <button type="button" class="list-row" data-action="open-details-sheet" data-tab="outline">
            ${icon("list-tree")}<span class="row-main"><span class="row-title">Оглавление</span><span class="row-meta">Заголовки внутри заметки</span></span>
          </button>
          <button type="button" class="list-row" data-action="open-details-sheet" data-tab="backlinks">
            ${icon("corner-up-left")}<span class="row-main"><span class="row-title">Обратные ссылки</span><span class="row-meta">2 заметки ссылаются сюда</span></span>
          </button>
          <button type="button" class="list-row" data-action="open-details-sheet" data-tab="history">
            ${icon("clock-arrow-left")}<span class="row-main"><span class="row-title">История версий</span><span class="row-meta">3 снимка</span></span>
          </button>
          <button type="button" class="list-row" data-action="toggle-source-mode">
            ${icon("code-xml")}<span class="row-main"><span class="row-title">${state.sourceMode ? "Обычный вид" : "Исходный Markdown"}</span><span class="row-meta">Просмотр без форматирования</span></span>
          </button>
        </div>`;
    } else if (s.type === "details") {
      const tab = s.tab || "properties";
      title = "Детали заметки";
      const tabsHtml = `
        <div style="display:flex;gap:8px;overflow-x:auto;padding-bottom:4px;">
          <button type="button" class="chip-btn" data-action="details-tab" data-tab="properties" aria-pressed="${tab === "properties"}">Свойства</button>
          <button type="button" class="chip-btn" data-action="details-tab" data-tab="outline" aria-pressed="${tab === "outline"}">Оглавление</button>
          <button type="button" class="chip-btn" data-action="details-tab" data-tab="backlinks" aria-pressed="${tab === "backlinks"}">Ссылки</button>
          <button type="button" class="chip-btn" data-action="details-tab" data-tab="history" aria-pressed="${tab === "history"}">История</button>
        </div>`;
      let panel = "";
      if (tab === "properties") {
        panel = `
          <div class="card card-pad" style="display:flex;flex-direction:column;gap:10px;">
            <label style="font-size:13px;color:var(--color-fg-muted);display:flex;flex-direction:column;gap:4px;">Статус
              <input class="text-input" value="В работе" />
            </label>
            <label style="font-size:13px;color:var(--color-fg-muted);display:flex;flex-direction:column;gap:4px;">Дата релиза
              <input class="text-input" value="2026-12-20" />
            </label>
            <div style="display:flex;align-items:center;justify-content:space-between;min-height:44px;">
              <span style="font-size:15px;">Готово к проверке</span>
              <input type="checkbox" checked style="width:22px;height:22px;" aria-label="Готово к проверке" />
            </div>
            <div class="notice-card level-info">
              <div class="notice-top">
                <span class="notice-icon level-info">${icon("info", "icon-sm")}</span>
                <p class="notice-desc" style="margin:0;">Сложное свойство «формула» сохранено без изменений — редактируется на компьютере.</p>
              </div>
            </div>
          </div>`;
      } else if (tab === "outline") {
        panel = `<div class="card">
          <button type="button" class="list-row" data-action="close-sheet"><span class="row-title">План релиза 0.1.11</span></button>
          <button type="button" class="list-row" data-action="close-sheet"><span class="row-title">Вложения и офлайн-проверка</span></button>
        </div>`;
      } else if (tab === "backlinks") {
        panel = `<div class="card">
          <button type="button" class="list-row" data-action="open-note" data-note="daily-16">${icon("file-text")}<span class="row-main"><span class="row-title">16 декабря 2026</span><span class="row-meta">Дневник</span></span></button>
          <button type="button" class="list-row" data-action="open-note" data-note="offline-checklist">${icon("file-text")}<span class="row-main"><span class="row-title">Чек-лист офлайн-режима</span><span class="row-meta">Проекты / Android</span></span></button>
        </div>`;
      } else {
        panel = `<div class="card">
          <div class="list-row">
            <span class="row-main"><span class="row-title">Сегодня, 14:20</span><span class="row-meta">Текущая версия</span></span>
            <span class="badge">Сейчас</span>
          </div>
          <div class="list-row">
            <span class="row-main"><span class="row-title">Сегодня, 11:04</span><span class="row-meta">Перед синхронизацией</span></span>
            <button type="button" class="touch-btn touch-btn-secondary" data-action="restore-version">Вернуть</button>
          </div>
        </div>`;
      }
      body = tabsHtml + panel;
    } else if (s.type === "item-actions") {
      title = s.title || "Действия";
      body = `<div class="card">
        <button type="button" class="list-row" data-action="item-act" data-msg="Переименование открыто">${icon("type", "icon-sm")}<span class="row-title">Переименовать</span></button>
        <button type="button" class="list-row" data-action="item-act" data-msg="Выберите папку назначения">${icon("folder", "icon-sm")}<span class="row-title">Переместить</span></button>
        <button type="button" class="list-row" data-action="item-act" data-msg="Добавлено в избранное">${icon("star", "icon-sm")}<span class="row-title">В избранное</span></button>
        <button type="button" class="list-row" style="color:var(--color-danger-fg);" data-action="item-act" data-msg="Заметка перемещена в корзину">${icon("trash", "icon-sm")}<span class="row-title">Убрать в корзину</span></button>
      </div>`;
    } else if (s.type === "sync-quick") {
      const info = syncStatusInfo();
      title = "Синхронизация";
      body = `
        <div style="display:flex;align-items:center;gap:8px;font-weight:600;">${icon(info.icon)}<span>${esc(info.text)}</span></div>
        <p class="row-meta" style="white-space:normal;">Локальное хранилище работает без сети. При появлении сети изменения отправятся автоматически.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="touch-btn touch-btn-primary" data-action="sync-refresh">Отправить сейчас</button>
          <button type="button" class="touch-btn touch-btn-secondary" data-action="go-sync">Все настройки</button>
        </div>`;
    } else if (s.type === "trash") {
      title = "Корзина";
      body = state.trashItems.length
        ? `<div class="card">
            ${state.trashItems
              .map(
                (t) => `<div class="list-row">
                  <span class="row-main"><span class="row-title">${esc(t.title)}</span><span class="row-meta">Из: ${esc(t.origin)} · ${esc(t.deleted)}</span></span>
                  <button type="button" class="touch-btn touch-btn-secondary" data-action="restore-trash" data-id="${t.id}">Вернуть</button>
                </div>`,
              )
              .join("")}
          </div>`
        : `<div class="empty-box">${icon("trash", "icon-lg")}<span>Корзина пуста</span></div>`;
    } else if (s.type === "notices") {
      title = "Уведомления";
      body = `
        <div class="notice-card level-info">
          <div class="notice-top">
            <span class="notice-icon level-info">${icon("info", "icon-sm")}</span>
            <div>
              <p class="notice-title">Правки с двух устройств объединены</p>
              <p class="notice-desc">«Чек-лист офлайн-режима» · Предыдущая версия сохранена в истории.</p>
            </div>
          </div>
        </div>`;
    } else if (s.type === "slash") {
      title = "Вставить блок";
      body = `<div class="card">
        <button type="button" class="list-row" data-action="insert-block" data-text="## ">${icon("heading-2", "icon-sm")}<span class="row-title">Заголовок</span></button>
        <button type="button" class="list-row" data-action="insert-block" data-text="- [ ] ">${icon("list-todo", "icon-sm")}<span class="row-title">Список задач</span></button>
        <button type="button" class="list-row" data-action="insert-block" data-text="- ">${icon("list", "icon-sm")}<span class="row-title">Маркированный список</span></button>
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

  function renderBottomBar(hideBar) {
    if (hideBar) return "";
    return `
      <nav class="bottom-bar" aria-label="Основная навигация">
        <button type="button" class="tab-btn" data-action="tab" data-tab="home" aria-current="${state.activeTab === "home" ? "page" : "false"}">
          ${icon("house", "icon-sm")}<span>Главная</span>
        </button>
        <button type="button" class="tab-btn" data-action="tab" data-tab="notes" aria-current="${state.activeTab === "notes" ? "page" : "false"}">
          ${icon("folder", "icon-sm")}<span>Заметки</span>
        </button>
        <button type="button" class="tab-btn tab-btn-capture" id="btn-tab-capture" data-action="open-capture" aria-label="Быстрая запись">
          ${icon("plus")}
        </button>
        <button type="button" class="tab-btn" data-action="tab" data-tab="search" aria-current="${state.activeTab === "search" ? "page" : "false"}">
          ${icon("search", "icon-sm")}<span>Поиск</span>
        </button>
        <button type="button" class="tab-btn" data-action="tab" data-tab="more" aria-current="${state.activeTab === "more" ? "page" : "false"}">
          ${icon("ellipsis", "icon-sm")}<span>Ещё</span>
        </button>
      </nav>`;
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

    // Update frame index
    const nav = document.getElementById("frame-nav");
    const activeFrameId =
      state.sheet?.type === "capture"
        ? "capture"
        : state.sheet?.type === "details"
          ? "details"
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
      case "notes": screenParts = renderNotes(); break;
      case "note": screenParts = renderNote(); break;
      case "search": screenParts = renderSearch(); break;
      case "conflict": screenParts = renderConflict(); break;
      case "sync": screenParts = renderSync(); break;
      case "more": screenParts = renderMore(); break;
      case "database": screenParts = renderDatabase(); break;
      case "desktop-only": screenParts = renderDesktopOnly(); break;
      default: screenParts = renderHome();
    }

    const offlineStrip =
      state.mode === "offline"
        ? `<div class="offline-strip" role="status">${icon("cloud-off", "icon-sm")}<span>Нет сети — правки сохраняются на телефоне</span></div>`
        : "";

    const toastHtml = state.toast
      ? `<div class="toast-inline" role="status">${icon("circle-check", "icon-sm")}<span>${esc(state.toast)}</span></div>`
      : "";

    const phone = document.getElementById("phone");
    phone.innerHTML = `
      <div class="status-bar" aria-hidden="true">
        <span>23:25</span>
        <span>${state.mode === "offline" ? "Авиарежим" : "5G · 84%"}</span>
      </div>
      ${offlineStrip}
      ${screenParts.header}
      ${screenParts.body}
      ${renderBottomBar(screenParts.hideBar)}
      <div class="android-nav-bar" aria-hidden="true"><div class="android-pill"></div></div>
      ${renderSheet()}
      ${renderDialog()}
      ${toastHtml}
    `;

    // Focus editor or capture input when opened
    if (state.editing) {
      const ed = document.getElementById("active-note-editor");
      if (ed) {
        ed.focus();
        ed.scrollIntoView({ block: "nearest" });
      }
    } else if (state.sheet?.type === "capture") {
      const ta = document.getElementById("capture-textarea");
      if (ta) ta.focus();
    }
  }

  // ── Event Delegation ──────────────────────────────────────────────────────
  document.addEventListener("click", (e) => {
    const jump = e.target.closest("[data-jump]");
    if (jump) {
      const id = jump.dataset.jump;
      if (id === "capture") {
        if (state.screen === "first-launch") state.screen = "home";
        openSheet({ type: "capture" }, "#btn-tab-capture");
        return;
      }
      if (id === "details") {
        navigate("note", { noteId: state.currentNoteId });
        openSheet({ type: "details", tab: "properties" }, "#btn-note-menu");
        return;
      }
      if (id === "first-launch") {
        state.firstLaunchStep = "choose";
        navigate("first-launch", { resetStack: true });
        return;
      }
      if (["home", "notes", "search", "more"].includes(id)) {
        navigate(id, { tab: id, resetStack: true });
        return;
      }
      navigate(id);
      return;
    }

    const modeBtn = e.target.closest("#state-switcher [data-mode]");
    if (modeBtn) {
      state.mode = modeBtn.dataset.mode;
      render();
      return;
    }

    if (e.target.closest("#btn-theme-light")) { state.theme = "light"; render(); return; }
    if (e.target.closest("#btn-theme-dark")) { state.theme = "dark"; render(); return; }
    if (e.target.closest("#btn-w-390")) { state.width = 390; render(); return; }
    if (e.target.closest("#btn-w-360")) { state.width = 360; render(); return; }
    if (e.target.closest("#btn-android-back")) { handleBack(); return; }

    // Inside phone actions
    const actEl = e.target.closest("[data-action]");
    if (!actEl) return;
    const action = actEl.dataset.action;

    if (action === "backdrop-close" && e.target.closest("[data-stop]")) return;

    switch (action) {
      case "back": handleBack(); break;
      case "close-sheet":
      case "backdrop-close": handleBack(); break;
      case "tab": navigate(actEl.dataset.tab, { tab: actEl.dataset.tab, resetStack: true }); break;
      case "open-capture": openSheet({ type: "capture" }, "#btn-tab-capture"); break;
      case "open-note": navigate("note", { noteId: actEl.dataset.note }); break;
      case "open-database": navigate("database"); break;
      case "open-desktop-only": state.copiedLink = false; navigate("desktop-only"); break;
      case "go-conflict": state.conflictReview = false; navigate("conflict"); break;
      case "go-sync": state.sheet = null; navigate("sync"); break;
      case "go-notes-inbox": state.folderPath = ["Хранилище", "Входящие"]; navigate("notes", { tab: "notes", resetStack: true }); break;
      case "toggle-full-path": state.showFullPath = !state.showFullPath; render(); break;
      case "toggle-bottom-bar": state.bottomBarHidden = !state.bottomBarHidden; render(); break;
      case "open-sync-sheet": openSheet({ type: "sync-quick" }, "#btn-sync-pill"); break;
      case "open-note-menu": openSheet({ type: "note-menu" }, "#btn-note-menu"); break;
      case "open-details-sheet": openSheet({ type: "details", tab: actEl.dataset.tab || "properties" }, "#btn-note-menu"); break;
      case "details-tab": state.sheet = { type: "details", tab: actEl.dataset.tab }; render(); break;
      case "open-item-actions": openSheet({ type: "item-actions", title: actEl.dataset.title }, `#${actEl.id}`); break;
      case "open-trash-sheet": openSheet({ type: "trash" }, "#btn-open-trash"); break;
      case "open-notices-sheet": openSheet({ type: "notices" }, "#btn-open-notices"); break;
      case "open-slash-sheet": openSheet({ type: "slash" }); break;
      case "open-wikilink-sheet": openSheet({ type: "wikilink" }); break;
      case "toggle-reading-mode": state.readingMode = !state.readingMode; state.editing = false; closeSheet(); break;
      case "toggle-source-mode": state.sourceMode = !state.sourceMode; state.editing = false; closeSheet(); break;
      case "follow-wikilink":
        e.stopPropagation();
        navigate("note", { noteId: "offline-checklist" });
        break;
      case "tap-paragraph":
        if (state.readingMode) return;
        state.activeParaIndex = Number(actEl.dataset.index);
        state.editing = true;
        render();
        break;
      case "hide-keyboard": state.editing = false; render(); break;
      case "kb-key": {
        const note = NOTES[state.currentNoteId];
        if (note) note.paragraphs[state.activeParaIndex] += actEl.dataset.key;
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
        const att = note?.attachments.find((a) => a.id === actEl.dataset.id);
        if (att) att.state = "ready";
        showToast("Файл загружен на телефон");
        break;
      }
      case "retry-save": state.mode = "normal"; showToast("Заметка сохранена"); break;
      case "cycle-capture-folder": {
        const list = ["Входящие", "Проекты / Android", "Дневник"];
        const next = list[(list.indexOf(state.captureDraft.folder) + 1) % list.length];
        state.captureDraft.folder = next;
        render();
        break;
      }
      case "toggle-capture-photo": state.captureDraft.photoAttached = !state.captureDraft.photoAttached; render(); break;
      case "save-capture":
        state.inboxCount += 1;
        state.captureDraft = { text: "", folder: state.captureDraft.folder, photoAttached: false };
        closeSheet();
        showToast(`Сохранено в «${state.captureDraft.folder}»`);
        break;
      case "set-search": state.searchQuery = actEl.dataset.q; render(); break;
      case "search-filter": state.searchFilter = actEl.dataset.filter; render(); break;
      case "db-view": state.dbView = actEl.dataset.view; render(); break;
      case "copy-desktop-link": state.copiedLink = true; render(); break;
      case "pick-conflict": {
        const blk = state.conflictBlocks.find((b) => b.id === actEl.dataset.block);
        if (blk) blk.choice = actEl.dataset.choice;
        render();
        break;
      }
      case "review-conflict": state.conflictReview = true; render(); break;
      case "finish-conflict":
        state.mode = "normal";
        state.conflictReview = false;
        navigate("note", { noteId: "plan-0111", resetStack: true });
        showToast("Конфликт решён · предыдущая версия в истории");
        break;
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
      case "restore-trash":
        state.trashItems = state.trashItems.filter((t) => t.id !== actEl.dataset.id);
        showToast("Заметка возвращена в «Проекты / Android»");
        break;
      case "restore-version": closeSheet(); showToast("Версия восстановлена · предыдущая в истории"); break;
      case "item-act": closeSheet(); showToast(actEl.dataset.msg); break;
      case "fl-create-local": navigate("home", { tab: "home", resetStack: true }); showToast("Локальное хранилище создано"); break;
      case "fl-connect": state.firstLaunchStep = "server"; render(); break;
      case "fl-pick-server": state.serverChoice = actEl.dataset.server; render(); break;
      case "fl-to-signin": state.firstLaunchStep = "signin"; render(); break;
      case "fl-finish-signin": navigate("home", { tab: "home", resetStack: true }); showToast("Хранилище подключено"); break;
    }
  });

  document.addEventListener("input", (e) => {
    if (e.target.id === "search-input") {
      state.searchQuery = e.target.value;
      render();
      const inp = document.getElementById("search-input");
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    } else if (e.target.id === "capture-textarea") {
      state.captureDraft.text = e.target.value;
    } else if (e.target.id === "active-note-editor") {
      const note = NOTES[state.currentNoteId];
      if (note) note.paragraphs[state.activeParaIndex] = e.target.value;
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" || (e.altKey && e.key === "ArrowLeft")) {
      e.preventDefault();
      handleBack();
    }
  });

  render();
})();
