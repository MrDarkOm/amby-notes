mod args;
mod busy;
mod completions;
mod config;
mod daily;
mod db;
mod doctor;
mod edit;
mod help;
mod history;
mod language;
mod launch;
mod mcp;
mod mcp_extra;
mod mcp_notes;
mod mcp_tools;
mod modules;
#[cfg(test)]
mod parity;
mod terminal_field;
mod terminal_markdown;
mod terminal_table;
mod terminal_viewer;
mod vault_path;
mod workshop;

use std::env;
use std::fs;
use std::io::{self, IsTerminal, Write};
use std::path::Path;
use std::process::ExitCode;

use amby_core::cli_ipc::{self, Action, Payload, Request};
use amby_core::index::read_only::{list_visible, visible_note, ReadVault};
use amby_core::index::{IndexedNote, NoteFilter, PropertyFilter, CONFLICT_PREFIX};
use amby_core::note_edit::EditKind;
use amby_core::structural::{self, Operation};
use amby_core::vault::scan::normalize_rel_path;
use amby_core::vault_tools::{self, properties, Mutation};
use base64::Engine as _;
use serde_json::{json, Value};

use args::{Command, Options};
use terminal_field::{stderr_field, stdout_field};

// Keep these in sync with the task-board labels in src/locales/ru.ts.
const RUSSIAN_TASK_BOARD_LABELS: [(&str, &str); 19] = [
    ("property:status", "Статус"),
    ("status:todo", "К выполнению"),
    ("status:inProgress", "В работе"),
    ("status:review", "На проверке"),
    ("status:done", "Готово"),
    ("property:assignee", "Исполнитель"),
    ("assignee:agent", "Агент"),
    ("assignee:owner", "Владелец"),
    ("property:labels", "Метки"),
    ("property:dependsOn", "Зависит от"),
    ("property:blocks", "Блокирует"),
    ("property:session", "Сессия"),
    ("view:board", "Доска"),
    ("view:table", "Таблица"),
    ("template:task", "Задача"),
    ("heading:description", "Описание"),
    ("heading:criteria", "Критерии приёмки"),
    ("heading:notes", "Заметки"),
    ("item:criterion", "Что должно быть готово"),
];

const VERSION: &str = env!("CARGO_PKG_VERSION");

struct Error {
    code: &'static str,
    candidates: Vec<String>,
    /// What a refused value leaves to choose from; part of the JSON error.
    detail: serde_json::Map<String, Value>,
}

impl From<&'static str> for Error {
    fn from(code: &'static str) -> Self {
        Self {
            code,
            candidates: Vec::new(),
            detail: serde_json::Map::new(),
        }
    }
}

impl busy::Coded for Error {
    fn code(&self) -> &str {
        self.code
    }
}

impl Error {
    fn exit_code(&self) -> u8 {
        match self.code {
            "usage" | "invalidArguments" | "vaultRequired" | "unknownModule" => 2,
            "moduleRequired" => 6,
            "vaultNotFound" | "notFound" | "propertyNotFound" | "unknownTemplate"
            | "headingNotFound" | "textNotFound" | "itemNotFound" => 3,
            "ambiguousNote" | "ambiguousProperty" | "ambiguousDatabase" | "ambiguousTemplate"
            | "headingNotUnique" | "textNotUnique" => 4,
            "accessDenied" | "outsideWriteScope" => 5,
            "alreadyExists" | "revisionConflict" | "mutationConflict" | "rowExists"
            | "valueChanged" | "unreadableValue" | "propertyExists" | "optionExists"
            | "optionNameInUse" | "operationIdReused" => 6,
            "vaultBusy" | "vaultNotActive" | "recoveryRequired" => 7,
            "invalidEncoding"
            | "invalidFrontmatter"
            | "unknownOption"
            | "invalidValue"
            | "invalidAssignment"
            | "repeatedProperty"
            | "relationValue"
            | "unsupportedFilter"
            | "invalidSortField"
            | "tooManyRelationTargets"
            | "unwritableProperty"
            | "statusRequired"
            | "invalidTitle"
            | "invalidGroup" => 2,
            _ => 1,
        }
    }

