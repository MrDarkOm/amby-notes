//! Workshop commands. Reads use the shared catalog, and writes use the MCP
//! mutation path, including the vault lease and desktop delegation.

use std::fmt::Write as _;
use std::path::Path;

use amby_core::tool_set::domain_read;
use serde_json::{json, Value};

use crate::args::{Options, Workshop};
use crate::terminal_field::stdout_field;
use crate::{known_code, mcp_tools, Error, Output};

pub fn run(root: &Path, command: Workshop, options: &Options, ru: bool) -> Result<Output, Error> {
    let local = |en, rus| if ru { rus } else { en };
    let mut text = String::new();
    let data = match command {
        Workshop::List => {
            let data = domain_read(root, "list_workshops", &json!({}))?;
            write_rows(
                &mut text,
                &data["workshops"],
                &["workshopId", "name", "path", "revision"],
            );
            if text.is_empty() {
                text.push_str(local("No workshops.\n", "Мастерских пока нет.\n"));
            }
            data
        }
        Workshop::Show(id) => {
            let data = domain_read(root, "read_workshop", &json!({"workshopId": id}))?;
            write_row(
                &mut text,
                &data["workshop"],
                &["workshopId", "name", "path", "revision"],
            );
            if data["workshop"]["readOnly"] == true {
                text.push_str(local(
                    "Read-only workshop.\n",
                    "Мастерская доступна только для чтения.\n",
                ));
            }
            text.push_str(local("\nSections\n", "\nРазделы\n"));
            write_rows(
                &mut text,
                &data["sections"],
                &["sectionId", "name", "role", "databaseId", "path"],
            );
            text.push_str(local("\nStories\n", "\nИстории\n"));
            write_rows(&mut text, &data["stories"], &["storyId", "name", "path"]);
            data
        }
        Workshop::ShowStory(id) => {
            let data = domain_read(root, "read_story", &json!({"storyId": id}))?;
            write_row(
                &mut text,
                &data,
                &["storyId", "name", "path", "databaseId", "revision"],
            );
            let settings = &data["text"];
            if settings.is_null() {
                text.push_str(local(
                    "Text settings are unavailable.\n",
                    "Настройки текста недоступны.\n",
                ));
            } else {
                text.push_str(local(
                    "\nText levels (in order)\n",
                    "\nУровни текста (по порядку)\n",
                ));
                write_rows(&mut text, &settings["levels"], &["id"]);
                text.push_str(local("\nText formats\n", "\nФорматы текста\n"));
                write_rows(&mut text, &settings["formats"], &["id", "kind"]);
                text.push_str(local("\nProperty IDs\n", "\nID свойств\n"));
                if let Some(properties) = settings["properties"].as_object() {
                    for (name, id) in properties {
                        let _ = writeln!(text, "{}\t{}", stdout_field(name), field(id));
                    }
                }
            }
            data
        }
        command => return write(root, command, options, ru),
    };
    if data["truncated"] == true {
        text.push_str(local(
            "Results truncated.\n",
            "Показана только часть результатов.\n",
        ));
    }
    Ok(Output::new(data, text))
}

fn field(value: &Value) -> String {
    stdout_field(value.as_str().unwrap_or("-"))
}

fn write_row(text: &mut String, row: &Value, keys: &[&str]) {
    let fields: Vec<_> = keys.iter().map(|&key| field(&row[key])).collect();
    let _ = writeln!(text, "{}", fields.join("\t"));
}

fn write_rows(text: &mut String, data: &Value, keys: &[&str]) {
    for row in data.as_array().into_iter().flatten() {
        write_row(text, row, keys);
    }
}

fn write(root: &Path, command: Workshop, options: &Options, ru: bool) -> Result<Output, Error> {
    let operation = &options.operation_id;
    let revision = &options.expected_revision;
    let (tool, mut args, message, keys): (_, _, _, &[_]) = match command {
        Workshop::New { parent, name } => (
            "create_workshop",
            json!({"parent": parent, "name": name, "operationId": operation}),
            ("Created workshop.", "Мастерская создана."),
            &["workshopId", "name", "path", "revision"],
        ),
        Workshop::Update(id) => (
            "update_workshop",
            json!({"workshopId": id, "name": options.name, "tags": options.workshop_tags,
                "operationId": operation, "expectedRevision": revision}),
            ("Updated workshop.", "Мастерская обновлена."),
            &["workshopId", "name", "path", "revision"],
        ),
        Workshop::AddSection { workshop_id, name } => (
            "create_workshop_section",
            json!({"workshopId": workshop_id, "name": name, "operationId": operation,
                "expectedRevision": revision}),
            ("Added workshop section.", "Раздел мастерской добавлен."),
            &["workshopId", "revision"],
        ),
        Workshop::NewStory { workshop_id, title } => (
            "create_story",
            json!({"workshopId": workshop_id, "title": title, "operationId": operation}),
            ("Created story.", "История создана."),
            &["storyId", "name", "path", "revision"],
        ),
        Workshop::NewPage { story_id, title } => (
            "create_text_page",
            json!({"storyId": story_id, "title": title, "levelId": options.level_id,
                "orderKey": options.order_key, "parentNoteId": options.parent_note_id,
                "formatId": options.format_id}),
            ("Created text page.", "Текстовая страница создана."),
            &["noteId", "title", "path"],
        ),
        _ => return Err("usage".into()),
    };
    if let Some(args) = args.as_object_mut() {
        args.retain(|_, value| !value.is_null());
    }
    let data =
        amby_core::tool_set::call_write(&mcp_tools::CliHost { root, grant: "" }, tool, &args)
            .map_err(|failure| {
                let (code, detail) = failure.into_parts();
                Error {
                    detail,
                    ..Error::from(known_code(&code))
                }
            })?;
    let message = if data["replayed"] == true {
        (
            "Returned the saved operation result.",
            "Получен сохранённый результат операции.",
        )
    } else {
        message
    };
    let mut text = format!("{}\n", if ru { message.1 } else { message.0 });
    write_row(&mut text, &data, keys);
    if let Some(section) = data.get("section") {
        write_row(
            &mut text,
            section,
            &["sectionId", "name", "databaseId", "containerPath"],
        );
    }
    Ok(Output::new(data, text))
}
