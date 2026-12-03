//! TTY-aware column alignment and subtle styling for human terminal output.
//! Redirected/piped output bypasses this module and keeps the byte-exact TSV contract.

use std::fmt::Write as _;

use serde_json::Value;
use unicode_width::{UnicodeWidthChar, UnicodeWidthStr};

use crate::args::{Command, Db, Prop};
use crate::terminal_field::sanitize_terminal_field;

const MIN_TABLE_WIDTH: usize = 60;
const MAX_TABLE_WIDTH: usize = 140;
const DEFAULT_TABLE_WIDTH: usize = 100;

#[derive(Clone, Copy)]
pub enum TableKind {
    DbRows,
    DbShow,
    PropList,
    Info,
    Search,
}

impl TableKind {
    pub fn for_command(command: &Command) -> Option<Self> {
        match command {
            Command::Db(Db::Rows(_)) => Some(Self::DbRows),
            Command::Db(Db::Show(_)) => Some(Self::DbShow),
            Command::Prop(Prop::List(_)) => Some(Self::PropList),
            Command::Info(_) => Some(Self::Info),
            Command::Search(_) => Some(Self::Search),
            _ => None,
        }
    }
}

pub fn terminal_width() -> usize {
    crossterm::terminal::size()
        .map(|(columns, _)| usize::from(columns))
        .unwrap_or(DEFAULT_TABLE_WIDTH)
        .clamp(MIN_TABLE_WIDTH, MAX_TABLE_WIDTH)
}

/// Format a command's result for an interactive TTY.
pub fn render(kind: TableKind, data: &Value, width: usize, color: bool, ru: bool) -> String {
    let width = width.clamp(MIN_TABLE_WIDTH, MAX_TABLE_WIDTH);
    match kind {
        TableKind::DbRows => render_db_rows(data, width, color, ru),
        TableKind::DbShow => render_db_show(data, width, color, ru),
        TableKind::PropList => render_prop_list(data, width, color, ru),
        TableKind::Info => render_info(data, width, color, ru),
        TableKind::Search => render_search(data, width, color, ru),
    }
}

#[derive(Clone, Copy)]
enum Style {
    Plain,
    Header,
    Dim,
    Bold,
    Pill(OptionColor),
}

#[derive(Clone, Copy)]
enum OptionColor {
    Default,
    Gray,
    Brown,
    Orange,
    Yellow,
    Green,
    Blue,
    Purple,
    Pink,
    Red,
}

impl OptionColor {
    fn parse(name: &str) -> Self {
        match name.to_ascii_lowercase().as_str() {
            "gray" | "grey" => Self::Gray,
            "brown" => Self::Brown,
            "orange" => Self::Orange,
            "yellow" => Self::Yellow,
            "green" => Self::Green,
            "blue" => Self::Blue,
            "purple" => Self::Purple,
            "pink" => Self::Pink,
            "red" => Self::Red,
            _ => Self::Default,
        }
    }

    fn guess_status(value: &str) -> Self {
        let lower = value.trim().to_lowercase();
        if matches!(
            lower.as_str(),
            "done" | "completed" | "complete" | "closed" | "готово" | "завершено"
        ) {
            Self::Green
        } else if matches!(
            lower.as_str(),
            "in progress" | "active" | "doing" | "working" | "в работе" | "активно"
        ) {
            Self::Yellow
        } else if matches!(
            lower.as_str(),
            "review" | "in review" | "testing" | "проверка" | "на проверке"
        ) {
            Self::Blue
        } else if matches!(
            lower.as_str(),
            "blocked" | "failed" | "error" | "заблокировано" | "ошибка"
        ) {
            Self::Red
        } else {
            Self::Gray
        }
    }

    fn ansi_prefix(self) -> &'static str {
        match self {
            Self::Default => "\x1b[36m",
            Self::Gray => "\x1b[90m",
            Self::Brown | Self::Orange | Self::Yellow => "\x1b[33m",
            Self::Green => "\x1b[32m",
            Self::Blue => "\x1b[34m",
            Self::Purple | Self::Pink => "\x1b[35m",
            Self::Red => "\x1b[31m",
        }
    }
}

