//! Command and option metadata shared by parser validation and help rendering.

use std::ffi::OsString;
use std::fmt::Write as _;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Arity {
    Switch,
    Once,
    Last,
    Many,
    OptionalInline,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Flag {
    Vault,
    Json,
    Help,
    Version,
    Lang,
    Props,
    Plain,
    Mouse,
    File,
    DryRun,
    WithDependents,
    AllowWrite,
    Tag,
    Property,
    Folder,
    Limit,
    Type,
    Icon,
    Settings,
    Query,
    Yes,
    Name,
    NoLink,
    Template,
    Date,
    Where,
    Sort,
    Set,
    Duplicate,
    If,
    Also,
    OnlyIf,
    Kind,
    Layout,
    Group,
    Occurrence,
    Old,
    New,
    All,
    Choice,
    Color,
    Append,
    Replace,
    Check,
    Uncheck,
    Raw,
    Single,
    OperationId,
    ExpectedRevision,
    WorkshopTags,
    LevelId,
    OrderKey,
    ParentNoteId,
    FormatId,
}

pub struct FlagSpec {
    pub id: Flag,
    pub name: &'static str,
    pub alias: Option<&'static str>,
    pub value: &'static str,
    pub arity: Arity,
    summary: (&'static str, &'static str),
}

impl FlagSpec {
    pub fn summary(&self, ru: bool) -> &'static str {
        localized(self.summary, ru)
    }
}

macro_rules! flag {
    ($id:ident, $name:literal, $alias:expr, $value:literal, $arity:ident, $en:literal, $ru:literal) => {
        FlagSpec {
            id: Flag::$id,
            name: $name,
            alias: $alias,
            value: $value,
            arity: Arity::$arity,
            summary: ($en, $ru),
        }
    };
}

#[rustfmt::skip]
pub const FLAGS: &[FlagSpec] = &[
    flag!(Vault, "--vault", None, "PATH", Last,
        "Select a vault folder (last occurrence wins).",
        "Выбирает папку хранилища (действует последнее значение)."),
    flag!(Json, "--json", None, "", Switch,
        "Print the versioned JSON reply.",
        "Выводит ответ в формате JSON с версией схемы."),
    flag!(Help, "--help", Some("-h"), "", Switch,
        "Show help for the selected command.",
        "Показывает справку выбранной команды."),
    flag!(Version, "--version", Some("-V"), "", Switch,
        "Print the CLI version.",
        "Выводит версию CLI."),
    flag!(Lang, "--lang", None, "en|ru", Once,
        "Choose the CLI language.",
        "Выбирает язык CLI."),
    flag!(Props, "--props", None, "", Switch,
        "Show frontmatter properties above the note.",
        "Показывает свойства из YAML-заголовка над заметкой."),
    flag!(Plain, "--plain", None, "", Switch,
        "Print the formatted note instead of opening the viewer.",
        "Выводит оформленную заметку без открытия просмотрщика."),
    flag!(Mouse, "--mouse", None, "", Switch,
        "Scroll the viewer with the mouse wheel (turns off text selection).",
        "Прокрутка колесом мыши в просмотрщике (выделение текста отключается)."),
    flag!(File, "--file", None, "PATH", Last,
        "Read UTF-8 input from the file (last occurrence wins).",
        "Читает данные UTF-8 из файла (действует последнее значение)."),
    flag!(WithDependents, "--with-dependents", None, "", Switch,
        "Disable enabled modules that depend on the selected modules.",
        "Выключает включённые модули, которые зависят от выбранных."),
    flag!(DryRun, "--dry-run", None, "", Switch,
        "Preview the operation without saving changes.",
        "Показывает результат операции без записи изменений."),
    flag!(AllowWrite, "--allow-write", None, "FOLDER", OptionalInline,
        "Enable MCP writes for the vault or one folder. Bare MCP is read-only.",
        "Разрешает запись через MCP в хранилище или папку. По умолчанию MCP доступен для чтения."),
    flag!(Tag, "--tag", None, "TAG", Many,
        "Require a tag or one of its nested tags.",
        "Требует указанный тег или вложенный тег."),
    flag!(Property, "--property", None, "NAME[=VALUE]", Many,
        "Require a property, optionally with a matching value.",
        "Требует указанное свойство с любым или заданным значением."),
    flag!(Folder, "--folder", None, "FOLDER", Once,
        "Use a folder inside the vault by relative or absolute path.",
        "Путь к папке внутри хранилища, относительный или абсолютный."),
    flag!(Limit, "--limit", None, "N", Once,
        "Return at most N results (1–1000).",
        "Возвращает до N результатов (1–1000)."),
    flag!(Type, "--type", None, "TYPE", Once,
        "Select the property type.",
        "Выбирает тип свойства."),
    flag!(Icon, "--icon", None, "ICON", Once,
        "Set the property icon.",
        "Задаёт значок свойства."),
    flag!(Settings, "--settings", None, "JSON", Once,
        "Set the property presentation settings.",
        "Задаёт настройки отображения свойства."),
    flag!(Query, "--query", None, "QUERY", Once,
        "Filter the notes by text.",
        "Оставляет заметки, подходящие по тексту."),
    flag!(Yes, "--yes", None, "", Switch,
        "Confirm a bulk edit.",
        "Подтверждает массовое изменение."),
    flag!(Name, "--name", None, "NAME", Once,
        "Set the name (for attachments, defaults to the input filename).",
        "Задаёт имя (для вложений по умолчанию имя исходного файла)."),
    flag!(NoLink, "--no-link", None, "", Switch,
        "Copy the attachment without adding a note link.",
        "Копирует вложение без ссылки в заметке."),
    flag!(Template, "--template", None, "NAME", Once,
        "Start from the named template.",
        "Создаёт заметку на основе указанного шаблона."),
    flag!(Date, "--date", None, "YYYY-MM-DD", Once,
        "Choose the day (default: local today).",
        "Выбирает дату (по умолчанию сегодня по местному времени)."),
    flag!(Where, "--where", None, "NAME=VALUE", Many,
        "Require equality or inequality (NAME!=VALUE).",
        "Фильтрует по равенству или неравенству (NAME!=VALUE)."),
    flag!(Sort, "--sort", None, "NAME[:desc]", Many,
        "Sort rows by this property or title (ascending by default).",
        "Сортирует по свойству или заголовку (по умолчанию по возрастанию)."),
    flag!(Set, "--set", None, "NAME=VALUE", Many,
        "Set a cell value when creating the row.",
        "Задаёт значение ячейки при создании строки."),
    flag!(Duplicate, "--duplicate", None, "", Switch,
        "Allow creating another row with the same title.",
        "Разрешает создать ещё одну строку с таким же заголовком."),
    flag!(If, "--if", None, "OLD", Many,
        "Require the cell to contain the given current value.",
        "Требует, чтобы ячейка содержала указанное текущее значение."),
    flag!(Also, "--also", None, "NAME=VALUE", Many,
        "Set another cell in the same operation.",
        "Изменяет ещё одну ячейку в той же операции."),
    flag!(OnlyIf, "--only-if", None, "NAME=VALUE", Many,
        "Require a cell to match before saving changes.",
        "Сохраняет изменения, только если ячейка содержит указанное значение."),
    flag!(Kind, "--kind", None, "empty|task-board", Once,
        "Choose the starting database (default: empty).",
        "Выбирает тип новой базы (по умолчанию empty)."),
    flag!(Layout, "--layout", None, "table|board|list|gallery|chart", Once,
        "Choose the view layout (default: table).",
        "Выбирает вид представления (по умолчанию table)."),
    flag!(Group, "--group", None, "NAME", Once,
        "Group the view by this property; for a Status option, its group: notStarted, inProgress or done.",
        "Группирует представление по свойству; для варианта статуса задаёт его группу: notStarted, inProgress или done."),
    flag!(Occurrence, "--occurrence", None, "N", Once,
        "Pick the Nth matching heading (1-based).",
        "Выбирает N-е совпадение заголовка (нумерация с 1)."),
    flag!(Old, "--old", None, "TEXT", Once,
        "Exact body fragment to replace.",
        "Точный фрагмент текста в теле заметки для замены."),
    flag!(New, "--new", None, "TEXT", Once,
        "Replacement text (empty string deletes the match).",
        "Новый текст замены (пустая строка удаляет совпадение)."),
    flag!(All, "--all", None, "", Switch,
        "Replace every occurrence in the note body.",
        "Заменяет все совпадения в теле заметки."),
    flag!(Choice, "--option", None, "NAME", Many,
        "Give a select, multi-select or status field this option.",
        "Добавляет полю вариант (для выбора, множественного выбора и статуса)."),
    flag!(Color, "--color", None, "#RRGGBB", Once,
        "Colour of the new option (default: the least used colour).",
        "Цвет нового варианта (по умолчанию наименее используемый)."),
    flag!(Append, "--append", None, "TEXT|-", Once,
        "Add text after the last line of the section; - reads --file or stdin.",
        "Добавляет текст после последней строки раздела; «-» читает --file или stdin."),
    flag!(Replace, "--replace", None, "TEXT|-", Once,
        "Replace the body under the heading; - reads --file or stdin.",
        "Заменяет текст под заголовком; «-» читает --file или stdin."),
    flag!(Check, "--check", None, "N", Many,
        "Tick the Nth checklist item of the section (1-based).",
        "Отмечает N-й пункт чек-листа раздела (нумерация с 1)."),
    flag!(Raw, "--raw", None, "", Switch,
        "Write the attachment's bytes as they are, also to a terminal.",
        "Выводит байты вложения как есть, в том числе в терминал."),
    flag!(Single, "--single", None, "", Switch,
        "Let the relation hold at most one target row.",
        "Разрешает связи не больше одной строки."),
    flag!(OperationId, "--operation-id", None, "ID", Once,
        "Operation ID for safe retries of the same request (required).",
        "Идентификатор операции для безопасного повтора того же запроса (обязателен)."),
    flag!(ExpectedRevision, "--expected-revision", None, "REVISION", Once,
        "Current revision from workshop show (required).",
        "Текущая ревизия из workshop show (обязательна)."),
    flag!(WorkshopTags, "--tags", None, "JSON_ARRAY", Once,
        "Replace all tags with this JSON array of strings. Use [] to clear them.",
        "Заменяет все теги строками из массива JSON. Для очистки укажите []."),
    flag!(LevelId, "--level-id", None, "ID", Once,
        "Text level ID from workshop story show (required).",
        "ID уровня текста из workshop story show (обязателен)."),
    flag!(OrderKey, "--order-key", None, "KEY", Once,
        "Page order key (required, 1–64 ASCII letters or digits).",
        "Ключ порядка страницы (обязателен, от 1 до 64 латинских букв или цифр)."),
    flag!(ParentNoteId, "--parent-note-id", None, "ID", Once,
        "Parent page note ID, from a shallower text level.",
        "ID заметки родительской страницы с более высокого уровня текста."),
    flag!(FormatId, "--format-id", None, "ID", Once,
        "Text format ID from workshop story show.",
        "ID формата текста из workshop story show."),
    flag!(Uncheck, "--uncheck", None, "N", Many,
        "Untick the Nth checklist item of the section (1-based).",
        "Снимает отметку с N-го пункта чек-листа раздела (нумерация с 1)."),
];

