use crate::help::{self, Arity, CommandSpec, Flag, FlagSpec};
use amby_core::note_edit::EditKind;
use std::ffi::{OsStr, OsString};
use std::path::PathBuf;

pub enum Command {
    Help(Option<&'static CommandSpec>),
    Version,
    VaultList,
    VaultUse(PathBuf),
    VaultCurrent,
    Doctor,
    Modules(Option<(bool, Vec<String>)>),
    List(String),
    Cat(String),
    View(String),
    Outline(String),
    Section {
        note: String,
        heading: String,
    },
    History(History),
    Search(Option<String>),
    Links {
        note: String,
        incoming: bool,
    },
    Tags,
    Open(String),
    Edit {
        kind: EditKind,
        note: String,
    },
    InteractiveEdit(String),
    Patch(String),
    Rename {
        path: String,
        name: String,
    },
    Move {
        path: String,
        folder: String,
    },
    Archive(String),
    ArchiveList,
    Restore(String),
    Recover,
    Mcp,
    Completions(crate::completions::Shell),
    Delete(String),
    Prop(Prop),
    Orphans,
    Unresolved,
    Info(String),
    Attachments(String),
    /// An attachment read whole, by its vault-relative path.
    AttachmentRead(String),
    Attach {
        note: String,
        file: PathBuf,
    },
    Bulk(Bulk),
    Templates,
    Daily {
        append: bool,
    },
    Db(Db),
    Workshop(Workshop),
}

pub enum Workshop {
    List,
    Show(String),
    ShowStory(String),
    New { parent: String, name: String },
    Update(String),
    AddSection { workshop_id: String, name: String },
    NewStory { workshop_id: String, title: String },
    NewPage { story_id: String, title: String },
}

pub enum History {
    List { note: String },
    Show { note: String, id: String },
    Restore { note: String, id: String },
}

/// `amby db`: any database by name.
pub enum Db {
    List,
    Show(String),
    /// The instructions for an agent that works in the database.
    Guide(String),
    /// The text of a row's note.
    Cat {
        database: String,
        row: String,
    },
    /// Formatted Markdown view of a row's note.
    View {
        database: String,
        row: String,
    },
    /// Text added to the end of a row's note (stdin or `--file`).
    Append {
        database: String,
        row: String,
    },
    Rows(String),
    New {
        database: String,
        title: String,
    },
    /// A database in a folder (`.` is the vault root).
    Create {
        parent: String,
        name: String,
    },
    /// A view of a database.
    ViewAdd {
        database: String,
        name: String,
    },
    /// A database's title.
    Rename {
        database: String,
        name: String,
    },
    /// A field's label.
    FieldRename {
        database: String,
        property: String,
        name: String,
    },
    /// A relation field and its inverse between two databases.
    RelationAdd {
        database: String,
        target: String,
        name: String,
        inverse: String,
    },
    /// A field (property) of a database.
    FieldAdd {
        database: String,
        name: String,
    },
    /// An option of a select, multi-select or status field.
    OptionAdd {
        database: String,
        property: String,
        name: String,
    },
    Set {
        database: String,
        row: String,
        name: String,
        values: Vec<String>,
    },
    Delete {
        database: String,
        row: String,
    },
    Link {
        database: String,
        row: String,
        name: String,
        targets: Vec<String>,
    },
}

pub enum Bulk {
    Set { name: String, values: Vec<String> },
    Move { folder: String },
}

pub enum Prop {
    List(String),
    Set {
        note: String,
        name: String,
        values: Vec<String>,
    },
    Style {
        note: String,
        name: String,
    },
    Rename {
        note: String,
        name: String,
        new_name: String,
    },
    Delete {
        note: String,
        name: String,
    },
    Order {
        note: String,
        names: Vec<String>,
    },
}

pub enum WriteAccess {
    Vault,
    Folder(String),
}

#[derive(Default)]
pub struct Options {
    pub vault: Option<PathBuf>,
    pub json: bool,
    pub lang: Option<String>,
    pub props: bool,
    /// `view`: print instead of opening the viewer, or scroll it with the wheel.
    pub plain: bool,
    pub mouse: bool,
    pub file: Option<PathBuf>,
    pub dry_run: bool,
    pub with_dependents: bool,
    pub write_access: Option<WriteAccess>,
    /// `search` filters.
    pub tags: Vec<String>,
    pub properties: Vec<String>,
    pub folder: Option<String>,
    pub limit: Option<usize>,
    /// `prop set` and `prop style`.
    pub property_type: Option<String>,
    pub icon: Option<String>,
    pub settings: Option<String>,
    /// `bulk`: a text query, and the confirmation that the edit may run.
    pub query: Option<String>,
    pub yes: bool,
    /// `attach` and `workshop update`.
    pub name: Option<String>,
    pub no_link: bool,
    /// `attachments read`: write the bytes as they are.
    pub raw: bool,
    /// `db relation add`: at most one target row.
    pub single: bool,
    /// `new` and `daily`: the template to start from.
    pub template: Option<String>,
    /// `daily`: the day, `YYYY-MM-DD`.
    pub date: Option<String>,
    /// `db rows`: `NAME=VALUE` or `NAME!=VALUE` conditions and `NAME[:desc]` orders.
    pub conditions: Vec<String>,
    pub sorts: Vec<String>,
    /// `db new`: `NAME=VALUE` values, and permission to repeat a title.
    pub sets: Vec<String>,
    pub duplicate: bool,
    /// `db set`: the value the cell must hold now (several for a multi-select).
    pub expected: Vec<String>,
    /// `db set`: more `NAME=VALUE` cells of the row, written with it.
    pub also: Vec<String>,
    /// `db set` and `db append`: `NAME=VALUE` cells of the row that must hold these values now.
    pub only_if: Vec<String>,
    /// `db create`: what the database starts with (`empty` or `task-board`).
    pub kind: Option<String>,
    /// `db view add`: the layout, and the property that splits the view into columns.
    pub layout: Option<String>,
    pub group: Option<String>,
    /// `section`: 1-based occurrence of a repeated heading.
    pub occurrence: Option<usize>,
    /// `patch`: exact body fragment to replace, replacement text, and replace-all switch.
    pub old: Option<String>,
    pub new: Option<String>,
    pub all: bool,
    /// `db field add`: the options of a select, multi-select or status field.
    pub choices: Vec<String>,
    /// `db option add`: the colour of the new option (`--group` gives a Status option its group).
    pub color: Option<String>,
    /// `section`: text to add, text to replace the body with, and checklist items to tick or untick.
    pub append: Option<String>,
    pub replace: Option<String>,
    pub check: Vec<usize>,
    pub uncheck: Vec<usize>,
    /// Workshop write arguments.
    pub operation_id: Option<String>,
    pub expected_revision: Option<String>,
    pub workshop_tags: Option<Vec<String>>,
    pub level_id: Option<String>,
    pub order_key: Option<String>,
    pub parent_note_id: Option<String>,
    pub format_id: Option<String>,
}

#[derive(Debug)]
enum Problem {
    UnknownFlag(String),
    MissingFlagValue(&'static str),
    UnexpectedFlagValue(&'static str),
    InvalidFlagValue(&'static str),
    DuplicateFlag(&'static str),
    UnsupportedFlagForCommand(&'static str),
    UnknownCommand(String),
    WrongArity,
    MissingSearchFilter,
    MissingBulkFilter,
    BulkConfirmation,
    FileWithTemplate,
    FileWithValue,
    FileWithNew,
    MissingOld,
    MissingFieldType,
    MissingRequiredFlag(&'static str),
    MissingWorkshopUpdate,
    SectionConflict,
    SectionFile,
    InvalidArguments,
}

pub struct ParseError {
    problem: Problem,
    target: Option<&'static CommandSpec>,
}

impl ParseError {
    pub fn code(&self) -> &'static str {
        match self.problem {
            Problem::InvalidArguments => "invalidArguments",
            _ => "usage",
        }
    }

    pub fn details(&self) -> serde_json::Map<String, serde_json::Value> {
        use serde_json::json;
        use Problem::*;
        let (reason, flag) = match &self.problem {
            UnknownFlag(flag) => ("unknownFlag", Some(flag.as_str())),
            MissingFlagValue(flag) => ("missingFlagValue", Some(*flag)),
            UnexpectedFlagValue(flag) => ("unexpectedFlagValue", Some(*flag)),
            InvalidFlagValue(flag) => ("invalidFlagValue", Some(*flag)),
            DuplicateFlag(flag) => ("duplicateFlag", Some(*flag)),
            UnsupportedFlagForCommand(flag) => ("unsupportedFlagForCommand", Some(*flag)),
            UnknownCommand(_) => ("unknownCommand", None),
            WrongArity | MissingSearchFilter => ("wrongArity", None),
            MissingBulkFilter | BulkConfirmation => ("missingRequiredFlag", None),
            FileWithTemplate => ("conflictingFlags", None),
            FileWithValue => ("conflictingArguments", Some("--file")),
            FileWithNew => ("conflictingFlags", Some("--file")),
            MissingOld => ("missingRequiredFlag", Some("--old")),
            MissingFieldType => ("missingRequiredFlag", Some("--type")),
            MissingRequiredFlag(flag) => ("missingRequiredFlag", Some(*flag)),
            MissingWorkshopUpdate => ("missingRequiredFlag", None),
            SectionConflict => ("conflictingFlags", None),
            SectionFile => ("conflictingFlags", Some("--file")),
            InvalidArguments => return serde_json::Map::new(),
        };
        let mut detail = serde_json::Map::from_iter([
            ("reason".to_owned(), json!(reason)),
            (
                "command".to_owned(),
                json!(self.target.map(|target| target.path)),
            ),
            ("help".to_owned(), json!(self.help_command())),
        ]);
        if let Some(flag) = flag {
            detail.insert("flag".to_owned(), json!(flag));
        }
        if let UnknownCommand(word) = &self.problem {
            detail.insert("word".to_owned(), json!(word));
        }
        if let Some(suggestion) = self.suggestion() {
            detail.insert("suggestion".to_owned(), json!(suggestion));
        }
        detail
    }

    pub fn message(&self, ru: bool) -> Option<String> {
        use Problem::*;
        let (english, russian) = match &self.problem {
            UnknownFlag(flag) => {
                let flag = crate::terminal_field::stderr_field(flag);
                (
                    format!("Unknown option '{flag}'."),
                    format!("Неизвестный параметр «{flag}»."),
                )
            }
            MissingFlagValue(flag) => (
                format!("Option '{flag}' needs a value."),
                format!("Укажите значение параметра «{flag}»."),
            ),
            UnexpectedFlagValue(flag) => (
                format!("Option '{flag}' takes no value."),
                format!("Параметр «{flag}» не принимает значение."),
            ),
            InvalidFlagValue(flag) => {
                let value = help::flag(flag).map_or("", |spec| {
                    if spec.id == Flag::Limit {
                        "1–1000"
                    } else {
                        spec.value
                    }
                });
                (
                    format!("Invalid value for '{flag}'. Expected {value}."),
                    format!("Недопустимое значение параметра «{flag}». Ожидается {value}."),
                )
            }
            DuplicateFlag(flag) => (
                format!("Option '{flag}' can only be used once."),
                format!("Параметр «{flag}» можно указать только один раз."),
            ),
            UnsupportedFlagForCommand(flag) => (
                format!("Option '{flag}' is unavailable for this command."),
                format!("Эта команда не поддерживает параметр «{flag}»."),
            ),
            UnknownCommand(word) => {
                let word = crate::terminal_field::stderr_field(word);
                (
                    format!("Unknown command '{word}'."),
                    format!("Неизвестная команда «{word}»."),
                )
            }
            WrongArity => (
                "Wrong number of arguments.".to_owned(),
                "Неверное количество аргументов.".to_owned(),
            ),
            MissingSearchFilter => (
                "Give search a query or a filter.".to_owned(),
                "Задайте поисковый запрос или фильтр.".to_owned(),
            ),
            MissingBulkFilter => (
                "Give the bulk edit a filter.".to_owned(),
                "Укажите фильтр для массового изменения.".to_owned(),
            ),
            BulkConfirmation => (
                "Give the bulk edit either --dry-run or --yes.".to_owned(),
                "Укажите один флаг для массового изменения: --dry-run или --yes.".to_owned(),
            ),
            FileWithTemplate => (
                "Use either --file or --template.".to_owned(),
                "Укажите один параметр: --file или --template.".to_owned(),
            ),
            FileWithValue => (
                "Use either --file or a positional cell value.".to_owned(),
                "Укажите либо --file, либо значение ячейки в аргументе.".to_owned(),
            ),
            FileWithNew => (
                "Use either --new or --file.".to_owned(),
                "Укажите один параметр: --new или --file.".to_owned(),
            ),
            MissingOld => (
                "Give patch an exact fragment with --old.".to_owned(),
                "Укажите заменяемый фрагмент через --old.".to_owned(),
            ),
            MissingFieldType => (
                "Give the field a type with --type.".to_owned(),
                "Укажите тип поля через --type.".to_owned(),
            ),
            MissingRequiredFlag(flag) => (
                format!("Give this command the required option '{flag}'."),
                format!("Укажите обязательный параметр «{flag}»."),
            ),
            MissingWorkshopUpdate => (
                "Use --name, --tags, or both.".to_owned(),
                "Укажите --name, --tags или оба параметра.".to_owned(),
            ),
            SectionConflict => (
                "Use one of --append, --replace, or --check/--uncheck.".to_owned(),
                "Укажите что-то одно: --append, --replace или --check/--uncheck.".to_owned(),
            ),
            SectionFile => (
                "--file needs --append - or --replace - to say where its text goes.".to_owned(),
                "--file нужен вместе с --append - или --replace -: так видно, куда вставить текст."
                    .to_owned(),
            ),
            InvalidArguments => return None,
        };
        let help = self.help_command();
        let mut message = if ru {
            format!("{russian} Выполните «{help}».")
        } else {
            format!("{english} Run '{help}'.")
        };
        if let Some(suggestion) = self.suggestion() {
            if ru {
                message.push_str(&format!(" Возможно, имелось в виду «{suggestion}»?"));
            } else {
                message.push_str(&format!(" Did you mean '{suggestion}'?"));
            }
        }
        Some(message)
    }

    fn help_command(&self) -> String {
        match self.target {
            Some(target) => format!("amby {} --help", target.path),
            None => "amby --help".to_owned(),
        }
    }

    fn suggestion(&self) -> Option<&'static str> {
        match &self.problem {
            Problem::UnknownFlag(flag) => closest(
                flag.trim_start_matches('-'),
                help::FLAGS
                    .iter()
                    .filter(|flag| help::allows(self.target, flag.id))
                    .map(|flag| (flag.name.trim_start_matches('-'), flag.name)),
            ),
            Problem::UnknownCommand(word) => closest(
                word,
                help::children(self.target.map_or("", |target| target.path)).map(|command| {
                    let name = command.path.rsplit(' ').next().unwrap_or(command.path);
                    (name, command.path)
                }),
            ),
            _ => None,
        }
    }
}

fn closest(
    input: &str,
    candidates: impl Iterator<Item = (&'static str, &'static str)>,
) -> Option<&'static str> {
    fn one_edit(a: &[u8], b: &[u8]) -> bool {
        let start = a.iter().zip(b).take_while(|(a, b)| a == b).count();
        let (a, b) = (&a[start..], &b[start..]);
        match (a, b) {
            ([], []) => true,
            ([a, b, rest_a @ ..], [c, d, rest_b @ ..]) if a == d && b == c && rest_a == rest_b => {
                true
            }
            ([_first, rest @ ..], _) if rest == b => true,
            (_, [_first, rest @ ..]) if a == rest => true,
            ([_first, rest_a @ ..], [_second, rest_b @ ..]) => rest_a == rest_b,
            _ => false,
        }
    }

    let mut matches =
        candidates.filter(|(candidate, _)| one_edit(input.as_bytes(), candidate.as_bytes()));
    let (_, suggestion) = matches.next()?;
    matches.next().is_none().then_some(suggestion)
}

impl Options {
    fn apply(&mut self, flag: &FlagSpec, value: Option<OsString>) -> Result<(), Problem> {
        use Flag::*;
        let invalid = || Problem::InvalidFlagValue(flag.name);
        match flag.id {
            Vault | File => {
                let path = value
                    .filter(|value| !value.is_empty())
                    .ok_or_else(invalid)?
                    .into();
                if flag.id == Vault {
                    self.vault = Some(path);
                } else {
                    self.file = Some(path);
                }
            }
            Json => self.json = true,
            Props => self.props = true,
            Plain => self.plain = true,
            Mouse => self.mouse = true,
            DryRun => self.dry_run = true,
            WithDependents => self.with_dependents = true,
            Yes => self.yes = true,
            NoLink => self.no_link = true,
            Raw => self.raw = true,
            Single => self.single = true,
            Duplicate => self.duplicate = true,
            All => self.all = true,
            AllowWrite => {
                self.write_access = Some(match value {
                    None => WriteAccess::Vault,
                    Some(folder) => WriteAccess::Folder(
                        folder
                            .into_string()
                            .ok()
                            .filter(|folder| !folder.is_empty())
                            .ok_or_else(invalid)?,
                    ),
                });
            }
            Help | Version => {}
            _ => {
                let value = value
                    .and_then(|value| value.into_string().ok())
                    .ok_or_else(invalid)?;
                match flag.id {
                    Lang if crate::language::Language::from_flag(&value).is_some() => {
                        self.lang = Some(value)
                    }
                    Tag if !value.is_empty() => self.tags.push(value),
                    Property if !value.is_empty() => self.properties.push(value),
                    Folder => self.folder = Some(value),
                    Limit => {
                        self.limit = Some(
                            value
                                .parse()
                                .ok()
                                .filter(|n| (1..=1000).contains(n))
                                .ok_or_else(invalid)?,
                        );
                    }
                    Type => self.property_type = Some(value),
                    Icon => self.icon = Some(value),
                    Settings => self.settings = Some(value),
                    Query if !value.trim().is_empty() => self.query = Some(value),
                    Name => self.name = Some(value),
                    OperationId if !value.is_empty() => self.operation_id = Some(value),
                    ExpectedRevision if !value.is_empty() => self.expected_revision = Some(value),
                    WorkshopTags => {
                        self.workshop_tags =
                            Some(serde_json::from_str(&value).map_err(|_| invalid())?);
                    }
                    LevelId if !value.is_empty() => self.level_id = Some(value),
                    OrderKey if !value.is_empty() => self.order_key = Some(value),
                    ParentNoteId if !value.is_empty() => self.parent_note_id = Some(value),
                    FormatId if !value.is_empty() => self.format_id = Some(value),
                    Template if !value.trim().is_empty() => self.template = Some(value),
                    Date => self.date = Some(value),
                    Where => self.conditions.push(value),
                    Sort => self.sorts.push(value),
                    Set => self.sets.push(value),
                    If => self.expected.push(value),
                    Also => self.also.push(value),
                    OnlyIf => self.only_if.push(value),
                    Kind if matches!(value.as_str(), "empty" | "task-board") => {
                        self.kind = Some(value)
                    }
                    Layout => self.layout = Some(value),
                    Group if !value.trim().is_empty() => self.group = Some(value),
                    Occurrence => {
                        self.occurrence =
                            Some(value.parse().ok().filter(|n| *n >= 1).ok_or_else(invalid)?);
                    }
                    Old if !value.is_empty() => self.old = Some(value),
                    New => self.new = Some(value),
                    Choice if !value.trim().is_empty() => self.choices.push(value),
                    Color if !value.trim().is_empty() => self.color = Some(value),
                    Append => self.append = Some(value),
                    Replace => self.replace = Some(value),
                    Check | Uncheck => {
                        let number = value.parse().ok().filter(|n| *n >= 1).ok_or_else(invalid)?;
                        if flag.id == Check {
                            self.check.push(number);
                        } else {
                            self.uncheck.push(number);
                        }
                    }
                    _ => return Err(invalid()),
                }
            }
        }
        Ok(())
    }

    fn validate_workshop(&self, command: &Workshop) -> Result<(), Problem> {
        use Workshop::*;
        let required = |value: &Option<String>, flag| {
            value
                .as_ref()
                .map(|_| ())
                .ok_or(Problem::MissingRequiredFlag(flag))
        };
        match command {
            New { .. } | NewStory { .. } => required(&self.operation_id, "--operation-id"),
            Update(_) | AddSection { .. } => {
                required(&self.expected_revision, "--expected-revision")?;
                required(&self.operation_id, "--operation-id")?;
                if matches!(command, Update(_))
                    && self.name.is_none()
                    && self.workshop_tags.is_none()
                {
                    return Err(Problem::MissingWorkshopUpdate);
                }
                Ok(())
            }
            NewPage { .. } => {
                required(&self.level_id, "--level-id")?;
                required(&self.order_key, "--order-key")
            }
            List | Show(_) | ShowStory(_) => Ok(()),
        }
    }

    fn validate_combination(&self, command: &Command) -> Result<(), Problem> {
        let filters = !self.tags.is_empty() || !self.properties.is_empty() || self.folder.is_some();
        match command {
            Command::Edit {
                kind: EditKind::New,
                ..
            } if self.file.is_some() && self.template.is_some() => Err(Problem::FileWithTemplate),
            Command::Db(Db::Set { values, .. }) if self.file.is_some() && !values.is_empty() => {
                Err(Problem::FileWithValue)
            }
            Command::Search(None) if !filters && self.limit.is_none() => {
                Err(Problem::MissingSearchFilter)
            }
            Command::Bulk(_) if self.dry_run == self.yes => Err(Problem::BulkConfirmation),
            Command::Bulk(_) if !filters && self.query.is_none() => Err(Problem::MissingBulkFilter),
            Command::Db(Db::FieldAdd { .. }) if self.property_type.is_none() => {
                Err(Problem::MissingFieldType)
            }
            Command::Workshop(command) => self.validate_workshop(command),
            Command::Section { .. } => self.validate_section(),
            Command::Patch(_) if self.old.is_none() => Err(Problem::MissingOld),
            Command::Patch(_) if self.new.is_some() && self.file.is_some() => {
                Err(Problem::FileWithNew)
            }
            _ => Ok(()),
        }
    }
}

impl Options {
    /// Whether `section` was told to edit instead of read.
    pub fn edits_section(&self) -> bool {
        self.append.is_some()
            || self.replace.is_some()
            || !self.check.is_empty()
            || !self.uncheck.is_empty()
    }

    /// `section` reads unless it is told to edit; one kind of edit at a time, and `--file` only
    /// where an edit says its text comes from there.
    fn validate_section(&self) -> Result<(), Problem> {
        let items = !self.check.is_empty() || !self.uncheck.is_empty();
        let kinds = [self.append.is_some(), self.replace.is_some(), items];
        if kinds.iter().filter(|kind| **kind).count() > 1 {
            return Err(Problem::SectionConflict);
        }
        let text = self.append.as_deref().or(self.replace.as_deref());
        match (&self.file, text) {
            (Some(_), Some("-")) | (None, _) => Ok(()),
            (Some(_), _) => Err(Problem::SectionFile),
        }
    }
}

fn flag_value(
    flag: &FlagSpec,
    inline: Option<&OsStr>,
    args: &mut std::iter::Peekable<impl Iterator<Item = OsString>>,
) -> Result<Option<OsString>, Problem> {
    if let Some(value) = inline {
        return match flag.arity {
            Arity::Switch => Err(Problem::UnexpectedFlagValue(flag.name)),
            _ => Ok(Some(value.into())),
        };
    }
    match flag.arity {
        Arity::Switch | Arity::OptionalInline => Ok(None),
        Arity::Once | Arity::Last | Arity::Many => {
            let present = args.peek().is_some_and(|next| {
                let encoded = next.as_encoded_bytes();
                if matches!(flag.id, Flag::File | Flag::Vault) {
                    !encoded.starts_with(b"-")
                } else {
                    !encoded.starts_with(b"--")
                }
            });
            if present {
                Ok(args.next())
            } else {
                Err(Problem::MissingFlagValue(flag.name))
            }
        }
    }
}

pub fn parse(args: impl IntoIterator<Item = OsString>) -> (Options, Result<Command, ParseError>) {
    let mut options = Options::default();
    let mut args = args.into_iter().peekable();
    let mut positional = Vec::new();
    let mut positional_only = false;
    let mut wants_help = false;
    let mut seen: Vec<&FlagSpec> = Vec::new();
    let mut problem = None;
    while let Some(arg) = args.next() {
        let encoded = arg.as_encoded_bytes();
        if positional_only || encoded == b"-" || !encoded.starts_with(b"-") {
            positional.push(arg);
            continue;
        }
        if arg == "--" {
            positional_only = true;
            continue;
        }
        let (name, inline) = match encoded.iter().position(|byte| *byte == b'=') {
            // SAFETY: Both slices come from this OsString and split at the ASCII "="
            // substring, which is an encoding boundary even for non-Unicode paths.
            Some(separator) => unsafe {
                (
                    OsStr::from_encoded_bytes_unchecked(&encoded[..separator]),
                    Some(OsStr::from_encoded_bytes_unchecked(
                        &encoded[separator + 1..],
                    )),
                )
            },
            None => (arg.as_os_str(), None),
        };
        let Some(name) = name.to_str() else {
            problem.get_or_insert(Problem::InvalidArguments);
            continue;
        };
        let Some(flag) = help::flag(name) else {
            problem.get_or_insert_with(|| Problem::UnknownFlag(name.to_owned()));
            continue;
        };
        let repeated = matches!(flag.arity, Arity::Once | Arity::OptionalInline)
            && seen.iter().any(|previous| previous.id == flag.id);
        seen.push(flag);
        let result = flag_value(flag, inline, &mut args).and_then(|value| {
            if repeated {
                return Err(Problem::DuplicateFlag(flag.name));
            }
            match flag.id {
                Flag::Help => wants_help = true,
                Flag::Version => positional.push("version".into()),
                _ => {}
            }
            options.apply(flag, value)
        });
        if let Err(issue) = result {
            // Keep scanning so a later --json selects the error envelope.
            problem.get_or_insert(issue);
        }
    }

    let help_verb = positional.first().is_some_and(|word| word == "help");
    let topic = if help_verb {
        &positional[1..]
    } else {
        &positional
    };
    let target = match topic {
        // With only two operands, "add" can be the database name.
        [db, view, add, _]
            if !wants_help && !help_verb && db == "db" && view == "view" && add == "add" =>
        {
            help::context(&topic[..2])
        }
        _ => help::context(topic),
    };
    let command = finish_parse(
        &options, topic, target, wants_help, help_verb, &seen, problem,
    )
    .map_err(|problem| ParseError { problem, target });
    (options, command)
}

fn finish_parse(
    options: &Options,
    topic: &[OsString],
    target: Option<&'static CommandSpec>,
    wants_help: bool,
    help_verb: bool,
    seen: &[&FlagSpec],
    problem: Option<Problem>,
) -> Result<Command, Problem> {
    if let Some(problem) = problem {
        return Err(problem);
    }
    let depth = target.map_or(0, |command| command.path.split_whitespace().count());
    let unknown_word = topic
        .get(depth)
        .filter(|_| help_verb || target.is_none_or(|command| command.arguments.is_none()));
    if let Some(word) = unknown_word {
        return Err(Problem::UnknownCommand(
            word.to_str().ok_or(Problem::InvalidArguments)?.to_owned(),
        ));
    }
    if help_verb || wants_help {
        return Ok(Command::Help(target));
    }
    if let Some(flag) = seen.iter().find(|flag| !help::allows(target, flag.id)) {
        return Err(Problem::UnsupportedFlagForCommand(flag.name));
    }
    let command = parse_command(topic).map_err(|code| {
        if code == "invalidArguments" {
            Problem::InvalidArguments
        } else {
            Problem::WrongArity
        }
    })?;
    options.validate_combination(&command)?;
    Ok(command)
}

fn parse_command(args: &[OsString]) -> Result<Command, &'static str> {
    use Command::*;
    let text = |arg: &OsString| arg.to_str().map(str::to_owned).ok_or("invalidArguments");
    match args {
        [first, second, path] if first == "vault" && second == "use" => Ok(VaultUse(path.into())),
        _ => {
            let words: Vec<&str> = args
                .iter()
                .map(|arg| arg.to_str().ok_or("invalidArguments"))
                .collect::<Result<_, _>>()?;
            match words.as_slice() {
                [] => Ok(Help(None)),
                ["version"] => Ok(Version),
                ["vault", "list"] => Ok(VaultList),
                ["vault", "current"] => Ok(VaultCurrent),
                ["doctor"] => Ok(Doctor),
                ["modules"] => Ok(Modules(None)),
                ["modules", verb @ ("enable" | "disable"), ids @ ..] if !ids.is_empty() => {
                    Ok(Modules(Some((
                        *verb == "enable",
                        ids.iter().map(|id| (*id).into()).collect(),
                    ))))
                }
                ["ls"] => Ok(List(String::new())),
                ["ls", _] => Ok(List(text(&args[1])?)),
                ["cat", _] => Ok(Cat(text(&args[1])?)),
                ["view", _] => Ok(View(text(&args[1])?)),
                ["outline", note] => Ok(Outline((*note).into())),
                ["section", note, heading] => Ok(Section {
                    note: (*note).into(),
                    heading: (*heading).into(),
                }),
                ["history", "list", note] => Ok(History(self::History::List {
                    note: (*note).into(),
                })),
                ["history", "show", note, id] => Ok(History(self::History::Show {
                    note: (*note).into(),
                    id: (*id).into(),
                })),
                ["history", "restore", note, id] => Ok(History(self::History::Restore {
                    note: (*note).into(),
                    id: (*id).into(),
                })),
                ["search"] => Ok(Search(None)),
                ["search", _] => Ok(Search(Some(text(&args[1])?))),
                [direction @ ("links" | "backlinks"), _] => Ok(Links {
                    note: text(&args[1])?,
                    incoming: *direction == "backlinks",
                }),
                ["tags"] => Ok(Tags),
                ["open", _] => Ok(Open(text(&args[1])?)),
                ["new", note] => Ok(Edit {
                    kind: EditKind::New,
                    note: (*note).to_owned(),
                }),
                ["append", note] => Ok(Edit {
                    kind: EditKind::Append,
                    note: (*note).to_owned(),
                }),
                ["write", note] => Ok(Edit {
                    kind: EditKind::Write,
                    note: (*note).to_owned(),
                }),
                ["edit", note] => Ok(InteractiveEdit((*note).to_owned())),
                ["patch", note] => Ok(Patch((*note).to_owned())),
                ["rename", path, name] => Ok(Rename {
                    path: (*path).into(),
                    name: (*name).into(),
                }),
                ["move", path, folder] => Ok(Move {
                    path: (*path).into(),
                    folder: (*folder).into(),
                }),
                ["archive", "list"] => Ok(ArchiveList),
                ["archive", path] => Ok(Archive((*path).into())),
                ["restore", path] => Ok(Restore((*path).into())),
                ["recover"] => Ok(Recover),
                ["delete", path] => Ok(Delete((*path).into())),
                ["orphans"] => Ok(Orphans),
                ["unresolved"] => Ok(Unresolved),
                ["info", note] => Ok(Info((*note).into())),
                ["attachments", "read", path] => Ok(AttachmentRead((*path).into())),
                ["attachments", note] => Ok(Attachments((*note).into())),
                ["attach", note, _] => Ok(Attach {
                    note: (*note).into(),
                    file: args[2].clone().into(),
                }),
                ["prop", "order", note, names @ ..] if !names.is_empty() => {
                    Ok(Prop(self::Prop::Order {
                        note: (*note).into(),
                        names: names.iter().map(|name| (*name).to_owned()).collect(),
                    }))
                }
                ["bulk", "set", name, values @ ..] => Ok(Bulk(self::Bulk::Set {
                    name: (*name).into(),
                    values: values.iter().map(|value| (*value).to_owned()).collect(),
                })),
                ["bulk", "move", folder] => Ok(Bulk(self::Bulk::Move {
                    folder: (*folder).into(),
                })),
                ["prop", "list", note] => Ok(Prop(self::Prop::List((*note).into()))),
                ["prop", "set", note, name, values @ ..] => Ok(Prop(self::Prop::Set {
                    note: (*note).into(),
                    name: (*name).into(),
                    values: values.iter().map(|value| (*value).to_owned()).collect(),
                })),
                ["prop", "style", note, name] => Ok(Prop(self::Prop::Style {
                    note: (*note).into(),
                    name: (*name).into(),
                })),
                ["prop", "rename", note, name, new_name] => Ok(Prop(self::Prop::Rename {
                    note: (*note).into(),
                    name: (*name).into(),
                    new_name: (*new_name).into(),
                })),
                ["prop", "delete", note, name] => Ok(Prop(self::Prop::Delete {
                    note: (*note).into(),
                    name: (*name).into(),
                })),
                ["templates"] => Ok(Templates),
                ["daily"] => Ok(Daily { append: false }),
                ["daily", "append"] => Ok(Daily { append: true }),
                ["workshop", "list"] => Ok(Workshop(self::Workshop::List)),
                ["workshop", "show", id] => Ok(Workshop(self::Workshop::Show((*id).into()))),
                ["workshop", "story", "show", id] => {
                    Ok(Workshop(self::Workshop::ShowStory((*id).into())))
                }
                ["workshop", "new", parent, name] => Ok(Workshop(self::Workshop::New {
                    parent: (*parent).into(),
                    name: (*name).into(),
                })),
                ["workshop", "update", id] => Ok(Workshop(self::Workshop::Update((*id).into()))),
                ["workshop", "section", "add", id, name] => {
                    Ok(Workshop(self::Workshop::AddSection {
                        workshop_id: (*id).into(),
                        name: (*name).into(),
                    }))
                }
                ["workshop", "story", "new", id, title] => Ok(Workshop(self::Workshop::NewStory {
                    workshop_id: (*id).into(),
                    title: (*title).into(),
                })),
                ["workshop", "page", "new", id, title] => Ok(Workshop(self::Workshop::NewPage {
                    story_id: (*id).into(),
                    title: (*title).into(),
                })),
                ["db", "list"] => Ok(Db(self::Db::List)),
                ["db", "show", database] => Ok(Db(self::Db::Show((*database).into()))),
                ["db", "guide", database] => Ok(Db(self::Db::Guide((*database).into()))),
                ["db", "cat", database, row] => Ok(Db(self::Db::Cat {
                    database: (*database).into(),
                    row: (*row).into(),
                })),
                ["db", "append", database, row] => Ok(Db(self::Db::Append {
                    database: (*database).into(),
                    row: (*row).into(),
                })),
                ["db", "rows", database] => Ok(Db(self::Db::Rows((*database).into()))),
                ["db", "new", database, title] => Ok(Db(self::Db::New {
                    database: (*database).into(),
                    title: (*title).into(),
                })),
                ["db", "create", parent, name] => Ok(Db(self::Db::Create {
                    parent: (*parent).into(),
                    name: (*name).into(),
                })),
                ["db", "view", "add", database, name] => Ok(Db(self::Db::ViewAdd {
                    database: (*database).into(),
                    name: (*name).into(),
                })),
                ["db", "rename", database, name] => Ok(Db(self::Db::Rename {
                    database: (*database).into(),
                    name: (*name).into(),
                })),
                ["db", "field", "rename", database, property, name] => {
                    Ok(Db(self::Db::FieldRename {
                        database: (*database).into(),
                        property: (*property).into(),
                        name: (*name).into(),
                    }))
                }
                ["db", "relation", "add", database, target, name, inverse] => {
                    Ok(Db(self::Db::RelationAdd {
                        database: (*database).into(),
                        target: (*target).into(),
                        name: (*name).into(),
                        inverse: (*inverse).into(),
                    }))
                }
                ["db", "field", "add", database, name] => Ok(Db(self::Db::FieldAdd {
                    database: (*database).into(),
                    name: (*name).into(),
                })),
                ["db", "option", "add", database, property, name] => Ok(Db(self::Db::OptionAdd {
                    database: (*database).into(),
                    property: (*property).into(),
                    name: (*name).into(),
                })),
                ["db", "view", database, row] => Ok(Db(self::Db::View {
                    database: (*database).into(),
                    row: (*row).into(),
                })),
                ["db", "set", database, row, name, values @ ..] => Ok(Db(self::Db::Set {
                    database: (*database).into(),
                    row: (*row).into(),
                    name: (*name).into(),
                    values: values.iter().map(|value| (*value).to_owned()).collect(),
                })),
                ["db", "delete", database, row] => Ok(Db(self::Db::Delete {
                    database: (*database).into(),
                    row: (*row).into(),
                })),
                ["db", "link", database, row, name, targets @ ..] => Ok(Db(self::Db::Link {
                    database: (*database).into(),
                    row: (*row).into(),
                    name: (*name).into(),
                    targets: targets.iter().map(|target| (*target).to_owned()).collect(),
                })),
                ["mcp"] => Ok(Mcp),
                ["completions", shell] => crate::completions::Shell::parse(shell)
                    .map(Completions)
                    .ok_or("usage"),
                _ => Err("usage"),
            }
        }
    }
}