struct Cell {
    text: String,
    style: Style,
}

impl Cell {
    fn plain(text: impl AsRef<str>) -> Self {
        Self {
            text: sanitize_terminal_field(text.as_ref()),
            style: Style::Plain,
        }
    }

    fn dim(text: impl AsRef<str>) -> Self {
        Self {
            text: sanitize_terminal_field(text.as_ref()),
            style: Style::Dim,
        }
    }

    fn bold(text: impl AsRef<str>) -> Self {
        Self {
            text: sanitize_terminal_field(text.as_ref()),
            style: Style::Bold,
        }
    }

    fn pill(text: impl AsRef<str>, tone: OptionColor) -> Self {
        let clean = sanitize_terminal_field(text.as_ref());
        let text = if clean.is_empty() {
            String::new()
        } else {
            format!("[{clean}]")
        };
        Self {
            text,
            style: Style::Pill(tone),
        }
    }
}

fn paint(text: &str, style: Style, color: bool) -> String {
    if !color || text.is_empty() {
        return text.to_owned();
    }
    match style {
        Style::Plain => text.to_owned(),
        Style::Header => format!("\x1b[1;36m{text}\x1b[0m"),
        Style::Dim => format!("\x1b[2m{text}\x1b[0m"),
        Style::Bold => format!("\x1b[1m{text}\x1b[0m"),
        Style::Pill(tone) => format!("{}{text}\x1b[0m", tone.ansi_prefix()),
    }
}

fn truncate_width(text: &str, max_width: usize) -> String {
    if text.width() <= max_width {
        return text.to_owned();
    }
    if max_width == 0 {
        return String::new();
    }
    if max_width == 1 {
        return "…".to_owned();
    }
    let mut out = String::new();
    let mut used = 0;
    let limit = max_width - 1;
    for ch in text.chars() {
        let ch_width = ch.width().unwrap_or(0);
        if used + ch_width > limit {
            break;
        }
        out.push(ch);
        used += ch_width;
    }
    out.push('…');
    out
}

fn fit_columns(
    natural: &[usize],
    min_widths: &[usize],
    total_width: usize,
    gap: usize,
) -> Vec<usize> {
    let cols = natural.len();
    if cols == 0 {
        return Vec::new();
    }
    let separators = gap * cols.saturating_sub(1);
    let budget = total_width.saturating_sub(separators);
    let mut widths = natural.to_vec();
    let mut sum: usize = widths.iter().sum();
    if sum <= budget {
        return widths;
    }
    // Shrink columns that exceed their minimums, starting from the widest ones.
    while sum > budget {
        let Some((index, _)) = widths
            .iter()
            .enumerate()
            .filter(|(i, width)| **width > min_widths[*i])
            .max_by_key(|(_, width)| **width)
        else {
            break;
        };
        widths[index] -= 1;
        sum -= 1;
    }
    // If the terminal is still narrower than the sum of minimums, trim the widest column.
    while sum > budget {
        let Some((index, _)) = widths
            .iter()
            .enumerate()
            .filter(|(_, width)| **width > 1)
            .max_by_key(|(_, width)| **width)
        else {
            break;
        };
        widths[index] -= 1;
        sum -= 1;
    }
    widths
}