    fn message(&self, ru: bool) -> &'static str {
        let listed = |key: &str| {
            self.detail
                .get(key)
                .and_then(Value::as_array)
                .is_some_and(|items| !items.is_empty())
        };
        let (english, russian) = match self.code {
            // A property without options has nothing to choose from: say how to add one.
            "unknownOption" if self.detail.get("options").is_some() && !listed("options") => (
                "This property has no options yet. Add one with: amby db option add DATABASE PROPERTY NAME",
                "У этого свойства пока нет вариантов. Добавьте вариант командой: amby db option add БАЗА СВОЙСТВО ИМЯ",
            ),
            "unknownModule" => ("Unknown workspace module.", "Неизвестный модуль хранилища."),
            "moduleRequired" => (
                "Other enabled modules require this module. Disable them too, or use --with-dependents.",
                "Этот модуль нужен другим включённым модулям. Выключите их тоже или добавьте --with-dependents.",
            ),
            "presetMigrationRequired" => (
                "Open this workspace in Amby once to update its setup, then try again",
                "Откройте это хранилище в Amby, чтобы обновить его настройки, и повторите попытку",
            ),
            "moduleSettingsUnavailable" => (
                "Amby could not read or update this workspace's module settings.",
                "Не удалось прочитать или обновить настройки модулей хранилища.",
            ),
            "terminalUnavailable" => (
                "Could not open the terminal module switcher.",
                "Не удалось открыть список переключателей модулей в терминале.",
            ),
            "invalidTitle" => (
                "A row title is also a file name, so it cannot contain the characters below. Use a dash or another word instead, for example \"Fix - the helmet\" instead of \"Fix: the helmet\".",
                "Заголовок строки — это имя файла, поэтому в нём нельзя использовать символы ниже. Замените их тире или другим словом, например «Починить - шлем» вместо «Починить: шлем».",
            ),
            "usage" => (
                "Invalid command. Run amby --help.",
                "Неверная команда. Выполните amby --help.",
            ),
            "invalidArguments" => ("Invalid arguments.", "Недопустимые аргументы."),
            "vaultRequired" => (
                "Choose a vault with --vault, AMBY_VAULT or amby vault use.",
                "Укажите хранилище через --vault, AMBY_VAULT или amby vault use.",
            ),
            "vaultNotFound" => (
                "Vault folder is unavailable.",
                "Папка хранилища недоступна.",
            ),
            "notFound" => (
                "Not found. Check the name or the path.",
                "Не найдено. Проверьте имя или путь.",
            ),
            "ambiguousNote" => (
                "Several notes match. Use one of these paths:",
                "Найдено несколько заметок. Укажите один из этих путей:",
            ),
            "unreadableValue" => (
                "The cell holds a value its property cannot read completely (shown below), so it is not replaced. Fix it in Amby; a plain value can also be replaced by naming it: amby db set DATABASE ROW NAME VALUE --if OLD.",
                "В ячейке значение, которое свойство не может прочитать целиком (оно показано ниже), поэтому её не заменяют. Исправьте его в Amby; простое значение можно заменить, назвав его: amby db set БАЗА СТРОКА ИМЯ ЗНАЧЕНИЕ --if СТАРОЕ.",
            ),
            "statusRequired" => (
                "A Status always has a value, so it cannot be cleared. Set another option; a row without a value reads as the default option (shown below).",
                "У статуса всегда есть значение, его нельзя очистить. Задайте другой вариант; строка без значения читается как вариант по умолчанию (он показан ниже).",
            ),
            "unwritableProperty" => (
                "This property cannot be written from here: its name is reserved or is not a header key. Set it in Amby.",
                "Это свойство нельзя записать отсюда: его имя зарезервировано или не годится для ключа заголовка. Задайте его в Amby.",
            ),
            "ambiguousDatabase" => (
                "Several databases match. Use the folder with ./ (for example ./Tasks) or the ID:",
                "Найдено несколько баз данных. Укажите папку с ./ (например ./Tasks) или ID:",
            ),
            "valueChanged" => (
                "The cell does not hold the value you expected, so nothing was written. Its current value is shown below; read the row again with amby db rows and decide whether to repeat the change.",
                "В ячейке не то значение, которое вы ожидали, поэтому ничего не записано. Текущее значение показано ниже; прочитайте строку снова командой amby db rows и решите, повторять ли изменение.",
            ),
            "propertyExists" => (
                "The database already has a field with that name.",
                "В базе данных уже есть поле с таким именем.",
            ),
            "optionExists" => (
                "The property already has an option with that name.",
                "У свойства уже есть вариант с таким именем.",
            ),
            "optionNameInUse" => (
                "Another option had this name before, and rows still use it, so they would silently change option. Choose another name.",
                "Так раньше назывался другой вариант, и строки ещё хранят это имя: они незаметно сменили бы вариант. Выберите другое имя.",
            ),
            "itemNotFound" => (
                "The section has no checklist item with that number. Items are counted from 1 within the section.",
                "В разделе нет пункта чек-листа с таким номером. Пункты нумеруются с 1 внутри раздела.",
            ),
            "rowExists" => (
                "A row with this title already exists. Work with that row, or add --duplicate to create another one:",
                "Строка с таким названием уже есть. Работайте с ней или добавьте --duplicate, чтобы создать ещё одну:",
            ),
            "unknownTemplate" => (
                "The database has no such template. Choose one of these:",
                "В базе данных нет такого шаблона. Выберите из этих:",
            ),
            "ambiguousTemplate" => (
                "Several templates match that name. Write the exact name, one of these:",
                "Имени соответствует несколько шаблонов. Напишите точное имя, одно из этих:",
            ),
            "repeatedProperty" => (
                "Only a multi-select takes several values. Give each other property once.",
                "Несколько значений принимает только множественный выбор. Остальные свойства указывайте один раз.",
            ),
            "relationValue" => (
                "A relation is not set with --set. Create the row first, then link it: amby db link DATABASE ROW NAME TARGET...",
                "Связь не задаётся через --set. Сначала создайте строку, затем свяжите её: amby db link БАЗА СТРОКА ИМЯ ЦЕЛЬ...",
            ),
            "invalidAssignment" => (
                "Write it as NAME=VALUE (NAME!=VALUE for --where; NAME[:desc] for --sort), for example --set \"Status=To Do\". Use the property's ID if its name has an =.",
                "Пишите NAME=VALUE (NAME!=VALUE для --where; NAME[:desc] для --sort), например --set \"Status=To Do\". Если в имени свойства есть =, укажите его ID.",
            ),
            "unsupportedFilter" => (
                "This filter does not work for that property. A multi-select or a relation has no !=; use = or an empty value.",
                "Такой фильтр не работает для этого свойства. У множественного выбора и связи нет !=; используйте = или пустое значение.",
            ),
            "invalidSortField" => (
                "The rows cannot be ordered by that property. Order by a property from amby db show, or by title.",
                "По этому свойству строки не упорядочить. Выберите свойство из amby db show или title.",
            ),
            "tooManyRelationTargets" => (
                "The relation takes fewer targets. See its limit with amby db show.",
                "Связь принимает меньше целей. Её предел виден в amby db show.",
            ),
            "invalidRelation" => (
                "These rows cannot be linked this way. Check the relation with amby db show.",
                "Эти строки так не связать. Проверьте связь командой amby db show.",
            ),
            "invalidGroup" => (
                "Only a Select or Status property can split a view into columns. These can:",
                "Разбить вид на колонки можно только по свойству «Выбор» или «Статус». Подходят:",
            ),
            "invalidDatabase" => (
                "The database file cannot be read. Open the database in Amby.",
                "Файл базы данных не читается. Откройте базу данных в Amby.",
            ),
            "accessDenied" => (
                "This path is outside the visible vault.",
                "Этот путь вне доступной области хранилища.",
            ),
            "appDataUnavailable" => (
                "Amby preferences are unavailable.",
                "Настройки Amby недоступны.",
            ),
            "desktopUnavailable" => (
                "Could not launch Amby Notes.",
                "Не удалось запустить Amby Notes.",
            ),
            "alreadyExists" => (
                "A file already exists at that path.",
                "Файл по этому пути уже существует.",
            ),
            "revisionConflict" => (
                "The item changed during the operation. Read it again and retry.",
                "Объект изменился во время операции. Прочитайте его снова и повторите попытку.",
            ),
            "invalidEncoding" => (
                "Input and note must be UTF-8.",
                "Ввод и заметка должны быть в UTF-8.",
            ),
            "invalidFrontmatter" => (
                "Frontmatter cannot be preserved with this input.",
                "С этим вводом не удаётся сохранить фронтматтер.",
            ),
            "historyFailed" => (
                "Could not save a history snapshot.",
                "Не удалось сохранить снимок истории.",
            ),
            "historyUnavailable" => (
                "Could not access note history.",
                "Не удалось обратиться к истории заметки.",
            ),
            "resultTooLarge" => (
                "The content is too large to show.",
                "Содержимое слишком велико для просмотра.",
            ),
            "headingNotFound" => (
                "No heading matches that text in this note.",
                "В этой заметке нет подходящего заголовка.",
            ),
            "headingNotUnique" => (
                "Several headings match that text. Pick one with --occurrence N.",
                "Этому тексту соответствует несколько заголовков. Выберите нужный через --occurrence N.",
            ),
            "textNotFound" => (
                "The text passed to --old was not found in the note body.",
                "Текст из --old не найден в теле заметки.",
            ),
            "textNotUnique" => (
                "The text passed to --old matches several places. Give more context or pass --all.",
                "Текст из --old встречается несколько раз. Уточните фрагмент или добавьте --all.",
            ),
            "editorUnavailable" => (
                "No editor could be launched. Set VISUAL or EDITOR.",
                "Не удалось запустить редактор. Задайте переменную VISUAL или EDITOR.",
            ),
            "editorFailed" => (
                "The editor exited with an error. Changes were not saved.",
                "Редактор завершился с ошибкой. Изменения не сохранены.",
            ),
            "unknownOption" => (
                "The property has no such option. Choose one of these:",
                "У свойства нет такого варианта. Выберите из этих:",
            ),
            "invalidValue" => (
                "The value does not fit the type of the property.",
                "Значение не подходит к типу свойства.",
            ),
            "unsupportedProperty" => (
                "This type of property cannot be set here.",
                "Свойство этого типа нельзя изменить здесь.",
            ),
            "locked" => ("The database is locked.", "База данных заблокирована."),
            "readOnly" => (
                "The database is read-only in this version of Amby.",
                "База данных в этой версии Amby доступна только для чтения.",
            ),
            "vaultBusy" => (
                "The vault is in use. Try again; if it stays busy, open this vault in Amby or close Amby.",
                "Хранилище занято. Повторите; если не освободится, откройте его в Amby или закройте Amby.",
            ),
            "vaultNotActive" => (
                "Select this vault in desktop Amby and try again.",
                "Выберите это хранилище в Amby и повторите команду.",
            ),
            "desktopProtocolVersion" => (
                "The running Amby uses a different CLI protocol version.",
                "Запущенный Amby использует другую версию протокола CLI.",
            ),
            "desktopRequestInterrupted" => (
                "Amby did not confirm the result. Check the vault before repeating the command.",
                "Amby не подтвердил результат. Проверьте хранилище перед повтором команды.",
            ),
            "mutationConflict" => (
                "The requested change conflicts with an existing path in the vault.",
                "Изменение конфликтует с существующим путём в хранилище.",
            ),
            "recoveryRequired" => (
                "Vault recovery is required. Run amby recover.",
                "Требуется восстановление хранилища. Выполните amby recover.",
            ),
            "operationTooLarge" => (
                "The operation exceeds the recovery journal limit.",
                "Операция превышает допустимый размер журнала восстановления.",
            ),
            "propertyNotFound" => (
                "The note has no property with that name.",
                "У заметки нет свойства с таким именем.",
            ),
            "ambiguousProperty" => (
                "Several header keys match that property name.",
                "Этому имени свойства соответствует несколько ключей заголовка.",
            ),
            "propertiesNotMigrated" => (
                "Open this vault in Amby once to enable property edits.",
                "Откройте это хранилище в Amby, чтобы включить изменение свойств.",
            ),
            "propertiesFormatNewer" => (
                "The properties were saved by a newer Amby. Update Amby.",
                "Свойства сохранены более новой версией Amby. Обновите Amby.",
            ),
            "propertiesReadOnly" => (
                "The properties of this note are read-only.",
                "Свойства этой заметки доступны только для чтения.",
            ),
            "noteWithoutId" => (
                "This note has no amby-id. Open it in Amby to style or rename its properties.",
                "У заметки нет amby-id. Откройте её в Amby, чтобы менять оформление или имена свойств.",
            ),
            "propertyRejected" => (
                "Amby could not apply this property change.",
                "Amby не удалось применить это изменение свойства.",
            ),
            "trashUnavailable" => (
                "The system trash is unavailable. Nothing was deleted. Use amby archive instead.",
                "Системная корзина недоступна. Ничего не удалено. Используйте amby archive.",
            ),
            "tooManyNotes" => (
                "The filter finds more than 200 notes. Narrow it.",
                "Фильтр находит больше 200 заметок. Сузьте его.",
            ),
            "notAnAttachment" => (
                "A note is not an attachment. Read it with amby cat.",
                "Заметка не является вложением. Прочитайте её командой amby cat.",
            ),
            "attachmentTooLarge" => (
                "The file is larger than the attachment limit.",
                "Файл больше допустимого размера вложения.",
            ),
            "operationIdReused" => (
                "This operation ID was used for a different request. Use a fresh ID.",
                "Этот ID операции уже использован для другого запроса. Укажите новый ID.",
            ),
            "rolledBack" => (
                "The operation failed and its changes were rolled back.",
                "Операция завершилась ошибкой, её изменения отменены.",
            ),
            "textNotConfigured" => (
                "This story has no text database configured.",
                "У этой истории не настроена база текстовых страниц.",
            ),
            "moduleDisabled" => (
                "This module is turned off in the workspace. Turn it on in Amby: Settings → Modules.",
                "Этот модуль отключён в рабочем пространстве. Включите его в Amby: Настройки → Модули.",
            ),
            _ => ("The request failed.", "Не удалось выполнить запрос."),
        };
        if ru {
            russian
        } else {
            english
        }
    }
}

