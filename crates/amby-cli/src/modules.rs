use std::io::{self, IsTerminal};
use std::path::Path;

use amby_core::cli_ipc::{Action, Payload};
use amby_core::vault_tools::modules::{
    find_module, CatalogEntry, Change, Modules, Plan, Snapshot, CATALOG,
};
use crossterm::event::{self, Event, KeyCode, KeyEvent, KeyEventKind};
use crossterm::terminal;
use serde_json::json;

use crate::args::Options;
use crate::terminal_viewer::{control_quit, Screen};
use crate::{busy, request_desktop, stdout_field, Error, Output};

pub fn run(
    root: &Path,
    command: Option<(bool, Vec<String>)>,
    options: &Options,
    ru: bool,
) -> Result<Output, Error> {
    let choice = match command {
        Some((enable, ids)) => {
            let ids = ids
                .iter()
                .map(|id| {
                    find_module(id)
                        .map(|entry| entry.id.clone())
                        .ok_or_else(|| {
                            let mut error = Error::from("unknownModule");
                            error.detail.insert("argument".into(), json!(id));
                            error
                        })
                })
                .collect::<Result<Vec<_>, _>>()?;
            let mut change = Change {
                dry_run: options.dry_run,
                with_dependents: options.with_dependents,
                ..Change::default()
            };
            if enable {
                change.enable = ids;
            } else {
                change.disable = ids;
            }
            change
        }
        None if !options.json
            && io::stdin().is_terminal()
            && io::stdout().is_terminal()
            && std::env::var_os("TERM").is_none_or(|value| value != "dumb") =>
        {
            let snapshot = Snapshot::read(root)?;
            let Some(change) = switcher(root, &snapshot, ru)? else {
                return Ok(Output::new(json!(null), String::new()));
            };
            change
        }
        None => {
            let data = Modules::read(root)?.list();
            let text = data["modules"]
                .as_array()
                .into_iter()
                .flatten()
                .zip(CATALOG.iter())
                .map(|(row, entry)| {
                    format!(
                        "{}\t{}\t{}\t{}\t{}\n",
                        entry.id,
                        if row["enabled"] == true { "[x]" } else { "[ ]" },
                        entry.text(ru).name,
                        entry.requires.join(", "),
                        row["requiredBy"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .filter_map(|id| id.as_str())
                            .collect::<Vec<_>>()
                            .join(", "),
                    )
                })
                .collect();
            return Ok(Output::new(data, text));
        }
    };
    let plan = if choice.dry_run {
        Snapshot::read(root)?.apply(&choice)?
    } else {
        busy::run(
            || {
                let _lease = amby_core::structural::try_lease(root)?;
                Snapshot::read(root)?.apply(&choice)
            },
            || match request_desktop(
                root,
                Action::SetModules {
                    change: choice.clone(),
                },
            )? {
                Payload::Modules(plan) => Ok::<_, Error>(plan),
                _ => Err("desktopRequestInterrupted".into()),
            },
            false,
        )?
    };
    if !plan.dependents.is_empty() {
        let mut error = Error::from("moduleRequired");
        error
            .detail
            .insert("requiredBy".into(), json!(plan.dependents));
        error.candidates = plan.dependents;
        return Err(error);
    }
    let mut lines = summary(&plan, ru);
    for (automatic, label) in [
        (
            plan.enabled
                .iter()
                .filter(|id| !choice.enable.contains(id))
                .cloned()
                .collect::<Vec<_>>(),
            if ru {
                "Добавленные зависимости"
            } else {
                "Included prerequisites"
            },
        ),
        (
            plan.disabled
                .iter()
                .filter(|id| !choice.disable.contains(id))
                .cloned()
                .collect::<Vec<_>>(),
            if ru {
                "Включены в отключение как зависимые"
            } else {
                "Included dependents"
            },
        ),
    ] {
        if !automatic.is_empty() {
            lines.push(format!("{label}: {}", names(&automatic, ru)));
        }
    }
    Ok(Output::new(json!(plan), lines.join("\n") + "\n"))
}

fn names(ids: &[String], ru: bool) -> String {
    ids.iter()
        .map(|id| find_module(id).map_or(id.as_str(), |m| &m.text(ru).name))
        .collect::<Vec<_>>()
        .join(", ")
}

fn summary(plan: &Plan, ru: bool) -> Vec<String> {
    if !plan.changed() {
        return vec![if ru {
            "Нет изменений."
        } else {
            "No changes."
        }
        .into()];
    }
    let mut lines = Vec::new();
    if !plan.enabled.is_empty() {
        let label = match (plan.dry_run, ru) {
            (true, true) => "Будут включены",
            (true, false) => "Would enable",
            (false, true) => "Включены",
            (false, false) => "Enabled",
        };
        lines.push(format!("{label}: {}", names(&plan.enabled, ru)));
    }
    if !plan.disabled.is_empty() {
        let label = match (plan.dry_run, ru) {
            (true, true) => "Будут выключены",
            (true, false) => "Would disable",
            (false, true) => "Выключены",
            (false, false) => "Disabled",
        };
        lines.push(format!("{label}: {}", names(&plan.disabled, ru)));
    }
    lines
}

#[derive(PartialEq, Eq, Debug)]
enum Step {
    Continue,
    Cancel,
    Save,
}

struct Selection {
    initial: Modules,
    selected: Modules,
    row: usize,
    confirming: bool,
}

impl Selection {
    fn change(&self) -> Change {
        let mut change = Change {
            with_dependents: true,
            ..Change::default()
        };
        for entry in CATALOG.iter() {
            match (
                self.initial.selected(&entry.id),
                self.selected.selected(&entry.id),
            ) {
                (false, true) => change.enable.push(entry.id.clone()),
                (true, false) => change.disable.push(entry.id.clone()),
                _ => {}
            }
        }
        change
    }

    fn key(&mut self, key: KeyEvent) -> Result<Step, &'static str> {
        if control_quit(key) || matches!(key.code, KeyCode::Esc | KeyCode::Char('q')) {
            return Ok(Step::Cancel);
        }
        match key.code {
            KeyCode::Up | KeyCode::Char('k') => {
                self.row = self.row.saturating_sub(1);
            }
            KeyCode::Down | KeyCode::Char('j') => {
                let rows = if self.confirming {
                    let change = self.change();
                    change.enable.len() + change.disable.len()
                } else {
                    CATALOG.len()
                };
                self.row = (self.row + 1).min(rows.saturating_sub(1));
            }
            KeyCode::Char(' ') if !self.confirming => {
                let id = &CATALOG[self.row].id;
                let mut change = Change {
                    with_dependents: true,
                    ..Change::default()
                };
                if self.selected.selected(id) {
                    change.disable.push(id.clone());
                } else {
                    change.enable.push(id.clone());
                }
                self.selected.apply_preview(&self.selected.plan(&change)?);
            }
            KeyCode::Enter if self.confirming => return Ok(Step::Save),
            KeyCode::Enter => {
                let change = self.change();
                if change.enable.is_empty() && change.disable.is_empty() {
                    return Ok(Step::Cancel);
                }
                self.confirming = true;
                self.row = 0;
            }
            _ => {}
        }
        Ok(Step::Continue)
    }
}