fn render_table(
    headers: &[&str],
    rows: &[Vec<Cell>],
    min_widths: &[usize],
    width: usize,
    color: bool,
) -> String {
    let cols = headers.len();
    let gap = 2;
    let clean_headers: Vec<String> = headers.iter().map(|h| sanitize_terminal_field(h)).collect();
    let mut natural: Vec<usize> = clean_headers.iter().map(|h| h.width()).collect();
    for row in rows {
        for (i, cell) in row.iter().enumerate().take(cols) {
            natural[i] = natural[i].max(cell.text.width());
        }
    }
    let widths = fit_columns(&natural, min_widths, width, gap);

    let mut out = String::new();
    let gap_str = " ".repeat(gap);
    for (i, header) in clean_headers.iter().enumerate() {
        if i > 0 {
            out.push_str(&gap_str);
        }
        let clipped = truncate_width(header, widths[i]);
        let pad = widths[i].saturating_sub(clipped.width());
        out.push_str(&paint(&clipped, Style::Header, color));
        if i + 1 < cols {
            out.push_str(&" ".repeat(pad));
        }
    }
    out.push('\n');

    let rule_len = (widths.iter().sum::<usize>() + gap * cols.saturating_sub(1)).min(width);
    out.push_str(&paint(&"─".repeat(rule_len), Style::Dim, color));
    out.push('\n');

    for row in rows {
        for (i, cell) in row.iter().enumerate().take(cols) {
            if i > 0 {
                out.push_str(&gap_str);
            }
            let clipped = truncate_width(&cell.text, widths[i]);
            let pad = widths[i].saturating_sub(clipped.width());
            out.push_str(&paint(&clipped, cell.style, color));
            if i + 1 < cols {
                out.push_str(&" ".repeat(pad));
            }
        }
        out.push('\n');
    }
    out
}

fn plain_value(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(text) => text.clone(),
        Value::Array(items) => items.iter().map(plain_value).collect::<Vec<_>>().join(", "),
        other => other.to_string(),
    }
}

fn is_status_column(name: &str) -> bool {
    let lower = name.trim().to_lowercase();
    matches!(lower.as_str(), "status" | "статус" | "state" | "состояние")
}

pub fn render_db_rows(data: &Value, width: usize, color: bool, ru: bool) -> String {
    let rows = data["rows"].as_array().map_or(&[][..], Vec::as_slice);
    let mut columns: Vec<String> = Vec::new();
    for row in rows {
        if let Some(display) = row["display"].as_object() {
            for key in display.keys() {
                if !columns.contains(key) {
                    columns.push(key.clone());
                }
            }
        }
    }
    // Keep Status right after Title so task boards scan left-to-right.
    if let Some(pos) = columns.iter().position(|name| is_status_column(name)) {
        let status = columns.remove(pos);
        columns.insert(0, status);
    }
    // Cap extra columns so the table remains readable at 80–120 columns.
    let max_extra = if width >= 110 { 4 } else { 3 };
    let extra_overflow = columns.len() > max_extra;
    columns.truncate(max_extra);

    let handle_header = if ru { "ID" } else { "Handle" };
    let title_header = if ru { "Заголовок" } else { "Title" };
    let mut headers: Vec<&str> = vec![handle_header, title_header];
    for col in &columns {
        headers.push(col.as_str());
    }
    let more_header = if ru { "Ещё" } else { "More" };
    if extra_overflow {
        headers.push(more_header);
    }

    let mut min_widths = vec![6, 14];
    min_widths.extend(std::iter::repeat_n(8, columns.len()));
    if extra_overflow {
        min_widths.push(8);
    }

    let mut table_rows = Vec::with_capacity(rows.len());
    for row in rows {
        let handle = row["handle"].as_str().unwrap_or_default();
        let title = row["title"].as_str().unwrap_or_default();
        let display = row["display"].as_object();
        let mut cells = vec![Cell::dim(handle), Cell::bold(title)];
        for col in &columns {
            let value = display
                .and_then(|map| map.get(col))
                .map(plain_value)
                .unwrap_or_default();
            if is_status_column(col) && !value.is_empty() {
                let tone = OptionColor::guess_status(&value);
                cells.push(Cell::pill(&value, tone));
            } else {
                cells.push(Cell::plain(&value));
            }
        }
        if extra_overflow {
            let extra = display
                .into_iter()
                .flatten()
                .filter(|(k, _)| !columns.contains(*k))
                .map(|(k, v)| format!("{k}={}", plain_value(v)))
                .collect::<Vec<_>>()
                .join(", ");
            cells.push(Cell::dim(extra));
        }
        table_rows.push(cells);
    }

    let mut out = if table_rows.is_empty() {
        String::new()
    } else {
        render_table(&headers, &table_rows, &min_widths, width, color)
    };
    if data["truncated"] == true {
        let (shown, total) = (rows.len(), &data["totalCount"]);
        let note = if ru {
            format!("# Показано строк: {shown} из {total}. Добавьте --limit N (до 1000) или --where, чтобы увидеть остальные.\n")
        } else {
            format!("# {shown} of {total} rows shown. Add --limit N (up to 1000) or --where to see the rest.\n")
        };
        out.push_str(&paint(&note, Style::Dim, color));
    }
    out
}