pub const GLOBAL_FLAGS: &[Flag] = &[
    Flag::Vault,
    Flag::Json,
    Flag::Help,
    Flag::Version,
    Flag::Lang,
];

#[derive(Clone, Copy, PartialEq, Eq)]
enum Group {
    Vault,
    ReadNotes,
    WriteNotes,
    ManageFiles,
    RecoverFiles,
    Properties,
    Attachments,
    Databases,
    Integrations,
}

pub struct CommandSpec {
    pub path: &'static str,
    pub arguments: Option<&'static str>,
    pub flags: &'static [Flag],
    group: Option<Group>,
    summary: (&'static str, &'static str),
    examples: &'static [&'static str],
}

impl CommandSpec {
    pub fn summary(&self, ru: bool) -> &'static str {
        localized(self.summary, ru)
    }
}

macro_rules! command {
    ($path:literal, $args:expr, [$($flag:ident),*], $group:expr, $en:literal, $ru:literal, $first:literal, $second:literal) => {
        CommandSpec {
            path: $path,
            arguments: $args,
            flags: &[$(Flag::$flag),*],
            group: $group,
            summary: ($en, $ru),
            examples: &[$first, $second],
        }
    };
}

#[rustfmt::skip]
pub const COMMANDS: &[CommandSpec] = &[
    command!("help", Some("[COMMAND [SUBCOMMAND...]]"), [], None,
        "Show command help.",
        "Показывает справку по командам.",
        "help search", "help db set"),
    command!("version", Some(""), [], None,
        "Print the CLI version.",
        "Выводит версию CLI.",
        "version", "--version --json"),
    command!("vault", None, [], Some(Group::Vault),
        "List or select vaults.",
        "Показывает и выбирает хранилища.",
        "vault list", "vault use \"/path/to/vault\""),
    command!("vault list", Some(""), [], None,
        "List vaults known to Amby.",
        "Показывает известные Amby хранилища.",
        "vault list", "vault list --json"),
    command!("vault use", Some("PATH"), [], None,
        "Remember a default vault for later CLI calls.",
        "Запоминает хранилище по умолчанию для CLI.",
        "vault use \"/path/to/vault\"", "vault use \"D:\\Vaults\\Notes\" --json"),
    command!("vault current", Some(""), [], None,
        "Print the selected vault path.",
        "Выводит путь к выбранному хранилищу.",
        "vault current", "vault current --json"),
    command!("doctor", Some(""), [], Some(Group::Vault),
        "Check vault selection, desktop connectivity, modules, and recovery.",
        "Проверяет выбор хранилища, связь с Amby, модули и восстановление.",
        "doctor", "doctor --vault \"/path/to/vault\" --json"),
    command!("ls", Some("[FOLDER]"), [], Some(Group::ReadNotes),
        "List notes in the vault or one folder.",
        "Показывает заметки в хранилище или папке.",
        "ls", "ls \"Projects\" --json"),
    command!("cat", Some("NOTE"), [], Some(Group::ReadNotes),
        "Print the exact Markdown source of a note.",
        "Выводит исходный Markdown без изменений.",
        "cat \"Meeting\"", "cat \"Projects/Meeting.md\" --json"),
    command!("view", Some("NOTE|-"), [Props, Plain, Mouse], Some(Group::ReadNotes),
        "Read a Markdown note, absolute path, or stdin ('-') in the terminal.",
        "Показывает Markdown-заметку, файл по абсолютному пути или ввод из stdin («-») в терминале.",
        "view \"Meeting\"", "section \"Meeting\" \"Plan\" | amby view -"),
    command!("outline", Some("NOTE"), [], Some(Group::ReadNotes),
        "List headings of a note with 1-based line numbers.",
        "Показывает заголовки заметки с номерами строк (с 1).",
        "outline \"Meeting\"", "outline \"Projects/Meeting.md\" --json"),
    command!("section", Some("NOTE HEADING"), [Occurrence, Append, Replace, Check, Uncheck, File, DryRun], Some(Group::ReadNotes),
        "Print one heading section of a note, or edit it with --append, --replace, --check or --uncheck.",
        "Выводит один раздел заметки по заголовку или меняет его: --append, --replace, --check, --uncheck.",
        "section \"Meeting\" \"Plan\"", "section \"Task\" \"Acceptance criteria\" --check 2 --dry-run"),
    command!("search", Some("[QUERY]"), [Tag, Property, Folder, Limit], Some(Group::ReadNotes),
        "Find notes by text and filters. Provide a query or a filter.",
        "Ищет заметки по тексту и фильтрам. Укажите запрос или фильтр.",
        "search \"meeting agenda\" --limit=3", "search --tag work --property \"status=active\""),
    command!("history", None, [], Some(Group::ReadNotes),
        "Browse or restore saved versions of a note.",
        "Показывает и восстанавливает сохранённые версии заметки.",
        "history list \"Meeting\"", "history restore \"Meeting\" 01JC0000000000000000000001 --dry-run"),
    command!("history list", Some("NOTE"), [Limit], None,
        "List saved versions of a note, newest first.",
        "Показывает сохранённые версии заметки, начиная с новых.",
        "history list \"Meeting\"", "history list \"Meeting\" --limit=5 --json"),
    command!("history show", Some("NOTE VERSION"), [], None,
        "Print a saved version's exact text.",
        "Выводит исходный текст сохранённой версии.",
        "history show \"Meeting\" 01JC0000000000000000000001", "history show \"Projects/Meeting.md\" 01JC0000000000000000000001 --json"),
    command!("history restore", Some("NOTE VERSION"), [DryRun], None,
        "Restore a saved version of a note after snapshotting its current text.",
        "Восстанавливает сохранённую версию заметки, предварительно сохранив текущий текст в историю.",
        "history restore \"Meeting\" 01JC0000000000000000000001 --dry-run", "history restore \"Projects/Meeting.md\" 01JC0000000000000000000001"),
    command!("links", Some("NOTE"), [], Some(Group::Properties),
        "List links from a note.",
        "Показывает ссылки из заметки.",
        "links \"Meeting\"", "links \"Projects/Meeting.md\" --json"),
    command!("backlinks", Some("NOTE"), [], Some(Group::Properties),
        "List links to a note.",
        "Показывает ссылки на заметку.",
        "backlinks \"Meeting\"", "backlinks \"Projects/Meeting.md\" --json"),
    command!("tags", Some(""), [], Some(Group::Properties),
        "List tags used in the vault.",
        "Показывает теги хранилища.",
        "tags", "tags --json"),
    command!("open", Some("NOTE"), [], Some(Group::Vault),
        "Open a note in desktop Amby.",
        "Открывает заметку в Amby.",
        "open \"Meeting\"", "open \"Projects/Meeting.md\" --json"),
    command!("new", Some("PATH"), [File, Template, DryRun], Some(Group::WriteNotes),
        "Create a note from UTF-8 input or a template. An existing path is refused.",
        "Создаёт заметку из текста UTF-8 или шаблона. Занятый путь вызывает отказ.",
        "new \"Projects/Kickoff\" --template \"Meeting\"", "new \"Projects/Kickoff\" --file draft.md --dry-run"),
    command!("append", Some("NOTE"), [File, DryRun], Some(Group::WriteNotes),
        "Append UTF-8 text to a note.",
        "Добавляет текст UTF-8 в конец заметки.",
        "append \"Meeting\" --file decisions.md", "append \"Meeting\" --file decisions.md --dry-run"),
    command!("write", Some("NOTE"), [File, DryRun], Some(Group::WriteNotes),
        "Replace a note body while keeping its frontmatter. A changed note gets a history snapshot.",
        "Заменяет тело заметки, сохраняя frontmatter. Перед изменением сохраняется версия.",
        "write \"Meeting\" --file draft.md --dry-run", "write \"Meeting\" --file draft.md"),
    command!("edit", Some("NOTE"), [DryRun], Some(Group::WriteNotes),
        "Open a note body in VISUAL or EDITOR and commit safely while preserving frontmatter.",
        "Открывает тело заметки в VISUAL или EDITOR и безопасно сохраняет изменения, не затрагивая frontmatter.",
        "edit \"Meeting\"", "edit \"Projects/Meeting.md\" --dry-run"),
    command!("patch", Some("NOTE"), [Old, New, File, All, DryRun], Some(Group::WriteNotes),
        "Replace an exact fragment in a note body using --old with --new, --file, or stdin.",
        "Заменяет точный фрагмент в теле заметки: укажите --old и --new, --file или ввод через stdin.",
        "patch \"Meeting\" --old \"Draft\" --new \"Final\" --dry-run", "patch \"Meeting\" --old \"TODO\" --new \"DONE\" --all"),
    command!("rename", Some("PATH NAME"), [DryRun], Some(Group::ManageFiles),
        "Rename an item and update its links.",
        "Переименовывает файл или папку и обновляет ссылки.",
        "rename \"Projects/Meeting.md\" \"Kickoff\" --dry-run", "rename \"Projects/Meeting.md\" \"Kickoff\""),
    command!("move", Some("PATH FOLDER"), [DryRun], Some(Group::ManageFiles),
        "Move an item to another folder and update its links.",
        "Перемещает файл или папку и обновляет ссылки.",
        "move \"Projects/Meeting.md\" \"Archive\" --dry-run", "move \"Projects/Meeting.md\" \"Archive\""),
    command!("archive", Some("PATH"), [DryRun], Some(Group::ManageFiles),
        "Archive an item so it can be restored later.",
        "Переносит файл или папку в архив с возможностью восстановления.",
        "archive \"Projects/Meeting.md\" --dry-run", "archive \"Projects/Meeting.md\""),
    command!("archive list", Some(""), [], None,
        "List archived items.",
        "Показывает содержимое архива.",
        "archive list", "archive list --json"),
    command!("restore", Some("ARCHIVE_PATH"), [DryRun], Some(Group::ManageFiles),
        "Restore an archived item.",
        "Восстанавливает файл или папку из архива.",
        "restore \"Projects/Meeting.md\" --dry-run", "restore \"Projects/Meeting.md\""),
    command!("delete", Some("PATH"), [DryRun], Some(Group::RecoverFiles),
        "Move an item to the system trash.",
        "Отправляет файл или папку в системную корзину.",
        "delete \"Projects/Meeting.md\" --dry-run", "delete \"Projects/Meeting.md\""),
    command!("recover", Some(""), [], Some(Group::RecoverFiles),
        "Run recovery for interrupted structural operations.",
        "Восстанавливает состояние после прерванных операций с файлами.",
        "recover", "recover --json"),
    command!("mcp", Some(""), [AllowWrite], Some(Group::Integrations),
        "Serve MCP tools over standard input and output.",
        "Обслуживает запросы к инструментам MCP через stdin и stdout.",
        "mcp", "mcp --allow-write=\"Projects\""),
    command!("prop", None, [], Some(Group::Properties),
        "Read and manage note properties.",
        "Показывает и изменяет свойства заметок.",
        "prop list \"Meeting\"", "prop set \"Meeting\" status active"),
    command!("prop list", Some("NOTE"), [], None,
        "List the properties of a note.",
        "Показывает свойства заметки.",
        "prop list \"Meeting\"", "prop list \"Meeting\" --json"),
    command!("prop set", Some("NOTE NAME [VALUE]..."), [Type], None,
        "Set a note property to the given values.",
        "Задаёт значения свойства заметки.",
        "prop set \"Meeting\" status active", "prop set \"Meeting\" tags work review"),
    command!("prop style", Some("NOTE NAME"), [Type, Icon, Settings], None,
        "Change a property's type, icon or settings.",
        "Меняет тип, значок или настройки свойства.",
        "prop style \"Meeting\" estimate --type number", "prop style \"Meeting\" status --icon \"⭐\""),
    command!("prop rename", Some("NOTE NAME NEW_NAME"), [], None,
        "Rename a note property.",
        "Переименовывает свойство заметки.",
        "prop rename \"Meeting\" status state", "prop rename \"Meeting\" \"Due date\" deadline --json"),
    command!("prop delete", Some("NOTE NAME"), [], None,
        "Remove a property from a note.",
        "Удаляет свойство заметки.",
        "prop delete \"Meeting\" estimate", "prop delete \"Meeting\" estimate --json"),
    command!("prop order", Some("NOTE NAME..."), [], None,
        "Set the presentation order of note properties.",
        "Задаёт порядок отображения свойств заметки.",
        "prop order \"Meeting\" status estimate", "prop order \"Meeting\" tags status --json"),
    command!("orphans", Some(""), [Folder, Limit], Some(Group::Attachments),
        "Find notes with no incoming links.",
        "Находит заметки без входящих ссылок.",
        "orphans", "orphans --folder \"Projects\" --limit=10"),
    command!("unresolved", Some(""), [Folder, Limit], Some(Group::Attachments),
        "Find links without an unambiguous target.",
        "Находит ссылки без однозначной цели.",
        "unresolved", "unresolved --folder \"Projects\" --json"),
    command!("info", Some("NOTE"), [], Some(Group::ReadNotes),
        "Show note metadata and link counts.",
        "Показывает метаданные заметки и число ссылок.",
        "info \"Meeting\"", "info \"Meeting\" --json"),
    command!("attachments", Some("NOTE"), [], Some(Group::Attachments),
        "List attachments referenced by a note.",
        "Показывает вложения, на которые ссылается заметка.",
        "attachments \"Meeting\"", "attachments \"Meeting\" --json"),
    command!("attachments read", Some("PATH"), [Raw], None,
        "Print an attachment by its path inside the vault: text as text, another file as its bytes (to a file or a pipe) or as a description in a terminal. At most 10 MiB for an image, 128 KiB for another file.",
        "Выводит вложение по пути внутри хранилища: текст как текст, другой файл как байты (в файл или конвейер) или как описание в терминале. Не больше 10 МиБ для изображения и 128 КиБ для другого файла.",
        "attachments read \"assets/agenda.txt\"", "attachments read \"assets/diagram.png\" --raw > diagram.png"),
    command!("attach", Some("NOTE FILE"), [Name, NoLink], Some(Group::Attachments),
        "Copy an attachment into the vault and link it from the note.",
        "Копирует вложение в хранилище и добавляет ссылку в заметку.",
        "attach \"Meeting\" \"meeting.pdf\"", "attach \"Meeting\" \"meeting.pdf\" --name \"Agenda.pdf\" --no-link"),
    command!("bulk", None, [], Some(Group::RecoverFiles),
        "Edit notes matching filters. Supply a filter and either --dry-run or --yes.",
        "Изменяет заметки по фильтрам. Укажите фильтр и один из флагов: --dry-run или --yes.",
        "bulk set status archived --tag 2025 --dry-run", "bulk move \"Archive\" --folder \"Inbox\" --dry-run"),
    command!("bulk set", Some("NAME [VALUE]..."), [Tag, Property, Folder, Query, Type, DryRun, Yes], None,
        "Set a property on matching notes. Supply a filter and either --dry-run or --yes.",
        "Задаёт свойство подходящих заметок. Укажите фильтр и один из флагов: --dry-run или --yes.",
        "bulk set status archived --tag 2025 --dry-run", "bulk set status archived --tag 2025 --yes"),
    command!("bulk move", Some("FOLDER"), [Tag, Property, Folder, Query, DryRun, Yes], None,
        "Move matching notes. Supply a filter and either --dry-run or --yes.",
        "Перемещает подходящие заметки. Укажите фильтр и один из флагов: --dry-run или --yes.",
        "bulk move \"Archive\" --folder \"Inbox\" --dry-run", "bulk move \"Archive\" --property \"status=done\" --yes"),
    command!("templates", Some(""), [], Some(Group::WriteNotes),
        "List templates for new notes.",
        "Показывает шаблоны для новых заметок.",
        "templates", "templates --json"),
    command!("daily", Some(""), [Date, Folder, Template, DryRun], Some(Group::WriteNotes),
        "Find or create the daily note.",
        "Находит или создаёт ежедневную заметку.",
        "daily", "daily --date 2026-12-02 --folder \"Daily\" --dry-run"),
    command!("daily append", Some(""), [Date, Folder, Template, File, DryRun], None,
        "Append UTF-8 text to a daily note, creating it when needed.",
        "Добавляет текст UTF-8 в ежедневную заметку и создаёт её при необходимости.",
        "daily append --file log.md", "daily append --date 2026-12-02 --file log.md --dry-run"),
    command!("db", None, [], Some(Group::Databases),
        "Read and manage databases and their rows.",
        "Показывает и изменяет базы данных и их строки.",
        "db list", "db rows \"Tasks\" --where \"Status=To Do\""),
    command!("db list", Some(""), [], None,
        "List databases in a vault.",
        "Показывает базы данных хранилища.",
        "db list", "db list --json"),
    command!("db show", Some("DB"), [], None,
        "Describe a database, its properties and views.",
        "Описывает базу данных, её свойства и представления.",
        "db show \"Tasks\"", "db show \"Tasks\" --json"),
    command!("db guide", Some("DB"), [], None,
        "Print the database's working instructions for agents.",
        "Выводит инструкции для агентов по работе с базой данных.",
        "db guide \"Tasks\"", "db guide \"Tasks\" --json"),
    command!("db cat", Some("DB ROW"), [], None,
        "Print the source of a row's note. Use a unique title or a handle from db rows.",
        "Выводит исходный текст заметки строки. Укажите уникальный заголовок или идентификатор из db rows.",
        "db cat \"Tasks\" \"Fix the helmet\"", "db cat \"Tasks\" \"Fix the helmet\" --json"),
    command!("db append", Some("DB ROW"), [File, OnlyIf, DryRun], None,
        "Append to a row's note. Use --only-if to check cells before writing.",
        "Добавляет текст в заметку строки. Флаг --only-if проверяет ячейки перед записью.",
        "db append \"Tasks\" \"Fix the helmet\" --file progress.md", "db append \"Tasks\" \"Fix the helmet\" --only-if \"Session=agent-7\" --file progress.md --dry-run"),
    command!("db rows", Some("DB"), [Where, Sort, Limit], None,
        "List row titles, handles and cells. A handle identifies a row within the database.",
        "Показывает заголовки строк, идентификаторы и ячейки. Идентификатор указывает на строку внутри базы.",
        "db rows \"Tasks\" --where \"Status!=Done\"", "db rows \"Tasks\" --sort \"Status\" --limit=100"),
    command!("db new", Some("DB TITLE"), [Set, Template, Duplicate, File, DryRun], None,
        "Create a row with initial values. --file fills the Description section or the note body with Markdown. An existing title is refused by default.",
        "Создаёт строку с начальными значениями. --file заполняет раздел «Описание» или тело заметки текстом Markdown. По умолчанию занятый заголовок вызывает отказ.",
        "db new \"Tasks\" \"Fix the helmet\" --file description.md --dry-run", "db new \"Tasks\" \"Fix the helmet\" --set \"Status=To Do\""),
    command!("db field", None, [], None,
        "Add a field (property) to a database.",
        "Добавляет поле (свойство) в базу данных.",
        "db field add \"Tasks\" \"Estimate\" --type number", "db field add \"Tasks\" \"Area\" --type select --option Web --option API"),
    command!("db field add", Some("DB NAME"), [Type, Choice, DryRun], None,
        "Add a field. Types: text, number, checkbox, date, url, select, multi-select, status.",
        "Добавляет поле. Типы: text, number, checkbox, date, url, select, multi-select, status.",
        "db field add \"Tasks\" \"Estimate\" --type number", "db field add \"Tasks\" \"Area\" --type select --option Web --option API --dry-run"),
    command!("db rename", Some("DB NAME"), [], None,
        "Rename a database's title. Its folder, ID and rows are not touched.",
        "Переименовывает заголовок базы данных. Папка, ID и строки не меняются.",
        "db rename \"Tasks\" \"Backlog\"", "db rename \"Tasks\" \"Backlog\" --json"),
    command!("db field rename", Some("DB PROPERTY NAME"), [], None,
        "Rename a field's label. Its storage key and the values of the rows stay as they are.",
        "Переименовывает подпись поля. Ключ хранения и значения строк не меняются.",
        "db field rename \"Tasks\" \"Estimate\" \"Story points\"", "db field rename \"Tasks\" \"Estimate\" \"Story points\" --json"),
    command!("db relation", None, [], None,
        "Create a relation between two databases.",
        "Создаёт связь между двумя базами данных.",
        "db relation add \"Tasks\" \"Epics\" \"Epic\" \"Tasks\"", "db relation add \"Tasks\" \"Epics\" \"Epic\" \"Tasks\" --single"),
    command!("db relation add", Some("DB TARGET_DB NAME INVERSE_NAME"), [Single], None,
        "Add a relation field to DB that points to TARGET_DB, and the matching field INVERSE_NAME in TARGET_DB. Link rows with db link.",
        "Добавляет в DB поле связи с TARGET_DB и парное поле INVERSE_NAME в TARGET_DB. Строки связываются командой db link.",
        "db relation add \"Tasks\" \"Epics\" \"Epic\" \"Tasks\"", "db relation add \"Tasks\" \"Epics\" \"Epic\" \"Tasks\" --single"),
    command!("db option", None, [], None,
        "Add an option to a select, multi-select or status field.",
        "Добавляет вариант в поле выбора, множественного выбора или статуса.",
        "db option add \"Tasks\" \"Status\" \"Blocked\"", "db option add \"Tasks\" \"Area\" \"Docs\" --color \"#22c55e\""),
    command!("db option add", Some("DB PROPERTY NAME"), [Color, Group, DryRun], None,
        "Add an option so that db set and db new --set accept it. A misspelled value is still refused.",
        "Добавляет вариант, чтобы его принимали db set и db new --set. Опечатка в значении по-прежнему вызывает отказ.",
        "db option add \"Tasks\" \"Status\" \"Blocked\" --group inProgress", "db option add \"Tasks\" \"Area\" \"Docs\" --color \"#22c55e\" --dry-run"),
    command!("db create", Some("PARENT NAME"), [Kind, DryRun], None,
        "Create a database in a folder. Use . for the vault root.",
        "Создаёт базу в папке. Точка указывает на корень хранилища.",
        "db create . \"Tasks\" --kind task-board", "db create \"Projects\" \"Tasks\" --dry-run"),
    command!("db view", Some("DB ROW"), [Props, Plain, Mouse], None,
        "Read a database row's Markdown note in the terminal.",
        "Показывает Markdown-заметку строки базы данных в терминале.",
        "db view \"Tasks\" \"Weekly review\"", "db view \"Tasks\" 3f9a1c --props"),
    command!("db view add", Some("DB NAME"), [Layout, Group, DryRun], None,
        "Add a view to an existing database.",
        "Добавляет представление в существующую базу данных.",
        "db view add \"Tasks\" \"By person\" --layout board --group \"Assignee\"", "db view add \"Tasks\" \"Review\" --dry-run"),
    command!("db set", Some("DB ROW NAME [VALUE]..."), [If, Also, OnlyIf, File, DryRun], None,
        "Set a cell by name. Use --file instead of a positional value to read one value from a UTF-8 file. A concurrent change is refused.",
        "Задаёт значение ячейки по имени. Укажите --file вместо значения в аргументе, чтобы прочитать одно значение из файла UTF-8. Параллельное изменение вызывает отказ.",
        "db set \"Tasks\" \"Fix the helmet\" \"Status\" \"In Progress\" --if \"To Do\"", "db set \"Tasks\" \"Fix the helmet\" \"Details\" --file details.txt --dry-run"),
    command!("db delete", Some("DB ROW"), [DryRun], None,
        "Move a row's note to the system trash. Use --dry-run to list what would be removed.",
        "Перемещает заметку строки в системную корзину. Флаг --dry-run показывает, что будет удалено.",
        "db delete \"Tasks\" \"Fix the helmet\" --dry-run", "db delete \"Tasks\" 3f9a1c"),
    command!("db link", Some("DB ROW NAME [TARGET]..."), [DryRun], None,
        "Set the targets of a relation cell.",
        "Задаёт связанные строки в ячейке отношения.",
        "db link \"Tasks\" \"Fix the helmet\" \"Depends on\" \"Design helmet\" --dry-run", "db link \"Tasks\" \"Fix the helmet\" \"Depends on\" \"Design helmet\""),
    command!("modules", Some(""), [], Some(Group::Vault),
        "Choose workspace modules in a terminal, or list them in scripts.",
        "Выбирает модули хранилища в терминале или выводит список для скриптов.",
        "modules", "modules --json"),
    command!("modules enable", Some("MODULE..."), [DryRun], None,
        "Enable modules and their prerequisites.",
        "Включает модули и их зависимости.",
        "modules enable creative", "modules enable daily --dry-run --json"),
    command!("modules disable", Some("MODULE..."), [DryRun, WithDependents], None,
        "Disable modules in the active preset.",
        "Выключает модули в активном пресете.",
        "modules disable daily", "modules disable databases --with-dependents"),
    command!("workshop", None, [], Some(Group::Databases),
        "Browse and author creative workshops.",
        "Просмотр и редактирование творческих мастерских.",
        "workshop list", "workshop story --help"),
    command!("workshop list", Some(""), [], None,
        "List workshops with IDs and revisions.",
        "Выводит список мастерских с ID и ревизиями.",
        "workshop list", "workshop list --json"),
    command!("workshop show", Some("WORKSHOP_ID"), [], None,
        "Show a workshop's revision, sections and stories.",
        "Показывает ревизию, разделы и истории мастерской.",
        "workshop show WORKSHOP_ID", "workshop show WORKSHOP_ID --json"),
    command!("workshop new", Some("PARENT NAME"), [OperationId], None,
        "Create a workshop and its starter databases. Use . for the vault root.",
        "Создаёт мастерскую и её начальные базы. Для корня хранилища укажите точку.",
        "workshop new . World --operation-id world", "workshop new Projects World --operation-id world --json"),
    command!("workshop update", Some("WORKSHOP_ID"), [Name, WorkshopTags, ExpectedRevision, OperationId], None,
        "Set the display name, tags, or both using the current revision.",
        "Задаёт отображаемое имя, теги или оба поля по текущей ревизии.",
        "workshop update WORKSHOP_ID --name Worldbuilding --expected-revision REVISION --operation-id rename", "workshop update WORKSHOP_ID --tags '[]' --expected-revision REVISION --operation-id clear-tags"),
    command!("workshop section", None, [], None,
        "Manage custom sections.",
        "Управление пользовательскими разделами.",
        "workshop section add --help", "workshop show WORKSHOP_ID"),
    command!("workshop section add", Some("WORKSHOP_ID NAME"), [ExpectedRevision, OperationId], None,
        "Add a custom section to a workshop using its current revision.",
        "Добавляет пользовательский раздел по текущей ревизии мастерской.",
        "workshop section add WORKSHOP_ID Research --expected-revision REVISION --operation-id research", "workshop section add WORKSHOP_ID Notes --expected-revision REVISION --operation-id notes"),
    command!("workshop story", None, [], None,
        "Read or create stories.",
        "Чтение и создание историй.",
        "workshop story show STORY_ID", "workshop story new --help"),
    command!("workshop story show", Some("STORY_ID"), [], None,
        "Show a story's text levels, formats and property IDs.",
        "Показывает уровни текста, форматы и ID свойств истории.",
        "workshop story show STORY_ID", "workshop story show STORY_ID --json"),
    command!("workshop story new", Some("WORKSHOP_ID TITLE"), [OperationId], None,
        "Create a story and its text database.",
        "Создаёт историю и её базу текстовых страниц.",
        "workshop story new WORKSHOP_ID Beginning --operation-id beginning", "workshop story new WORKSHOP_ID Beginning --operation-id beginning --json"),
    command!("workshop page", None, [], None,
        "Create story text pages.",
        "Создание текстовых страниц истории.",
        "workshop page new --help", "workshop story show STORY_ID"),
    command!("workshop page new", Some("STORY_ID TITLE"), [LevelId, OrderKey, ParentNoteId, FormatId], None,
        "Add a text page at a story level, optionally beneath another page.",
        "Добавляет текстовую страницу на уровне истории, при желании под другой страницей.",
        "workshop page new STORY_ID Chapter --level-id LEVEL_ID --order-key a0", "workshop page new STORY_ID Scene --level-id LEVEL_ID --order-key a1 --parent-note-id NOTE_ID --format-id FORMAT_ID"),
    command!("completions", Some("SHELL"), [], Some(Group::Integrations),
        "Generate static shell completions (powershell, zsh, bash, fish).",
        "Выводит скрипт автодополнения для оболочки (powershell, zsh, bash, fish).",
        "completions powershell", "completions zsh"),
];

