//! Read-only diagnostics over the same selection, module, and index rules used by CLI commands.

use std::fmt::Write as _;
use std::path::Path;

use amby_core::cli_ipc::Payload;
use amby_core::index::read_only::snapshot_is_fresh;
use amby_core::structural;
use amby_core::vault_tools::modules::{Module, Modules};
use serde::Serialize;
use serde_json::json;

use crate::args::Options;
use crate::config::{self, VaultSource};
use crate::terminal_field::stdout_field;
use crate::{request_desktop, Action, Error, Output};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
enum Protocol {
    Match,
    Mismatch,
    Unknown,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Desktop {
    reachable: bool,
    protocol: Protocol,
    holds_lease: Option<bool>,
}

fn desktop(root: &Path) -> Desktop {
    match request_desktop(root, Action::Status) {
        Ok(Payload::Status { holds_lease }) => Desktop {
            reachable: true,
            protocol: Protocol::Match,
            holds_lease: Some(holds_lease),
        },
        result => {
            let code = result.err().map(|error| error.code);
            Desktop {
                reachable: matches!(
                    code,
                    None | Some(
                        "desktopProtocolVersion" | "invalidArguments" | "desktopRequestInterrupted"
                    )
                ),
                protocol: if code == Some("desktopProtocolVersion") {
                    Protocol::Mismatch
                } else {
                    Protocol::Unknown
                },
                holds_lease: None,
            }
        }
    }
}

fn choose<'a>(ru: bool, english: &'a str, russian: &'a str) -> &'a str {
    if ru {
        russian
    } else {
        english
    }
}

fn state<'a>(
    ru: bool,
    value: Option<bool>,
    yes: (&'a str, &'a str),
    no: (&'a str, &'a str),
) -> &'a str {
    match value {
        Some(true) => choose(ru, yes.0, yes.1),
        Some(false) => choose(ru, no.0, no.1),
        None => choose(ru, "unknown", "неизвестно"),
    }
}

pub fn run(options: &Options, ru: bool) -> Result<Output, Error> {
    let (path, source) =
        config::selection(options, &config::workspaces()).ok_or("vaultRequired")?;
    let root = config::vault_path(&path)?;
    let desktop = desktop(&root);
    let index_fresh = snapshot_is_fresh(&root);
    let pending = structural::recovery_pending(&root).ok();
    let modules = Modules::read(&root).ok();
    let shown = config::display_path(&root);
    let source_name = match source {
        VaultSource::Flag => "--vault",
        VaultSource::Environment => "AMBY_VAULT",
        VaultSource::CliDefault => "amby vault use",
        VaultSource::DesktopLastOpened => choose(
            ru,
            "desktop last-opened vault",
            "последнее хранилище в Amby",
        ),
    };
    let protocol = match desktop.protocol {
        Protocol::Match => choose(ru, "match", "совпадает"),
        Protocol::Mismatch => choose(ru, "mismatch", "различается"),
        Protocol::Unknown => choose(ru, "unknown", "неизвестна"),
    };
    let labels = [
        ("Vault", "Хранилище", stdout_field(&shown.to_string_lossy())),
        ("Selection source", "Источник выбора", source_name.into()),
        (
            "Desktop",
            "Приложение Amby",
            state(
                ru,
                Some(desktop.reachable),
                ("reachable", "доступно"),
                ("unreachable", "недоступно"),
            )
            .into(),
        ),
        ("Desktop protocol", "Версия протокола", protocol.into()),
        (
            "Vault lease",
            "Блокировка хранилища",
            state(
                ru,
                desktop.holds_lease,
                ("held by desktop", "удерживается Amby"),
                ("not held by desktop", "не удерживается Amby"),
            )
            .into(),
        ),
        (
            "Index snapshot",
            "Снимок индекса",
            state(
                ru,
                Some(index_fresh),
                ("fresh", "актуален"),
                ("disk fallback", "чтение файлов"),
            )
            .into(),
        ),
        (
            "Pending structural recovery",
            "Ожидает восстановления",
            state(ru, pending, ("yes", "да"), ("no", "нет")).into(),
        ),
    ];
    let mut text = String::new();
    for (english, russian, value) in labels {
        let _ = writeln!(text, "{}\t{value}", choose(ru, english, russian));
    }
    let mut module_values = serde_json::Map::new();
    for (key, module, english, russian) in [
        ("databases", Module::Databases, "Databases", "Базы данных"),
        ("templates", Module::Templates, "Templates", "Шаблоны"),
        ("daily", Module::Daily, "Daily notes", "Ежедневные заметки"),
        ("bundles", Module::Supernotes, "Supernotes", "Суперзаметки"),
        ("creative", Module::Creative, "Creative", "Творчество"),
    ] {
        let value = modules.as_ref().map(|modules| modules.includes(module));
        module_values.insert(key.into(), json!(value));
        let _ = writeln!(
            text,
            "{}\t{}",
            choose(ru, english, russian),
            state(
                ru,
                value,
                ("enabled", "включено"),
                ("disabled", "выключено")
            )
        );
    }
    Ok(Output::new(
        json!({
            "vault": shown,
            "source": source,
            "desktop": desktop,
            "modules": module_values,
            "indexSnapshot": if index_fresh { "fresh" } else { "fallback" },
            "pendingRecovery": pending
        }),
        text,
    ))
}