fn line(entry: &CatalogEntry, selected: bool, current: bool, ru: bool) -> String {
    let text = entry.text(ru);
    let cursor = if current { '>' } else { ' ' };
    let mark = if selected { 'x' } else { ' ' };
    let dependency = if entry.requires.is_empty() {
        String::new()
    } else {
        let label = if ru { "требует" } else { "needs" };
        format!(" ({label} {})", names(&entry.requires, ru))
    };
    format!(
        "{cursor} [{mark}] {}{dependency}  {}",
        text.name, text.description
    )
}

fn switcher(root: &Path, snapshot: &Snapshot, ru: bool) -> Result<Option<Change>, Error> {
    let mut selection = Selection {
        initial: snapshot.modules()?,
        selected: snapshot.modules()?,
        row: 0,
        confirming: false,
    };
    let label = if ru {
        "Модули хранилища"
    } else {
        "Workspace modules"
    };
    let title = format!(
        "{label} — {}",
        stdout_field(
            &root
                .file_name()
                .unwrap_or(root.as_os_str())
                .to_string_lossy()
        )
    );
    let style = std::env::var_os("NO_COLOR").is_none_or(|value| value.is_empty());
    let mut out = io::stdout().lock();
    let mut screen = Screen::enter(&mut out, false).map_err(|_| "terminalUnavailable")?;
    loop {
        let (width, height) = terminal::size().map_err(|_| "terminalUnavailable")?;
        let width = usize::from(width.saturating_sub(1)).max(1);
        let page = usize::from(height.saturating_sub(2)).max(1);
        let (rows, footer) = if selection.confirming {
            let change = selection.change();
            let plan = selection.initial.plan(&Change {
                dry_run: true,
                ..change
            })?;
            // One module per line lets the confirmation remain readable at narrow widths.
            let rows = plan
                .enabled
                .iter()
                .map(|id| (true, id))
                .chain(plan.disabled.iter().map(|id| (false, id)))
                .map(|(enable, id)| {
                    format!(
                        "[{}] {}",
                        if enable { 'x' } else { ' ' },
                        names(std::slice::from_ref(id), ru)
                    )
                })
                .collect::<Vec<_>>();
            (
                rows,
                if ru {
                    "↑↓ просмотр · Enter сохранить · Esc отменить"
                } else {
                    "↑↓ review · Enter save · Esc cancel"
                },
            )
        } else {
            let rows = CATALOG
                .iter()
                .enumerate()
                .map(|(index, entry)| {
                    line(
                        entry,
                        selection.selected.selected(&entry.id),
                        selection.row == index,
                        ru,
                    )
                })
                .collect();
            (
                rows,
                if ru {
                    "↑↓ выбор · Пробел переключить · Enter проверить · Esc отменить"
                } else {
                    "↑↓ move · Space toggle · Enter review · Esc cancel"
                },
            )
        };
        let top = (selection.row + 1).saturating_sub(page);
        let draw = (|| -> io::Result<()> {
            let heading = if selection.confirming {
                if ru {
                    "Изменения модулей"
                } else {
                    "Module changes"
                }
            } else {
                &title
            };
            screen.bar(0, heading, width, style)?;
            for (offset, row) in (1..height.saturating_sub(1)).enumerate() {
                screen.bar(
                    row,
                    rows.get(top + offset).map_or("", String::as_str),
                    width,
                    false,
                )?;
            }
            if height > 1 {
                screen.bar(height - 1, footer, width, style)?;
            }
            screen.flush()
        })();
        draw.map_err(|_| "terminalUnavailable")?;
        if let Event::Key(key) = event::read().map_err(|_| "terminalUnavailable")? {
            if key.kind == KeyEventKind::Release {
                continue;
            }
            match selection.key(key)? {
                Step::Continue => {}
                Step::Cancel => return Ok(None),
                Step::Save => {
                    return Ok(Some(Change {
                        expected_revision: Some(snapshot.revision()),
                        ..selection.change()
                    }))
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crossterm::event::KeyModifiers;

    #[test]
    fn switcher_previews_dependency_changes_and_requires_a_second_enter() {
        let root = tempfile::tempdir().expect("temporary vault");
        let root = root.path().canonicalize().expect("canonical vault");
        let snapshot = Snapshot::read(&root).expect("workspace snapshot");
        let mut state = Selection {
            initial: snapshot.modules().expect("module config"),
            selected: snapshot.modules().expect("module config"),
            row: 1,
            confirming: false,
        };
        let key = |code| KeyEvent::new(code, KeyModifiers::NONE);
        assert_eq!(state.key(key(KeyCode::Char('j'))), Ok(Step::Continue));
        assert_eq!(CATALOG[state.row].id, "amby.databases");
        assert_eq!(state.key(key(KeyCode::Char(' '))), Ok(Step::Continue));
        assert_eq!(state.change().disable, ["amby.databases"]);
        assert_eq!(state.key(key(KeyCode::Enter)), Ok(Step::Continue));
        assert!(state.confirming);
        assert_eq!(state.key(key(KeyCode::Enter)), Ok(Step::Save));
        assert_eq!(state.key(key(KeyCode::Esc)), Ok(Step::Cancel));
        assert_eq!(
            state.key(KeyEvent::new(KeyCode::Char('c'), KeyModifiers::CONTROL)),
            Ok(Step::Cancel)
        );
        assert!(!root.join(".amby").exists());
    }
}