pub fn flag(name: &str) -> Option<&'static FlagSpec> {
    FLAGS
        .iter()
        .find(|flag| flag.name == name || flag.alias == Some(name))
}

pub fn context(words: &[OsString]) -> Option<&'static CommandSpec> {
    COMMANDS
        .iter()
        .filter(|command| {
            let path = command.path.split_whitespace();
            path.clone().count() <= words.len() && path.zip(words).all(|(word, arg)| arg == word)
        })
        .max_by_key(|command| command.path.len())
}

pub fn children(path: &str) -> impl Iterator<Item = &'static CommandSpec> + '_ {
    COMMANDS.iter().filter(move |command| {
        let relative = if path.is_empty() {
            Some(command.path)
        } else {
            command
                .path
                .strip_prefix(path)
                .and_then(|tail| tail.strip_prefix(' '))
        };
        relative.is_some_and(|tail| !tail.contains(' '))
    })
}

pub fn allows(command: Option<&CommandSpec>, flag: Flag) -> bool {
    GLOBAL_FLAGS.contains(&flag) || command.is_some_and(|command| command.flags.contains(&flag))
}

fn localized<'a>((english, russian): (&'a str, &'a str), ru: bool) -> &'a str {
    if ru {
        russian
    } else {
        english
    }
}