struct Output {
    data: Value,
    text: String,
    /// Non-zero when the command ran but some of its items failed.
    exit: u8,
    /// Bytes written instead of `text` (an attachment that is not text), unless `--json`.
    raw: Option<Vec<u8>>,
}

impl Output {
    fn new(data: Value, text: String) -> Self {
        Self {
            data,
            text,
            exit: 0,
            raw: None,
        }
    }
}

fn relative(root: &Path, path: &str) -> Result<String, &'static str> {
    let path = Path::new(path)
        .strip_prefix(root)
        .map_err(|_| "accessDenied")?;
    Ok(normalize_rel_path(path))
}

fn note_json(root: &Path, note: &IndexedNote) -> Result<Value, &'static str> {
    Ok(json!({ "id": note.id, "title": note.title, "path": relative(root, &note.path)? }))
}

fn choose_note(vault: &ReadVault, reference: &str) -> Result<IndexedNote, Error> {
    let notes = vault.notes()?;
    let root = vault.root();
    let target = reference.replace('\\', "/");
    // A relative path disambiguates a title or duplicated frontmatter ID.
    if let Some(note) = notes
        .iter()
        .find(|note| relative(root, &note.path).is_ok_and(|path| path == target))
    {
        return Ok(note.clone());
    }
    // The same path without its `.md` (an exact path always wins, above).
    let with_extension = format!("{target}.md");
    if let Some(note) = notes
        .iter()
        .find(|note| relative(root, &note.path).is_ok_and(|path| path == with_extension))
    {
        return Ok(note.clone());
    }
    if target.contains('/') || target.starts_with('.') {
        // Preserve an exact visible title containing '/' when present, but
        // reject path-like input naming a service or escaping the vault.
        if !notes.iter().any(|note| note.title == reference) {
            visible_note(root, &target)?;
        }
    }
    let duplicate_prefix = format!("{CONFLICT_PREFIX}{reference}:");
    let mut matches = notes.into_iter().filter(|note| {
        note.id == reference
            || note.id.starts_with(&duplicate_prefix)
            || note.title.to_lowercase() == reference.to_lowercase()
    });
    let first = matches.next().ok_or("notFound")?;
    if let Some(second) = matches.next() {
        let candidates = [first, second]
            .into_iter()
            .chain(matches)
            .map(|note| relative(root, &note.path))
            .collect::<Result<_, _>>()?;
        return Err(Error {
            candidates,
            ..Error::from("ambiguousNote")
        });
    }
    Ok(first)
}

fn selected_root(options: &Options) -> Result<std::path::PathBuf, &'static str> {
    let workspaces = config::workspaces();
    config::vault_path(&config::selected(options, &workspaces).ok_or("vaultRequired")?)
}

fn vault_list(options: &Options) -> Output {
    let workspaces = config::workspaces();
    let selected = config::selected(options, &workspaces);
    let mut paths: Vec<_> = workspaces
        .recent
        .into_iter()
        .filter(|record| !record.detached)
        .map(|record| record.path)
        .chain(workspaces.last_opened)
        .chain(selected.clone())
        .collect();
    paths.sort();
    paths.dedup();
    let text = paths
        .iter()
        .map(|path| {
            format!(
                "{}{}\n",
                if selected.as_ref() == Some(path) {
                    "* "
                } else {
                    "  "
                },
                path.display()
            )
        })
        .collect();
    Output::new(json!({ "vaults": paths, "selected": selected }), text)
}