pub fn render_db_show(data: &Value, width: usize, color: bool, ru: bool) -> String {
    let mut out = String::new();
    let name = sanitize_terminal_field(data["database"]["name"].as_str().unwrap_or_default());
    let path = sanitize_terminal_field(data["database"]["path"].as_str().unwrap_or_default());
    let _ = write!(
        out,
        "{}  {}",
        paint(&name, Style::Bold, color),
        paint(&path, Style::Dim, color)
    );
    if data["locked"] == true {
        let badge = if ru {
            "[только чтение]"
        } else {
            "[locked]"
        };
        let _ = write!(
            out,
            "  {}",
            paint(badge, Style::Pill(OptionColor::Yellow), color)
        );
    }
    out.push('\n');

    let properties = data["properties"].as_array().map_or(&[][..], Vec::as_slice);
    if properties.is_empty() {
        return out;
    }
    out.push('\n');
    let headers = if ru {
        ["Свойство", "Тип", "Варианты"]
    } else {
        ["Property", "Type", "Options"]
    };
    let mut rows = Vec::with_capacity(properties.len());
    for property in properties {
        let prop_name = property["name"].as_str().unwrap_or_default();
        let prop_type = property["type"].as_str().unwrap_or_default();
        let options: Vec<_> = property["config"]["options"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|option| option["name"].as_str())
            .collect();
        rows.push(vec![
            Cell::plain(prop_name),
            Cell::dim(prop_type),
            Cell::plain(options.join(", ")),
        ]);
    }
    out.push_str(&render_table(&headers, &rows, &[10, 8, 12], width, color));
    out
}

fn property_option_color(property: &Value, value: &str) -> Option<OptionColor> {
    let colors = property["settings"]["colors"].as_object()?;
    let tone = colors
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(value))
        .and_then(|(_, tone)| tone.as_str())?;
    Some(OptionColor::parse(tone))
}

pub fn render_prop_list(data: &Value, width: usize, color: bool, ru: bool) -> String {
    let properties = data["properties"].as_array().map_or(&[][..], Vec::as_slice);
    if properties.is_empty() {
        return String::new();
    }
    let headers = if ru {
        ["Свойство", "Тип", "Значение"]
    } else {
        ["Property", "Type", "Value"]
    };
    let mut rows = Vec::with_capacity(properties.len());
    for property in properties {
        let name = property["name"].as_str().unwrap_or_default();
        let kind = property["type"].as_str().unwrap_or_default();
        let value = match property["items"].as_array() {
            Some(items) if !items.is_empty() => items
                .iter()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join(", "),
            _ => property["value"].as_str().unwrap_or_default().to_owned(),
        };
        let value_cell = if !value.is_empty() && matches!(kind, "status" | "select") {
            let tone = property_option_color(property, &value)
                .unwrap_or_else(|| OptionColor::guess_status(&value));
            Cell::pill(&value, tone)
        } else {
            Cell::plain(&value)
        };
        rows.push(vec![Cell::plain(name), Cell::dim(kind), value_cell]);
    }
    render_table(&headers, &rows, &[10, 8, 12], width, color)
}