fn accent(text: &str, color: bool) -> String {
    if color {
        format!("\x1b[1;36m{text}\x1b[0m")
    } else {
        text.to_owned()
    }
}

fn flag_syntax(flag: &FlagSpec) -> String {
    let name = match flag.alias {
        Some(alias) => format!("{alias}, {}", flag.name),
        None => flag.name.to_owned(),
    };
    match flag.arity {
        Arity::Switch => name,
        Arity::OptionalInline => format!("{name}[={}]", flag.value),
        _ => format!("{name} {}", flag.value),
    }
}

fn arguments(out: &mut String, synopsis: &str, ru: bool, color: bool) {
    // All argument names are in the synopsis. Describe each one once, even
    // when it is repeated or the syntax makes it optional.
    let mut names = Vec::new();
    for word in synopsis.split_whitespace() {
        let name = word.trim_matches(['[', ']', '.']);
        if names.contains(&name) {
            continue;
        }
        let description = match name {
            "NOTE" => (
                "Relative or absolute note path inside the vault, title, or Amby ID.",
                "Относительный или абсолютный путь к заметке внутри хранилища, заголовок или Amby ID.",
            ),
            "NOTE|-" => (
                "Vault note path, title, or Amby ID. An absolute path or '-' for stdin also works without a vault.",
                "Путь, заголовок или Amby ID заметки в хранилище. Абсолютный путь или «-» для stdin можно указать без хранилища.",
            ),
            "HEADING" => (
                "Heading text to match (case-insensitive, leading # optional).",
                "Текст заголовка для поиска (без учёта регистра, ведущие # необязательны).",
            ),
            "MODULE" => (
                "Module ID or English or Russian name. Quote names containing spaces.",
                "ID модуля или его название на английском или русском. Названия с пробелами заключайте в кавычки.",
            ),
            "VERSION" => (
                "Version ID from amby history list.",
                "ID версии из списка amby history list.",
            ),
            "WORKSHOP_ID" => (
                "Workshop ID from workshop list.",
                "ID мастерской из workshop list.",
            ),
            "STORY_ID" => (
                "Story ID from workshop show.",
                "ID истории из workshop show.",
            ),
            "DB" => (
                "Database name or ID, or a relative or absolute folder path inside the vault.",
                "Имя или ID базы данных либо относительный или абсолютный путь к её папке внутри хранилища.",
            ),
            "ROW" => (
                "Row title, handle from db rows, Key value, or relative or absolute note path inside the vault.",
                "Заголовок строки, идентификатор из db rows, значение поля Key или относительный либо абсолютный путь к заметке внутри хранилища.",
            ),
            "PROPERTY" => ("Name of a field of the database.", "Имя поля базы данных."),
            "PATH" => (
                "Relative or absolute path to the item inside the vault.",
                "Относительный или абсолютный путь к файлу или папке внутри хранилища.",
            ),
            "ARCHIVE_PATH" => (
                "Path relative to the archive, as shown by amby archive list.",
                "Путь относительно архива из списка amby archive list.",
            ),
            "TARGET_DB" => (
                "Target database name or ID, or a relative or absolute folder path inside the vault.",
                "Имя или ID связанной базы либо относительный или абсолютный путь к её папке внутри хранилища.",
            ),
            "INVERSE_NAME" => (
                "Name of the matching field in the target database.",
                "Имя парного поля в целевой базе данных.",
            ),
            "FILE" => ("Path to a local file.", "Путь к локальному файлу."),
            "FOLDER" | "PARENT" => (
                "Relative or absolute folder path inside the vault.",
                "Относительный или абсолютный путь к папке внутри хранилища.",
            ),
            "NAME" => ("Name to match or assign.", "Имя для поиска или записи."),
            "NEW_NAME" => ("Replacement name.", "Новое имя."),
            "TITLE" => ("Title for the new row.", "Заголовок новой строки."),
            "QUERY" => ("Text to search for.", "Текст для поиска."),
            "VALUE" => ("Value to write.", "Значение для записи."),
            "TARGET" => (
                "Target row title, handle, or relative or absolute note path inside the vault.",
                "Заголовок или идентификатор связанной строки либо относительный или абсолютный путь к её заметке внутри хранилища.",
            ),
            "COMMAND" | "SUBCOMMAND" => (
                "Command or subcommand to describe.",
                "Команда для показа справки.",
            ),
            "SHELL" => (
                "Target shell: powershell, zsh, bash, or fish.",
                "Целевая оболочка: powershell, zsh, bash или fish.",
            ),
            _ => continue,
        };
        if names.is_empty() {
            let _ = writeln!(
                out,
                "\n{}",
                accent(localized(("Arguments", "Аргументы"), ru), color)
            );
        }
        let _ = writeln!(out, "  {name:<14} {}", localized(description, ru));
        names.push(name);
    }
}