fn run(mut command: Command, options: &mut Options, ru: bool) -> Result<Output, Error> {
    use Command::*;
    if let View(reference) = &command {
        if reference == "-" {
            return read_stdin_note();
        }
        let path = Path::new(reference);
        if path.is_absolute() && options.vault.is_none() {
            return read_absolute_note(path);
        }
    }
    let root = match command {
        Version => {
            return Ok(Output::new(
                json!({ "version": VERSION }),
                format!("amby {VERSION}\n"),
            ))
        }
        Completions(shell) => {
            let script = completions::generate(shell);
            return Ok(Output::new(
                json!({ "shell": shell.name(), "script": script }),
                script,
            ));
        }
        VaultList => return Ok(vault_list(options)),
        VaultCurrent => {
            let root = config::display_path(&selected_root(options)?);
            let path = root.to_string_lossy();
            let text = if io::stdout().is_terminal() {
                format!("{}\n", terminal_field::sanitize_terminal_field(&path))
            } else {
                format!("{path}\n")
            };
            return Ok(Output::new(json!({ "vault": root }), text));
        }
        Doctor => return doctor::run(options, ru),
        VaultUse(path) => {
            let root = config::vault_path(&path)?;
            config::remember(&root)?;
            let root = config::display_path(&root);
            return Ok(Output::new(
                json!({ "vault": root }),
                format!("{}\n", root.display()),
            ));
        }
        Help(_) | Mcp => return Err("usage".into()),
        _ => selected_root(options)?,
    };
    vault_path::translate(&root, &mut command)?;
    if let Some(folder) = &mut options.folder {
        vault_path::translate_path(&root, folder, "")?;
    }
    if let Db(command) = command {
        return db::run(&root, command, options, ru);
    }
    if let Modules(command) = command {
        return modules::run(&root, command, options, ru);
    }
    if let Workshop(command) = command {
        return workshop::run(&root, command, options, ru);
    }
    if let History(command) = command {
        return history::run(&root, command, options, ru);
    }
    if let List(folder) = command {
        let folder = folder.replace('\\', "/");
        let entries = list_visible(&root, &folder)?;
        let text = entries
            .iter()
            .map(|(name, is_dir)| {
                format!("{}{}\n", stdout_field(name), if *is_dir { "/" } else { "" })
            })
            .collect();
        let entries: Vec<_> = entries.into_iter().map(|(name, is_dir)| {
            json!({ "name": name, "kind": if is_dir { "folder" } else { "note" } })
        }).collect();
        return Ok(Output::new(
            json!({ "path": folder, "entries": entries }),
            text,
        ));
    }
    if let Edit { kind, note } = command {
        let path = if kind == EditKind::New || visible_note(&root, &note.replace('\\', "/")).is_ok()
        {
            note
        } else {
            let vault = ReadVault::open(&root)?;
            relative(&root, &choose_note(&vault, &note)?.path)?
        };
        let result = match &options.template {
            Some(template) => {
                daily::new_from_template(&root, None, &path, template, options.dry_run, false)?
            }
            None => {
                let content = edit::read_input(options.file.as_deref())?;
                edit::execute(&root, None, kind, &path, &content, options.dry_run, false)?
            }
        };
        let text = result
            .diff
            .clone()
            .unwrap_or_else(|| format!("{}\n", stdout_field(&result.path)));
        return Ok(Output::new(json!(result), text));
    }
    if let InteractiveEdit(note) = command {
        let path = if visible_note(&root, &note.replace('\\', "/")).is_ok() {
            note
        } else {
            let vault = ReadVault::open(&root)?;
            relative(&root, &choose_note(&vault, &note)?.path)?
        };
        let result = edit::interactive(&root, &path, options.dry_run)?;
        let text = result
            .diff
            .clone()
            .unwrap_or_else(|| format!("{}\n", stdout_field(&result.path)));
        return Ok(Output::new(json!(result), text));
    }
    if let Section { note, heading } = &command {
        if options.edits_section() {
            return run_section_edit(&root, note, heading, options);
        }
    }
    if let Patch(note) = command {
        let path = if visible_note(&root, &note.replace('\\', "/")).is_ok() {
            note
        } else {
            let vault = ReadVault::open(&root)?;
            relative(&root, &choose_note(&vault, &note)?.path)?
        };
        let old = options.old.as_deref().ok_or("usage")?;
        let new_text = match &options.new {
            Some(text) => text.clone(),
            None => edit::read_input(options.file.as_deref())?,
        };
        let (result, replacements) =
            edit::patch(&root, &path, old, &new_text, options.all, options.dry_run)?;
        let mut data = json!(result);
        data["replacements"] = json!(replacements);
        let text = result
            .diff
            .clone()
            .unwrap_or_else(|| format!("{}\n", stdout_field(&result.path)));
        return Ok(Output::new(data, text));
    }
    if let Delete(path) = &command {
        let request = Mutation::Delete { path: path.clone() };
        let result = if options.dry_run {
            vault_tools::preview(&root, "", &request).map_err(Error::from)?
        } else {
            mcp_tools::execute(&root, "", request).map_err(|code| Error::from(known_code(&code)))?
        };
        let mut text = format!(
            "{}\n",
            stdout_field(result["path"].as_str().unwrap_or_default())
        );
        for path in result["affectedPaths"].as_array().into_iter().flatten() {
            text.push_str(&format!(
                "  {}\n",
                stdout_field(path.as_str().unwrap_or_default())
            ));
        }
        return Ok(Output::new(result, text));
    }
    if let Prop(property) = command {
        return run_prop(&root, property, options);
    }
    if let Templates = command {
        let listing = daily::list(&root)?;
        let text = listing["templates"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|template| {
                format!(
                    "{}\n",
                    stdout_field(template["name"].as_str().unwrap_or_default())
                )
            })
            .collect();
        return Ok(Output::new(listing, text));
    }
    if let Daily { append } = command {
        let moment = match &options.date {
            Some(date) => daily::Moment::on(date).ok_or("usage")?,
            None => daily::Moment::now(),
        };
        let text = if append {
            Some(edit::read_input(options.file.as_deref())?)
        } else {
            None
        };
        let request = daily::Daily {
            moment,
            folder: options.folder.as_deref(),
            template: options.template.as_deref(),
            append: text.as_deref(),
            dry_run: options.dry_run,
        };
        let result = daily::daily(&root, None, request, false)?;
        let text = result["diff"].as_str().map_or_else(
            || {
                format!(
                    "{}\n",
                    stdout_field(result["path"].as_str().unwrap_or_default())
                )
            },
            str::to_owned,
        );
        return Ok(Output::new(result, text));
    }
    if let Bulk(op) = command {
        return run_bulk(&root, op, options);
    }
    if let Attach { note, file } = &command {
        let vault = ReadVault::open(&root)?;
        let path = if visible_note(&root, &note.replace('\\', "/")).is_ok() {
            note.replace('\\', "/")
        } else {
            relative(&root, &choose_note(&vault, note)?.path)?
        };
        drop(vault);
        let name = match &options.name {
            Some(name) => name.clone(),
            None => file
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .ok_or("invalidArguments")?,
        };
        let result = mcp_tools::attach(
            &root,
            &root,
            &path,
            &name,
            vault_tools::attachments::Source::File(file),
            !options.no_link,
            false,
        )?;
        let text = format!(
            "{}\n",
            stdout_field(result["path"].as_str().unwrap_or_default())
        );
        return Ok(Output::new(result, text));
    }
    let operation = match &command {
        Rename { path, name } => Operation::Rename { path, name },
        Move { path, folder } => Operation::Move { path, folder },
        Archive(path) => Operation::Archive { path },
        Restore(path) => Operation::Restore { path },
        ArchiveList => {
            let entries = structural::archive_list(&root)?;
            let text = entries
                .iter()
                .map(|entry| format!("{}\n", stdout_field(&entry.id)))
                .collect();
            return Ok(Output::new(json!({ "entries": entries }), text));
        }
        Recover => {
            let recovered = recover_vault(&root)?;
            let text = match (ru, recovered) {
                (true, true) => "Операция восстановлена.\n",
                (false, true) => "Operation recovered.\n",
                (true, false) => "Проверка журналов завершена.\n",
                (false, false) => "Journal check completed.\n",
            };
            return Ok(Output::new(json!({ "recovered": recovered }), text.into()));
        }
        _ => return run_read(command, &ReadVault::open(&root)?, options),
    };
    let result = busy::run::<_, Error>(
        || structural::execute(&root, operation, options.dry_run),
        || match request_desktop(&root, operation.into())? {
            Payload::Mutation(outcome) => Ok(outcome),
            _ => Err("desktopRequestInterrupted".into()),
        },
        false,
    )?;
    // An archived item is named by its path inside the archive: say where it really is.
    let (from, to) = match &command {
        Archive(_) => (
            result.source.clone(),
            format!(".amby/archive/{}", result.destination),
        ),
        Restore(_) => (
            format!(".amby/archive/{}", result.source),
            result.destination.clone(),
        ),
        _ => (result.source.clone(), result.destination.clone()),
    };
    let mut text = format!("{} → {}\n", stdout_field(&from), stdout_field(&to));
    text.extend(
        result
            .rewritten_paths
            .iter()
            .map(|path| format!("  {}\n", stdout_field(path))),
    );
    Ok(Output::new(json!(result), text))
}