pub fn render_info(data: &Value, width: usize, color: bool, ru: bool) -> String {
    let path = sanitize_terminal_field(data["path"].as_str().unwrap_or_default());
    let tags = data["tags"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect::<Vec<_>>()
        .join(", ");
    let links = if ru {
        format!(
            "{} исх., {} вх., {} битых",
            data["links"]["outgoing"], data["links"]["incoming"], data["links"]["unresolved"]
        )
    } else {
        format!(
            "{} out, {} in, {} unresolved",
            data["links"]["outgoing"], data["links"]["incoming"], data["links"]["unresolved"]
        )
    };
    let attachments = if ru {
        format!(
            "{} (отсутствует: {})",
            data["attachments"]["count"], data["attachments"]["missing"]
        )
    } else {
        format!(
            "{} ({} missing)",
            data["attachments"]["count"], data["attachments"]["missing"]
        )
    };
    let pairs: [(&str, String); 7] = if ru {
        [
            ("ID", data["noteId"].as_str().unwrap_or("-").to_owned()),
            ("Размер", format!("{} Б", data["size"])),
            ("Слова", data["words"].to_string()),
            ("Теги", tags),
            ("Ссылки", links),
            ("Свойства", data["properties"].to_string()),
            ("Вложения", attachments),
        ]
    } else {
        [
            ("ID", data["noteId"].as_str().unwrap_or("-").to_owned()),
            ("Size", format!("{} B", data["size"])),
            ("Words", data["words"].to_string()),
            ("Tags", tags),
            ("Links", links),
            ("Properties", data["properties"].to_string()),
            ("Attachments", attachments),
        ]
    };

    let mut out = format!("{}\n", paint(&path, Style::Bold, color));
    let label_width = pairs
        .iter()
        .map(|(label, _)| label.width())
        .max()
        .unwrap_or(0);
    let value_budget = width.saturating_sub(label_width + 2);
    for (label, value) in pairs {
        let pad = label_width.saturating_sub(label.width());
        let clean = truncate_width(&sanitize_terminal_field(&value), value_budget);
        let _ = writeln!(
            out,
            "{}{}  {}",
            paint(label, Style::Dim, color),
            " ".repeat(pad),
            clean
        );
    }
    out
}

pub fn render_search(data: &Value, width: usize, color: bool, ru: bool) -> String {
    let results = data["results"].as_array().map_or(&[][..], Vec::as_slice);
    if results.is_empty() {
        return String::new();
    }
    let headers = if ru {
        ["Путь", "Заголовок"]
    } else {
        ["Path", "Title"]
    };
    let rows: Vec<Vec<Cell>> = results
        .iter()
        .map(|hit| {
            let path = hit["path"].as_str().unwrap_or_default();
            let title = hit["title"].as_str().unwrap_or_default();
            vec![Cell::plain(path), Cell::dim(title)]
        })
        .collect();
    render_table(&headers, &rows, &[16, 12], width, color)
}

/// Line up the tab-separated text of other commands (`doctor`, `history list`,
/// `outline`, `links`, `tags`…) on a terminal. Fields are already escaped, so a tab
/// always separates columns. A line's last field is never padded, and lines without
/// tabs stay as they are.
pub fn align_tab_columns(text: &str) -> String {
    const GAP: usize = 2;
    let mut widths: Vec<usize> = Vec::new();
    for line in text.lines() {
        let fields: Vec<&str> = line.split('\t').collect();
        for (index, field) in fields.iter().enumerate().take(fields.len() - 1) {
            if widths.len() <= index {
                widths.push(0);
            }
            widths[index] = widths[index].max(field.width());
        }
    }
    let mut out = String::with_capacity(text.len());
    for line in text.split_inclusive('\n') {
        let (line, end) = line
            .strip_suffix('\n')
            .map_or((line, ""), |line| (line, "\n"));
        let fields: Vec<&str> = line.split('\t').collect();
        for (index, field) in fields.iter().enumerate() {
            out.push_str(field);
            if index + 1 < fields.len() {
                out.push_str(&" ".repeat(widths[index] - field.width() + GAP));
            }
        }
        out.push_str(end);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn tab_columns_align_by_display_width_and_keep_lines_without_tabs() {
        let text = "Хранилище\tD:\\Vault\nИсточник выбора\tamby vault use\nfree text\n\nid\t2026\tcli-edit\n";
        assert_eq!(
            align_tab_columns(text),
            "Хранилище        D:\\Vault\nИсточник выбора  amby vault use\nfree text\n\nid               2026  cli-edit\n"
        );
        assert_eq!(align_tab_columns("a\tb"), "a  b");
    }

    #[test]
    fn db_rows_aligns_at_80_and_120_columns_and_respects_no_color() {
        let data = json!({
            "rows": [
                {
                    "handle": "01J001",
                    "title": "Ship \"Stage 5\" formatting",
                    "display": { "Assignee": "Alice", "Status": "In Progress" }
                },
                {
                    "handle": "01J002",
                    "title": "Подготовить заметку",
                    "display": { "Assignee": "Боб", "Status": "Done" }
                }
            ],
            "truncated": false,
            "totalCount": 2
        });

        let plain80 = render_db_rows(&data, 80, false, false);
        assert!(!plain80.contains('\x1b'), "{plain80}");
        assert!(plain80.contains("Handle"), "{plain80}");
        assert!(plain80.contains("Ship \"Stage 5\" formatting"), "{plain80}");
        assert!(plain80.contains("[In Progress]"), "{plain80}");
        assert!(plain80.contains("[Done]"), "{plain80}");
        for line in plain80.lines() {
            assert!(
                line.width() <= 80,
                "line too wide ({}): {line}",
                line.width()
            );
        }

        let colored = render_db_rows(&data, 120, true, false);
        assert!(colored.contains("\x1b[1;36m"), "{colored}");
        assert!(colored.contains("\x1b[32m[Done]\x1b[0m"), "{colored}");
    }

    #[test]
    fn table_sanitizes_bidi_and_controls_and_truncates_narrow_columns() {
        let data = json!({
            "results": [
                {
                    "path": "Projects/VeryLongFolderName/VeryLongNoteTitleWithManyCharactersAndDetails.md",
                    "title": "Safe \u{202e}spoof\t\x1b[31m"
                }
            ]
        });
        let rendered = render_search(&data, 80, false, false);
        assert!(!rendered.contains('\x1b'), "{rendered}");
        assert!(!rendered.contains('\u{202e}'), "{rendered}");
        assert!(rendered.contains("\\u{202e}"), "{rendered}");
        for line in rendered.lines() {
            assert!(
                line.width() <= 80,
                "line too wide ({}): {line}",
                line.width()
            );
        }
    }

    #[test]
    fn db_show_prop_list_and_info_render_cleanly_in_english_and_russian() {
        let db = json!({
            "database": { "name": "Tasks", "path": "Work/Tasks" },
            "locked": true,
            "properties": [
                { "name": "Status", "type": "status", "config": { "options": [{"name": "To Do"}, {"name": "Done"}] } }
            ]
        });
        let show = render_db_show(&db, 80, false, true);
        assert!(
            show.contains("Tasks") && show.contains("[только чтение]"),
            "{show}"
        );
        assert!(
            show.contains("Свойство") && show.contains("To Do, Done"),
            "{show}"
        );

        let props = json!({
            "properties": [
                { "name": "status", "type": "status", "value": "done", "settings": { "colors": { "done": "green" } } }
            ]
        });
        let prop_out = render_prop_list(&props, 80, true, false);
        assert!(prop_out.contains("\x1b[32m[done]\x1b[0m"), "{prop_out}");

        let info = json!({
            "path": "Projects/Meeting.md",
            "noteId": "01JC0000000000000000000001",
            "size": 120,
            "words": 18,
            "tags": ["work", "meeting"],
            "links": { "outgoing": 1, "incoming": 2, "unresolved": 0 },
            "properties": 3,
            "attachments": { "count": 1, "missing": 0 }
        });
        let info_out = render_info(&info, 80, false, false);
        assert!(info_out.contains("Projects/Meeting.md"), "{info_out}");
        assert!(info_out.contains("1 out, 2 in, 0 unresolved"), "{info_out}");
    }
}