fn leaf(command: &CommandSpec, ru: bool, color: bool) -> String {
    let usage = accent(localized(("Usage", "Использование"), ru), color);
    let path = accent(command.path, color);
    let synopsis = match command.arguments {
        None => localized((" SUBCOMMAND", " ПОДКОМАНДА"), ru).to_owned(),
        Some("") => String::new(),
        Some(arguments) => format!(" {arguments}"),
    };
    let flag_placeholder = localized(("[OPTIONS]", "[ПАРАМЕТРЫ]"), ru);
    let mut out = format!(
        "{usage}: amby {path}{synopsis} {flag_placeholder}\n\n{}\n",
        localized(command.summary, ru)
    );

    if let Some(synopsis) = command.arguments {
        arguments(&mut out, synopsis, ru, color);
    }
    let mut subcommands = children(command.path).peekable();
    if subcommands.peek().is_some() {
        let _ = writeln!(
            out,
            "\n{}",
            accent(localized(("Subcommands", "Подкоманды"), ru), color)
        );
        for child in subcommands {
            let arguments = match child.arguments {
                Some("") => String::new(),
                Some(arguments) => format!(" {arguments}"),
                None => format!(" {}", localized(("SUBCOMMAND", "ПОДКОМАНДА"), ru)),
            };
            let syntax = format!("{}{arguments}", child.path);
            let name = accent(&syntax, color);
            let _ = writeln!(
                out,
                "  {name}{} {}",
                " ".repeat(26_usize.saturating_sub(syntax.chars().count())),
                localized(child.summary, ru)
            );
        }
    }

    if !command.flags.is_empty() {
        let _ = writeln!(
            out,
            "\n{}",
            accent(localized(("Options", "Параметры"), ru), color)
        );
        for flag in FLAGS.iter().filter(|flag| command.flags.contains(&flag.id)) {
            let repeatable = if flag.arity == Arity::Many {
                localized((" (repeatable)", " (можно повторять)"), ru)
            } else {
                ""
            };
            let syntax = flag_syntax(flag);
            let _ = writeln!(
                out,
                "  {syntax:<40} {}{repeatable}",
                localized(flag.summary, ru)
            );
        }
    }
    if command.flags.contains(&Flag::Limit) {
        let default_limit = if matches!(command.path, "orphans" | "unresolved") {
            1000
        } else {
            50
        };
        let _ = writeln!(
            out,
            "  {} {default_limit}.",
            localized(
                ("Default result limit:", "Предел результатов по умолчанию:"),
                ru
            )
        );
    }
    let globals = FLAGS
        .iter()
        .filter(|flag| GLOBAL_FLAGS.contains(&flag.id))
        .map(flag_syntax)
        .collect::<Vec<_>>()
        .join(" · ");
    let _ = writeln!(
        out,
        "\n{}: {globals}",
        accent(localized(("Global options", "Общие параметры"), ru), color)
    );
    let _ = writeln!(
        out,
        "\n{}",
        accent(localized(("Examples", "Примеры"), ru), color)
    );
    for example in command.examples {
        let _ = writeln!(out, "  amby {example}");
    }
    out
}