/// The vault-relative path of the note a command names: a path with or without `.md`, a title or
/// an ID.
fn note_path(root: &Path, note: &str) -> Result<String, Error> {
    let note = note.replace('\\', "/");
    if visible_note(root, &note).is_ok() {
        return Ok(note);
    }
    Ok(relative(
        root,
        &choose_note(&ReadVault::open(root)?, &note)?.path,
    )?)
}

/// `amby section NOTE HEADING` with `--append`, `--replace`, `--check` or `--uncheck`.
fn run_section_edit(
    root: &Path,
    note: &str,
    heading: &str,
    options: &Options,
) -> Result<Output, Error> {
    use amby_core::note_section_edit::SectionEdit;
    let path = note_path(root, note)?;
    // The text is the value, or `-` for `--file` or stdin.
    let text = match options.append.as_deref().or(options.replace.as_deref()) {
        Some("-") => edit::read_input(options.file.as_deref())?,
        Some(text) => text.to_owned(),
        None => String::new(),
    };
    let section = if options.append.is_some() {
        SectionEdit::Append(&text)
    } else if options.replace.is_some() {
        SectionEdit::Replace(&text)
    } else {
        SectionEdit::Items {
            check: &options.check,
            uncheck: &options.uncheck,
        }
    };
    let edit = amby_core::note_edit::Edit::prepare_section(
        root,
        &path,
        None,
        heading,
        options.occurrence,
        &section,
    )?;
    let result = edit::finish(&edit, root, None, options.dry_run, false)?;
    let text = result
        .diff
        .clone()
        .unwrap_or_else(|| format!("{}\n", stdout_field(&result.path)));
    Ok(Output::new(json!(result), text))
}

fn read_absolute_note(path: &Path) -> Result<Output, Error> {
    use amby_core::vault::scan::is_markdown;

    if !is_markdown(path) {
        return Err("notFound".into());
    }
    let canonical = path.canonicalize().map_err(|error| match error.kind() {
        io::ErrorKind::NotFound => "notFound",
        io::ErrorKind::PermissionDenied => "accessDenied",
        _ => "unavailable",
    })?;
    if !canonical.is_file() || !is_markdown(&canonical) {
        return Err("notFound".into());
    }
    let content = fs::read_to_string(canonical).map_err(|_| "unavailable")?;
    let note = amby_core::frontmatter::parse_markdown(&content);
    let title = note.display_title.as_deref().unwrap_or_else(|| {
        path.file_stem()
            .and_then(|stem| stem.to_str())
            .unwrap_or_default()
    });
    Ok(Output::new(
        json!({ "note": { "id": note.note_id(), "title": title, "path": path }, "content": content }),
        content,
    ))
}

fn read_stdin_note() -> Result<Output, Error> {
    let content = edit::read_input(None)?;
    let note = amby_core::frontmatter::parse_markdown(&content);
    let title = note
        .display_title
        .clone()
        .unwrap_or_else(|| amby_core::vault::scan::title_for(Path::new(""), &note.body));
    Ok(Output::new(
        json!({ "note": { "id": note.note_id(), "title": title, "path": "-" }, "content": content }),
        content,
    ))
}

/// Finishes an interrupted structural operation: under the vault's lease, or by asking the
/// desktop that holds it. The one implementation of `amby recover` and of `recover_operations`.
fn recover_vault(root: &Path) -> Result<bool, Error> {
    busy::run::<_, Error>(
        || structural::recover(root),
        || match request_desktop(root, Action::Recover)? {
            Payload::Recovery(recovered) => Ok(recovered),
            _ => Err("desktopRequestInterrupted".into()),
        },
        false,
    )
}

fn request_desktop(root: &Path, action: Action) -> Result<Payload, Error> {
    let profile = config::app_data()?;
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|_| "unavailable")?;
    let request = Request {
        version: cli_ipc::VERSION,
        vault: root.to_owned(),
        action,
    };
    runtime
        .block_on(cli_ipc::dispatch(&profile, request))
        .map_err(|code| {
            match code.as_str() {
                "invalidArguments" => "invalidArguments",
                "accessDenied" => "accessDenied",
                "notFound" => "notFound",
                "mutationConflict" => "mutationConflict",
                "operationTooLarge" => "operationTooLarge",
                "recoveryRequired" => "recoveryRequired",
                "presetMigrationRequired" => "presetMigrationRequired",
                "moduleSettingsUnavailable" => "moduleSettingsUnavailable",
                "unknownModule" => "unknownModule",
                "vaultBusy" => "vaultBusy",
                "vaultNotActive" => "vaultNotActive",
                "desktopProtocolVersion" => "desktopProtocolVersion",
                "desktopRequestInterrupted" => "desktopRequestInterrupted",
                _ => "unavailable",
            }
            .into()
        })
}

fn run_read(command: Command, vault: &ReadVault, options: &Options) -> Result<Output, Error> {
    let root = vault.root();
    let filter = search_filter(
        match &command {
            Command::Search(query) => query.clone(),
            _ => None,
        },
        options,
    );
    match command {
        Command::Cat(reference) | Command::View(reference) => {
            let note = choose_note(vault, &reference)?;
            let path = relative(root, &note.path)?;
            let content =
                fs::read_to_string(visible_note(root, &path)?).map_err(|_| "unavailable")?;
            Ok(Output::new(
                json!({ "note": note_json(root, &note)?, "content": content }),
                content,
            ))
        }
        Command::Outline(reference) => {
            let note = choose_note(vault, &reference)?;
            let path = relative(root, &note.path)?;
            let outline = amby_core::note_outline::outline(root, &path)?;
            let text = outline["headings"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|heading| {
                    let line = heading["line"].as_u64().unwrap_or(0);
                    let level = heading["level"].as_u64().unwrap_or(1) as usize;
                    let title = heading["text"].as_str().unwrap_or_default();
                    let hashes = "#".repeat(level);
                    if title.is_empty() {
                        format!("{line}\t{hashes}\n")
                    } else {
                        format!("{line}\t{hashes} {}\n", stdout_field(title))
                    }
                })
                .collect::<String>();
            // Say so on a terminal; scripts keep getting empty output.
            let text = if text.is_empty() && terminal_field::stdout_is_terminal() {
                let ru = language::resolve(options.lang.as_deref()).is_russian();
                (if ru {
                    "Заголовков нет.\n"
                } else {
                    "No headings.\n"
                })
                .to_owned()
            } else {
                text
            };
            Ok(Output::new(outline, text))
        }
        Command::Section { note, heading } => {
            let note = choose_note(vault, &note)?;
            let path = relative(root, &note.path)?;
            let section =
                amby_core::note_outline::section(root, &path, &heading, options.occurrence)?;
            let text = section["content"].as_str().unwrap_or_default().to_owned();
            Ok(Output::new(section, text))
        }
        Command::Orphans | Command::Unresolved => {
            let limit = options.limit.unwrap_or(1000);
            let listing = if matches!(command, Command::Orphans) {
                vault.orphans(&filter.folder, limit)?
            } else {
                vault.unresolved(&filter.folder, limit)?
            };
            let text = if matches!(command, Command::Orphans) {
                listing["notes"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|note| {
                        format!(
                            "{}\n",
                            stdout_field(note["path"].as_str().unwrap_or_default())
                        )
                    })
                    .collect()
            } else {
                listing["links"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|link| {
                        format!(
                            "{}\t[[{}]]\n",
                            stdout_field(link["source"].as_str().unwrap_or_default()),
                            stdout_field(link["target"].as_str().unwrap_or_default())
                        )
                    })
                    .collect()
            };
            Ok(Output::new(listing, text))
        }
        Command::Info(reference) => {
            let note = choose_note(vault, &reference)?;
            let info = vault.info(&note)?;
            let text = format!(
                "{}\nid\t{}\nsize\t{}\nwords\t{}\ntags\t{}\nlinks\t{} out, {} in, {} unresolved\nproperties\t{}\nattachments\t{} ({} missing)\n",
                stdout_field(info["path"].as_str().unwrap_or_default()),
                info["noteId"].as_str().unwrap_or("-"),
                info["size"],
                info["words"],
                info["tags"].as_array().into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>().join(", "),
                info["links"]["outgoing"],
                info["links"]["incoming"],
                info["links"]["unresolved"],
                info["properties"],
                info["attachments"]["count"],
                info["attachments"]["missing"],
            );
            Ok(Output::new(info, text))
        }
        Command::AttachmentRead(path) => {
            let read = vault_tools::attachments::read(root, &path)?;
            let data = json!({
                "path": read.path, "mimeType": read.mime_type, "size": read.size, "kind": read.kind,
                "data": base64::engine::general_purpose::STANDARD.encode(&read.bytes)
            });
            // Text is shown as text. Another file is written as it is where it cannot hurt a
            // terminal (a file, a pipe, `--raw`) and described where it could.
            let text = std::str::from_utf8(&read.bytes)
                .ok()
                .filter(|text| !read.image && !text.contains('\0'))
                .map(str::to_owned);
            if let Some(text) = text {
                return Ok(Output::new(data, text));
            }
            let output = if options.raw || !terminal_field::stdout_is_terminal() {
                let mut output = Output::new(data, String::new());
                output.raw = Some(read.bytes);
                output
            } else {
                let text = format!(
                    "{}\t{}\t{}\t{}\n",
                    stdout_field(&read.path),
                    read.mime_type,
                    read.size,
                    read.kind
                );
                Output::new(data, text)
            };
            Ok(output)
        }
        Command::Attachments(reference) => {
            let note = choose_note(vault, &reference)?;
            let path = relative(root, &note.path)?;
            let file = visible_note(root, &path)?;
            let content = fs::read_to_string(&file).map_err(|_| "invalidEncoding")?;
            let attachments = vault_tools::attachments::list(root, &file, &content);
            let text = attachments
                .iter()
                .map(|item| {
                    format!(
                        "{}\t{}{}\n",
                        stdout_field(&item.path),
                        item.kind,
                        if item.exists { "" } else { "\tmissing" }
                    )
                })
                .collect();
            Ok(Output::new(
                json!({ "note": path, "attachments": attachments }),
                text,
            ))
        }
        Command::Search(_) => {
            let mut text = String::new();
            let mut results = Vec::new();
            for hit in vault.find(&filter)? {
                let path = relative(root, &hit.note.path)?;
                text.push_str(&format!(
                    "{}\t{}\n",
                    stdout_field(&path),
                    stdout_field(&hit.note.title)
                ));
                results.push(
                    json!({ "path": path, "title": hit.note.title, "id": hit.note.id,
                    "snippet": hit.snippet, "score": hit.score, "matchType": hit.match_type }),
                );
            }
            Ok(Output::new(json!({ "results": results }), text))
        }
        Command::Links { note, incoming } => {
            let note = choose_note(vault, &note)?;
            let mut text = String::new();
            let mut results = Vec::new();
            for link in vault.links(&note.id, incoming)? {
                let path = link
                    .other
                    .as_ref()
                    .map(|note| relative(root, &note.path))
                    .transpose()?;
                text.push_str(&format!(
                    "{}\n",
                    stdout_field(path.as_deref().unwrap_or(&link.target))
                ));
                results.push(json!({ "path": path, "id": link.other.as_ref().map(|note| &note.id),
                    "title": link.other.as_ref().map(|note| &note.title), "target": link.target, "label": link.label }));
            }
            Ok(Output::new(
                json!({ "note": note_json(root, &note)?, "links": results }),
                text,
            ))
        }
        Command::Tags => {
            let tags = vault.tags()?;
            let text = tags
                .iter()
                .map(|entry| format!("#{}\t{}\n", stdout_field(&entry.tag), entry.notes.len()))
                .collect();
            let tags = tags
                .into_iter()
                .map(|entry| {
                    let notes = entry
                        .notes
                        .iter()
                        .map(|note| note_json(root, note))
                        .collect::<Result<Vec<_>, _>>()?;
                    Ok(json!({ "tag": entry.tag, "count": notes.len(), "notes": notes }))
                })
                .collect::<Result<Vec<_>, &'static str>>()?;
            Ok(Output::new(json!({ "tags": tags }), text))
        }
        Command::Open(reference) => {
            let note = choose_note(vault, &reference)?;
            let path = relative(root, &note.path)?;
            visible_note(root, &path)?;
            launch::open(root, &path)?;
            Ok(Output::new(
                json!({ "note": note_json(root, &note)?, "requested": true }),
                format!("{path}\n"),
            ))
        }
        _ => Err("usage".into()),
    }
}