/// Width of the command column in `amby --help`; summaries start after it.
const COMMAND_COLUMN: usize = 41;

fn overview(ru: bool, color: bool) -> String {
    let heading = localized(
        (
            "local-first Markdown workspace CLI",
            "командная строка локального Markdown-хранилища",
        ),
        ru,
    );
    let usage = accent(localized(("Usage", "Использование"), ru), color);
    let description = localized(
        ("[GLOBAL OPTIONS] COMMAND", "[ОБЩИЕ ПАРАМЕТРЫ] КОМАНДА"),
        ru,
    );
    let mut out = format!(
        "amby {} — {heading}\n{usage}: amby {description}\n",
        crate::VERSION
    );
    let groups = [
        (
            ("Vault", "Хранилище"),
            Group::Vault,
            (
                "Choose and check a vault, open notes",
                "Выбор и проверка хранилища",
            ),
        ),
        (
            ("Notes", "Заметки"),
            Group::ReadNotes,
            ("Find and read notes", "Поиск и чтение заметок"),
        ),
        (
            ("", ""),
            Group::WriteNotes,
            ("Create and edit notes", "Создание и изменение заметок"),
        ),
        (
            ("Structure", "Файлы"),
            Group::ManageFiles,
            ("Organize files and folders", "Управление файлами и папками"),
        ),
        (
            ("", ""),
            Group::RecoverFiles,
            (
                "Trash, recover, or edit in bulk",
                "Корзина и массовые изменения",
            ),
        ),
        (
            ("Metadata & links", "Метаданные и ссылки"),
            Group::Properties,
            (
                "Read properties, tags, and links",
                "Просмотр свойств, тегов и ссылок",
            ),
        ),
        (
            ("", ""),
            Group::Attachments,
            (
                "Orphans, broken links, attachments",
                "Сироты, битые ссылки, вложения",
            ),
        ),
        (
            ("Databases & integrations", "Базы данных и интеграции"),
            Group::Databases,
            (
                "Databases, rows and creative workshops",
                "Базы, строки и творческие мастерские",
            ),
        ),
        (
            ("", ""),
            Group::Integrations,
            (
                "MCP server and shell completions",
                "MCP-сервер и автодополнение",
            ),
        ),
    ];
    for (heading, group, summary) in groups {
        if !heading.0.is_empty() {
            let _ = writeln!(out, "{}", accent(localized(heading, ru), color));
        }
        // Wrap a long command list inside its column so every summary starts at
        // the same place and each line fits 80 columns.
        let names: Vec<_> = COMMANDS
            .iter()
            .filter(|command| command.group == Some(group))
            .map(|command| command.path)
            .collect();
        let mut lines = vec![String::new()];
        for (index, name) in names.iter().enumerate() {
            let item = if index + 1 < names.len() {
                format!("{name},")
            } else {
                (*name).to_owned()
            };
            let last = lines.len() - 1;
            if !lines[last].is_empty() && lines[last].len() + 1 + item.len() > COMMAND_COLUMN {
                lines.push(item);
            } else {
                if !lines[last].is_empty() {
                    lines[last].push(' ');
                }
                lines[last].push_str(&item);
            }
        }
        for (index, commands) in lines.iter().enumerate() {
            let summary = if index == 0 {
                localized(summary, ru)
            } else {
                ""
            };
            let padding = " ".repeat(COMMAND_COLUMN.saturating_sub(commands.len()));
            let line = format!("  {}{padding} {summary}", accent(commands, color));
            let _ = writeln!(out, "{}", line.trim_end());
        }
    }
    let _ = writeln!(
        out,
        "{}",
        accent(localized(("Global options", "Общие параметры"), ru), color)
    );
    for flag in FLAGS.iter().filter(|flag| GLOBAL_FLAGS.contains(&flag.id)) {
        let _ = writeln!(
            out,
            "  {:<18} {}",
            flag_syntax(flag),
            localized(flag.summary, ru)
        );
    }
    let _ = writeln!(
        out,
        "{}: AMBY_VAULT, AMBY_LANG, AMBY_LOCK_WAIT_MS, NO_COLOR,\n  AMBY_APP_DATA_DIR, AMBY_DESKTOP_BIN, VISUAL, EDITOR",
        accent(localized(("Environment", "Переменные среды"), ru), color)
    );
    // Two short lines instead of one long one, so an 80-column terminal does not
    // break a word in the middle.
    let _ = writeln!(
        out,
        "{}",
        localized(
            (
                "Exit codes: 0 success, 1 error, 2 usage, 3 missing, 4 ambiguous,\n  5 denied, 6 conflict, 7 busy, 8 partial.",
                "Коды выхода: 0 успех, 1 ошибка, 2 синтаксис, 3 не найдено, 4 неоднозначность,\n  5 отказ, 6 конфликт, 7 занято, 8 выполнено частично."
            ),
            ru
        )
    );
    let _ = writeln!(
        out,
        "{}: amby ls \"Projects\"   |   amby search \"meeting\" --limit=3",
        accent(localized(("Examples", "Примеры"), ru), color)
    );
    let _ = writeln!(
        out,
        "{}",
        localized(
            (
                "Run 'amby <command> --help' for flags and examples.",
                "Выполните «amby <команда> --help», чтобы увидеть параметры и примеры."
            ),
            ru
        )
    );
    out
}

pub fn render(command: Option<&CommandSpec>, ru: bool, color: bool) -> String {
    match command {
        Some(command) => leaf(command, ru, color),
        None => overview(ru, color),
    }
}