/// The stable code for an error returned by the desktop or a shared operation.
fn known_code(code: &str) -> &'static str {
    const CODES: &[&str] = &[
        "invalidArguments",
        "accessDenied",
        "outsideWriteScope",
        "notFound",
        "alreadyExists",
        "mutationConflict",
        "operationTooLarge",
        "recoveryRequired",
        "vaultBusy",
        "vaultNotActive",
        "desktopProtocolVersion",
        "desktopRequestInterrupted",
        "revisionConflict",
        "unknownOption",
        "invalidValue",
        "unsupportedProperty",
        "locked",
        "readOnly",
        "invalidEncoding",
        "invalidFrontmatter",
        "historyFailed",
        "propertyNotFound",
        "ambiguousProperty",
        "propertiesNotMigrated",
        "propertiesFormatNewer",
        "propertiesReadOnly",
        "noteWithoutId",
        "propertyRejected",
        "trashUnavailable",
        "moduleDisabled",
        "appDataUnavailable",
        "ambiguousNote",
        "ambiguousDatabase",
        "invalidGroup",
        "valueChanged",
        "rowExists",
        "unknownTemplate",
        "ambiguousTemplate",
        "repeatedProperty",
        "relationValue",
        "invalidAssignment",
        "unsupportedFilter",
        "invalidSortField",
        "tooManyRelationTargets",
        "invalidRelation",
        "invalidDatabase",
        "operationIdReused",
        "rolledBack",
        "textNotConfigured",
        "unreadableValue",
        "unwritableProperty",
        "statusRequired",
        "propertyExists",
        "optionExists",
        "optionNameInUse",
        "invalidTitle",
        "itemNotFound",
        "tooManyNotes",
    ];
    CODES
        .iter()
        .find(|known| **known == code)
        .copied()
        .unwrap_or("unavailable")
}

fn properties_text(listing: &Value) -> String {
    listing["properties"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|property| {
            let value = match property["items"].as_array() {
                Some(items) if !items.is_empty() => items
                    .iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
                    .join(", "),
                _ => property["value"].as_str().unwrap_or_default().to_owned(),
            };
            format!(
                "{}\t{}\t{}\n",
                stdout_field(property["name"].as_str().unwrap_or_default()),
                property["type"].as_str().unwrap_or_default(),
                stdout_field(&value)
            )
        })
        .collect()
}

fn run_prop(root: &Path, property: args::Prop, options: &Options) -> Result<Output, Error> {
    use args::Prop;
    let vault = ReadVault::open(root)?;
    let note = match &property {
        Prop::List(note)
        | Prop::Set { note, .. }
        | Prop::Style { note, .. }
        | Prop::Rename { note, .. }
        | Prop::Delete { note, .. }
        | Prop::Order { note, .. } => note,
    };
    let path = if visible_note(root, &note.replace('\\', "/")).is_ok() {
        note.replace('\\', "/")
    } else {
        relative(root, &choose_note(&vault, note)?.path)?
    };
    let request = match property {
        Prop::List(_) => {
            let listing = vault.properties(&path)?;
            let text = properties_text(&listing);
            return Ok(Output::new(listing, text));
        }
        Prop::Set { name, values, .. } => {
            let value = match values.as_slice() {
                [] => Value::Null,
                [one] => Value::String(one.clone()),
                many => json!(many),
            };
            Mutation::SetProperty(properties::SetProperty {
                path,
                name,
                value,
                property_type: options.property_type.clone(),
            })
        }
        Prop::Style { name, .. } => {
            let settings = options
                .settings
                .as_deref()
                .map(serde_json::from_str::<Value>)
                .transpose()
                .map_err(|_| "invalidArguments")?;
            Mutation::SetPropertyAppearance(properties::PropertyAppearance {
                path,
                name,
                property_type: options.property_type.clone(),
                icon: options.icon.clone(),
                settings,
            })
        }
        Prop::Rename { name, new_name, .. } => Mutation::RenameProperty {
            path,
            name,
            new_name,
        },
        Prop::Delete { name, .. } => Mutation::DeleteProperty { path, name },
        Prop::Order { names, .. } => Mutation::ReorderProperties { path, names },
    };
    drop(vault);
    let listing = mcp_tools::execute_explained(root, "", request).map_err(|failure| {
        let (code, detail) = failure.into_parts();
        Error {
            detail,
            ..Error::from(known_code(&code))
        }
    })?;
    let text = properties_text(&listing);
    Ok(Output::new(listing, text))
}

fn search_filter(query: Option<String>, options: &Options) -> NoteFilter {
    NoteFilter {
        query,
        tags: options.tags.clone(),
        properties: options
            .properties
            .iter()
            .map(|condition| match condition.split_once('=') {
                Some((name, value)) => PropertyFilter {
                    name: name.to_owned(),
                    value: Some(value.to_owned()),
                },
                None => PropertyFilter {
                    name: condition.clone(),
                    value: None,
                },
            })
            .collect(),
        folder: options
            .folder
            .as_deref()
            .unwrap_or_default()
            .replace('\\', "/")
            .trim_matches('/')
            .to_owned(),
        limit: options.limit.unwrap_or(50),
    }
}

fn run_bulk(root: &Path, op: args::Bulk, options: &Options) -> Result<Output, Error> {
    let op = match op {
        args::Bulk::Set { name, values } => mcp_tools::BulkOp::Set {
            name,
            value: match values.as_slice() {
                [] => Value::Null,
                [one] => Value::String(one.clone()),
                many => json!(many),
            },
            property_type: options.property_type.clone(),
        },
        args::Bulk::Move { folder } => mcp_tools::BulkOp::Move {
            folder: folder.replace('\\', "/").trim_matches('/').to_owned(),
        },
    };
    let filter = search_filter(options.query.clone(), options);
    let result = mcp_tools::bulk(root, "", filter, &op, options.dry_run)
        .map_err(|code| Error::from(known_code(&code)))?;
    let mut text = String::new();
    for note in result["notes"].as_array().into_iter().flatten() {
        let path = stdout_field(note["path"].as_str().unwrap_or_default()).to_string();
        match note["error"].as_str() {
            Some(error) => text.push_str(&format!("{path}\t{error}\n")),
            None => text.push_str(&format!("{path}\n")),
        }
    }
    let failed = result["failed"].as_u64().unwrap_or(0);
    let mut output = Output::new(result, text);
    if failed > 0 {
        output.exit = 8;
    }
    Ok(output)
}

/// What a refusal leaves to choose from, for a person: the options, the properties, the
/// templates, the candidates, the current value or the existing row.
fn print_detail(err: &mut impl Write, error: &Error, ru: bool) {
    let list = |key: &str| -> Option<String> {
        let items = error.detail.get(key)?.as_array()?;
        let names: Vec<_> = items.iter().filter_map(Value::as_str).collect();
        (!names.is_empty()).then(|| stderr_field(&names.join(", ")))
    };
    let property = error.detail.get("property").and_then(Value::as_str);
    if let Some(names) = list("options") {
        let _ = writeln!(
            err,
            "  {}: {names}",
            stderr_field(property.unwrap_or_default())
        );
    }
    if let Some(characters) = list("characters") {
        let _ = writeln!(
            err,
            "  {}: {characters}",
            if ru {
                "Недопустимые символы"
            } else {
                "Not allowed"
            }
        );
    }
    if let Some(names) = list("properties") {
        let _ = writeln!(
            err,
            "  {}: {names}",
            if ru { "Свойства" } else { "Properties" }
        );
    }
    if let Some(names) = list("templates") {
        let _ = writeln!(
            err,
            "  {}: {names}",
            if ru { "Шаблоны" } else { "Templates" }
        );
    }
    if let Some(current) = error.detail.get("current") {
        let shown = match current {
            Value::Null => (if ru { "(пусто)" } else { "(empty)" }).to_owned(),
            Value::Array(items) => items
                .iter()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join(", "),
            Value::String(text) => text.clone(),
            other => other.to_string(),
        };
        let _ = writeln!(
            err,
            "  {} {}: {}",
            stderr_field(property.unwrap_or_default()),
            if ru { "сейчас" } else { "is now" },
            stderr_field(&shown)
        );
    }
    if let Some(existing) = error.detail.get("existing") {
        let field = |key: &str| stderr_field(existing[key].as_str().unwrap_or_default());
        let _ = writeln!(err, "  {}  {}", field("handle"), field("path"));
    }
    if error.detail.get("options").is_none() && error.detail.get("current").is_none() {
        if let Some(property) = property {
            let _ = writeln!(err, "  {}", stderr_field(property));
        }
    }
    if busy::older_desktop_suspected() {
        let _ = writeln!(
            err,
            "  {}",
            if ru {
                "Открытый Amby, возможно, старше этой команды: обновите или перезапустите его."
            } else {
                "The open Amby may be older than this command; update or restart it."
            }
        );
    }
    if let Some(hint) = error.detail.get("hint").and_then(Value::as_str) {
        let _ = writeln!(err, "  {hint}");
    }
    if let Some(argument) = error.detail.get("argument").and_then(Value::as_str) {
        let _ = writeln!(err, "  {}", stderr_field(argument));
    }
    let candidates = error.detail.get("candidates").and_then(Value::as_array);
    for path in error
        .candidates
        .iter()
        .map(String::as_str)
        .chain(candidates.into_iter().flatten().filter_map(Value::as_str))
    {
        let _ = writeln!(err, "  {}", stderr_field(path));
    }
}

/// Commands whose terminal text may be lined up in columns. Commands that print
/// note text, a guide or a script verbatim keep their exact bytes.
fn aligns_tab_columns(command: &Command) -> bool {
    !matches!(
        command,
        Command::Cat(_)
            | Command::Section { .. }
            | Command::History(args::History::Show { .. })
            | Command::Db(args::Db::Cat { .. } | args::Db::Guide(_))
            | Command::Completions(_)
            | Command::Help(_)
            | Command::Mcp
    )
}

fn write_json(out: &mut impl Write, value: Value) -> io::Result<()> {
    serde_json::to_writer(&mut *out, &value)?;
    out.write_all(b"\n")
}

fn main() -> ExitCode {
    let (mut options, command) = args::parse(env::args_os().skip(1));
    let ru = language::resolve(options.lang.as_deref()).is_russian();
    let parse_message = command.as_ref().err().and_then(|error| error.message(ru));
    let help_terminal = (matches!(&command, Ok(Command::Help(_)))
        && !options.json
        && io::stdout().is_terminal()
        && env::var_os("NO_COLOR").is_none_or(|value| value.is_empty())
        && env::var_os("TERM").is_none_or(|value| value != "dumb"))
    .then(terminal_markdown::TerminalColor::enable)
    .flatten();
    let is_mcp = matches!(command, Ok(Command::Mcp));
    let is_view = matches!(
        command,
        Ok(Command::View(_) | Command::Db(args::Db::View { .. }))
    );
    let table_kind = command
        .as_ref()
        .ok()
        .and_then(terminal_table::TableKind::for_command);
    let align_columns = command.as_ref().is_ok_and(aligns_tab_columns);
    let result = match command {
        Ok(Command::Mcp) => selected_root(&options)
            .map_err(Error::from)
            .and_then(|root| {
                mcp::serve(
                    root,
                    options.write_access.as_ref(),
                    io::stdin().lock(),
                    io::stdout(),
                )
                .map(|()| Output::new(Value::Null, String::new()))
                .map_err(Error::from)
            }),
        Ok(Command::Help(target)) => {
            let usage = help::render(target, ru, false);
            let text = if help_terminal.is_some() {
                help::render(target, ru, true)
            } else {
                usage.clone()
            };
            let mut data = json!({ "usage": usage });
            if let Some(target) = target {
                data["command"] = json!(target.path);
            }
            Ok(Output::new(data, text))
        }
        Ok(command) => run(command, &mut options, ru),
        Err(parse_error) => {
            let mut error = Error::from(parse_error.code());
            error.detail = parse_error.details();
            Err(error)
        }
    };
    let mut out = io::stdout().lock();
    match result {
        Ok(reply) => {
            let written = if options.json && !is_mcp {
                write_json(
                    &mut out,
                    json!({ "schemaVersion": 1, "ok": true, "data": reply.data }),
                )
            } else if let Some(raw) = &reply.raw {
                out.write_all(raw)
            } else if is_view {
                let tty_out =
                    out.is_terminal() && env::var_os("TERM").is_none_or(|value| value != "dumb");
                let interactive = tty_out && io::stdin().is_terminal() && !options.plain;
                let terminal = tty_out
                    .then(terminal_markdown::TerminalColor::enable)
                    .flatten();
                let color = terminal.is_some()
                    && env::var_os("NO_COLOR").is_none_or(|value| value.is_empty());
                let props_title =
                    options
                        .props
                        .then_some(if ru { "Свойства" } else { "Properties" });
                let rendered = terminal_markdown::render(&reply.text, color, props_title);
                if interactive {
                    let title = reply.data["note"]["title"].as_str().unwrap_or_default();
                    terminal_viewer::open(
                        &mut out,
                        title,
                        &rendered,
                        ru,
                        terminal.is_some(),
                        options.mouse,
                    )
                } else {
                    out.write_all(rendered.as_bytes())
                }
            } else if let Some(kind) = table_kind.filter(|_| out.is_terminal()) {
                let tty_color = env::var_os("TERM").is_none_or(|value| value != "dumb")
                    && env::var_os("NO_COLOR").is_none_or(|value| value.is_empty());
                let terminal = tty_color
                    .then(terminal_markdown::TerminalColor::enable)
                    .flatten();
                let rendered = terminal_table::render(
                    kind,
                    &reply.data,
                    terminal_table::terminal_width(),
                    terminal.is_some(),
                    ru,
                );
                out.write_all(rendered.as_bytes())
            } else {
                if align_columns && out.is_terminal() {
                    out.write_all(terminal_table::align_tab_columns(&reply.text).as_bytes())
                } else {
                    out.write_all(reply.text.as_bytes())
                }
            };
            if written.is_ok() {
                ExitCode::from(reply.exit)
            } else {
                ExitCode::FAILURE
            }
        }
        Err(error) => {
            if options.json && !is_mcp {
                let mut reply = json!({ "code": error.code, "candidates": error.candidates });
                for (key, value) in &error.detail {
                    reply[key] = value.clone();
                }
                if busy::older_desktop_suspected() {
                    reply["olderDesktop"] = json!(true);
                }
                let _ = write_json(
                    &mut out,
                    json!({ "schemaVersion": 1, "ok": false, "error": reply }),
                );
            } else {
                let mut err = io::stderr().lock();
                // The stable code follows the sentence, so what a guide or a script says about a code can be found.
                let message = parse_message
                    .as_deref()
                    .unwrap_or_else(|| error.message(ru));
                let _ = writeln!(err, "{message} [{}]", error.code);
                print_detail(&mut err, &error, ru);
            }
            ExitCode::from(error.exit_code())
        }
    }
}
