//! A desktop that cannot read a request (an older Amby) answers `invalidArguments` before it runs
//! anything. A request whose own guard makes a second write impossible is asked again until the
//! vault is free; every other answer stays final (docs/cli-ipc.md, "Older desktop").
#![allow(
    clippy::unwrap_used,
    reason = "a fixture that cannot be set up fails the test"
)]

mod common;

use amby_core::cli_ipc;
use common::{vault, Vault};
use serde_json::{json, Value};
use std::fs;
use std::process::{Command, Output};
use std::time::{Duration, Instant};

const WRITE: Option<&str> = Some("--allow-write");

/// A task board "Tasks" with the row "Row" at To Do.
fn board() -> Vault {
    let vault = vault(false);
    let created = vault.tool(
        WRITE,
        "create_database",
        json!({"parent":".","name":"Tasks","kind":"taskBoard"}),
    );
    assert!(created.get("error").is_none(), "{created}");
    vault.ok(&["db", "new", "Tasks", "Row"]);
    vault
}

fn cli(vault: &Vault, wait_ms: u64, lang: &str, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_amby"))
        .env("AMBY_APP_DATA_DIR", &vault.home)
        .env("AMBY_LOCK_WAIT_MS", wait_ms.to_string())
        .env("LANG", lang)
        .env_remove("AMBY_LANG")
        .env_remove("LC_ALL")
        .env_remove("LC_MESSAGES")
        .arg("--vault")
        .arg(&vault.root)
        .args(args)
        .output()
        .unwrap()
}

fn take(vault: &Vault, wait_ms: u64) -> Output {
    cli(
        vault,
        wait_ms,
        "en_US.UTF-8",
        &[
            "--json",
            "db",
            "set",
            "Tasks",
            "Row",
            "Status",
            "In Progress",
            "--if",
            "To Do",
        ],
    )
}

fn reply(output: &Output) -> Value {
    serde_json::from_slice(&output.stdout).unwrap_or_else(|_| panic!("{output:?}"))
}

/// A desktop whose answers `answer` decides: `Some(code)` is a refusal with that code, `None`
/// drops the connection without an answer. `work` runs beside it; returns what it returned and
/// how many requests came.
fn desktop<T: Send>(
    vault: &Vault,
    mut answer: impl FnMut(usize) -> Option<&'static str>,
    work: impl FnOnce() -> T + Send,
) -> (T, usize) {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let mut listener = {
        let _scope = runtime.enter();
        cli_ipc::Listener::bind(&vault.home).unwrap()
    };
    let mut asked = 0;
    let output = std::thread::scope(|scope| {
        let work = scope.spawn(work);
        runtime.block_on(async {
            loop {
                let mut stream = {
                    let accept = listener.accept();
                    tokio::pin!(accept);
                    loop {
                        match tokio::time::timeout(Duration::from_millis(50), &mut accept).await {
                            Ok(stream) => break stream.unwrap(),
                            Err(_) if work.is_finished() => return,
                            Err(_) => {}
                        }
                    }
                };
                if cli_ipc::read_request(&mut stream).await.is_ok() {
                    asked += 1;
                    if let Some(code) = answer(asked) {
                        let _ = cli_ipc::write_response(&mut stream, Err(code.into())).await;
                    }
                }
            }
        });
        work.join().unwrap()
    });
    (output, asked)
}

/// Lets go of the vault's lease once `after` has passed since `started`.
fn release(lease: &mut Option<impl Sized>, started: Instant, after: Duration) {
    if started.elapsed() >= after {
        lease.take();
    }
}

fn row(vault: &Vault) -> String {
    vault.read("Tasks/Row.md")
}

#[test]
fn unread_db_delete_refusal_is_final_and_leaves_the_row_in_place() {
    for (code, lang) in [
        ("invalidArguments", "en_US.UTF-8"),
        ("desktopProtocolVersion", "ru_RU.UTF-8"),
    ] {
        let vault = board();
        let before = row(&vault);
        let _lease = amby_core::structural::try_lease(&vault.root).unwrap();
        let ((json, plain), asked) = desktop(
            &vault,
            |_| Some(code),
            || {
                (
                    cli(
                        &vault,
                        2_500,
                        lang,
                        &["--json", "db", "delete", "Tasks", "Row"],
                    ),
                    cli(&vault, 2_500, lang, &["db", "delete", "Tasks", "Row"]),
                )
            },
        );
        assert_eq!(asked, 2, "one request per invocation");
        let reply = reply(&json);
        assert_eq!(reply["error"]["code"], code, "{reply}");
        assert_eq!(reply["error"]["olderDesktop"], true);
        assert!(!plain.status.success());
        let message = String::from_utf8_lossy(&plain.stderr);
        assert!(message.contains(&format!("[{code}]")), "{message}");
        let hint = if lang.starts_with("ru") {
            "старше этой команды"
        } else {
            "older than this command"
        };
        assert!(message.contains(hint), "{message}");
        assert_eq!(row(&vault), before);
    }
}

#[test]
fn unread_history_restore_refusal_is_final_and_leaves_the_note_unchanged() {
    for (code, lang) in [
        ("invalidArguments", "en_US.UTF-8"),
        ("desktopProtocolVersion", "ru_RU.UTF-8"),
    ] {
        let vault = vault(false);
        let note_path = vault.root.join("Projects/Meeting.md");
        let before = "# Meeting\n\nOriginal\n";
        let current = "# Meeting\n\nCurrent\n";
        fs::write(&note_path, before).unwrap();
        let version = amby_core::history::snapshot_before_write(
            &vault.root,
            &note_path,
            current.as_bytes(),
            amby_core::history::CLI_EDIT_REASON,
        )
        .unwrap()
        .unwrap();
        fs::write(&note_path, current).unwrap();
        let _lease = amby_core::structural::try_lease(&vault.root).unwrap();
        let ((json, plain), asked) = desktop(
            &vault,
            |_| Some(code),
            || {
                (
                    cli(
                        &vault,
                        2_500,
                        lang,
                        &[
                            "--json",
                            "history",
                            "restore",
                            "Projects/Meeting.md",
                            &version,
                        ],
                    ),
                    cli(
                        &vault,
                        2_500,
                        lang,
                        &["history", "restore", "Projects/Meeting.md", &version],
                    ),
                )
            },
        );
        assert_eq!(asked, 2, "one request per invocation");
        let reply = reply(&json);
        assert_eq!(reply["error"]["code"], code, "{reply}");
        assert_eq!(reply["error"]["olderDesktop"], true);
        assert!(!plain.status.success());
        let message = String::from_utf8_lossy(&plain.stderr);
        assert!(message.contains(&format!("[{code}]")), "{message}");
        let hint = if lang.starts_with("ru") {
            "старше этой команды"
        } else {
            "older than this command"
        };
        assert!(message.contains(hint), "{message}");
        assert_eq!(vault.read("Projects/Meeting.md"), current);
    }
}

#[test]
fn a_guarded_value_waits_through_unread_answers_and_is_written_once() {
    for code in ["invalidArguments", "desktopProtocolVersion"] {
        let vault = board();
        let started = Instant::now();
        let mut lease = Some(amby_core::structural::try_lease(&vault.root).unwrap());
        let (output, asked) = desktop(
            &vault,
            |_| {
                release(&mut lease, started, Duration::from_millis(1500));
                Some(code)
            },
            || take(&vault, 20_000),
        );
        assert_eq!(output.status.code(), Some(0), "{code}: {output:?}");
        assert!(
            (2..=4).contains(&asked),
            "asked at most once a second: {asked}"
        );
        assert_eq!(reply(&output)["data"]["to"], "In Progress");
        assert_eq!(row(&vault).matches("Status: In Progress").count(), 1);
    }
}

#[test]
fn a_change_that_was_published_before_the_unread_answer_is_never_written_again() {
    let vault = board();
    let started = Instant::now();
    let mut lease = Some(amby_core::structural::try_lease(&vault.root).unwrap());
    let mut published = String::new();
    let (output, asked) = desktop(
        &vault,
        |n| {
            if n == 1 {
                // The desktop took the task, then could not say so.
                published = row(&vault).replace("Status: To Do", "Status: In Progress");
                fs::write(vault.root.join("Tasks/Row.md"), &published).unwrap();
            }
            release(&mut lease, started, Duration::from_millis(1200));
            Some("invalidArguments")
        },
        || take(&vault, 20_000),
    );
    assert!(asked >= 1);
    assert_eq!(output.status.code(), Some(6), "{output:?}");
    let reply = reply(&output);
    assert_eq!(reply["error"]["code"], "valueChanged", "{reply}");
    assert_eq!(reply["error"]["current"], "In Progress", "{reply}");
    assert_eq!(
        row(&vault),
        published,
        "byte-identical to what was published"
    );
}

#[test]
fn a_third_writer_between_two_tries_wins_and_is_not_overwritten() {
    let vault = board();
    let started = Instant::now();
    let mut lease = Some(amby_core::structural::try_lease(&vault.root).unwrap());
    let mut theirs = String::new();
    let (output, _) = desktop(
        &vault,
        |n| {
            if n == 2 {
                theirs = row(&vault).replace("Status: To Do", "Status: Review");
                fs::write(vault.root.join("Tasks/Row.md"), &theirs).unwrap();
            }
            release(&mut lease, started, Duration::from_millis(1800));
            Some("invalidArguments")
        },
        || take(&vault, 20_000),
    );
    assert_eq!(output.status.code(), Some(6), "{output:?}");
    let reply = reply(&output);
    assert_eq!(reply["error"]["code"], "valueChanged", "{reply}");
    assert_eq!(reply["error"]["current"], "Review", "{reply}");
    assert_eq!(row(&vault), theirs);
}

#[test]
fn held_to_the_deadline_the_desktops_own_code_comes_back_with_a_hint_in_both_languages() {
    let vault = board();
    let _lease = amby_core::structural::try_lease(&vault.root).unwrap();
    let before = row(&vault);
    let ((json, english, russian), _) = desktop(
        &vault,
        |_| Some("invalidArguments"),
        || {
            let args = [
                "db",
                "set",
                "Tasks",
                "Row",
                "Status",
                "In Progress",
                "--if",
                "To Do",
            ];
            let json = cli(
                &vault,
                1500,
                "en_US.UTF-8",
                &[&["--json"][..], &args].concat(),
            );
            let english = cli(&vault, 1200, "en_US.UTF-8", &args);
            let russian = cli(&vault, 1200, "ru_RU.UTF-8", &args);
            (json, english, russian)
        },
    );
    assert_eq!(json.status.code(), Some(2), "{json:?}");
    let reply = reply(&json);
    assert_eq!(reply["error"]["code"], "invalidArguments", "{reply}");
    assert_eq!(reply["error"]["olderDesktop"], true, "{reply}");
    let english = String::from_utf8(english.stderr).unwrap();
    assert!(
        english.starts_with("Invalid arguments. [invalidArguments]"),
        "{english}"
    );
    assert!(
        english.contains("may be older than this command; update or restart it"),
        "{english}"
    );
    let russian = String::from_utf8(russian.stderr).unwrap();
    assert!(
        russian.contains("[invalidArguments]") && russian.contains("старше"),
        "{russian}"
    );
    assert_eq!(row(&vault), before, "nothing was written");
}

#[test]
fn a_request_that_cannot_be_repeated_stays_final_at_once() {
    let vault = board();
    let _lease = amby_core::structural::try_lease(&vault.root).unwrap();
    let started = Instant::now();
    // `--duplicate` allows a second row, `link` and a view are not guarded: none is asked twice.
    for args in [
        vec!["db", "new", "Tasks", "Row", "--duplicate"],
        vec!["db", "view", "add", "Tasks", "Another"],
        vec!["db", "link", "Tasks", "Row", "Depends on"],
    ] {
        let (output, asked) = desktop(
            &vault,
            |_| Some("invalidArguments"),
            || {
                cli(
                    &vault,
                    20_000,
                    "en_US.UTF-8",
                    &[&["--json"][..], &args].concat(),
                )
            },
        );
        assert_eq!(asked, 1, "{args:?}");
        assert_eq!(
            reply(&output)["error"]["code"],
            "invalidArguments",
            "{args:?}"
        );
        assert!(reply(&output)["error"].get("olderDesktop").is_none());
    }
    assert!(started.elapsed() < Duration::from_secs(10));
}

#[test]
fn a_lost_answer_is_final_even_for_a_request_that_could_be_repeated() {
    let vault = board();
    let _lease = amby_core::structural::try_lease(&vault.root).unwrap();
    let before = row(&vault);
    let started = Instant::now();
    let (output, asked) = desktop(&vault, |_| None, || take(&vault, 20_000));
    assert_eq!(asked, 1);
    assert!(
        started.elapsed() < Duration::from_secs(10),
        "no waiting after a lost answer"
    );
    assert_eq!(reply(&output)["error"]["code"], "desktopRequestInterrupted");
    assert_eq!(row(&vault), before);
}

#[test]
fn a_new_row_is_made_once_and_a_published_one_is_not_made_again() {
    // Waits through the unread answer, then makes the row once.
    let vault = board();
    let started = Instant::now();
    let mut lease = Some(amby_core::structural::try_lease(&vault.root).unwrap());
    let (output, asked) = desktop(
        &vault,
        |_| {
            release(&mut lease, started, Duration::from_millis(1200));
            Some("invalidArguments")
        },
        || {
            cli(
                &vault,
                20_000,
                "en_US.UTF-8",
                &["--json", "db", "new", "Tasks", "Fresh"],
            )
        },
    );
    assert!(asked >= 1);
    assert_eq!(output.status.code(), Some(0), "{output:?}");
    assert!(vault.root.join("Tasks/Fresh.md").exists());
    assert!(!vault.root.join("Tasks/Fresh 2.md").exists());

    // The desktop made it and could not say so: the repeat is `rowExists`, nothing more is made.
    let vault = board();
    let started = Instant::now();
    let mut lease = Some(amby_core::structural::try_lease(&vault.root).unwrap());
    let (output, _) = desktop(
        &vault,
        |n| {
            if n == 1 {
                fs::write(
                    vault.root.join("Tasks/Fresh.md"),
                    "---\namby-id: 01JD0000000000000000000009\nStatus: To Do\n---\n",
                )
                .unwrap();
            }
            release(&mut lease, started, Duration::from_millis(1200));
            Some("invalidArguments")
        },
        || {
            cli(
                &vault,
                20_000,
                "en_US.UTF-8",
                &["--json", "db", "new", "Tasks", "Fresh"],
            )
        },
    );
    assert_eq!(output.status.code(), Some(6), "{output:?}");
    assert_eq!(reply(&output)["error"]["code"], "rowExists");
    let rows: Vec<_> = fs::read_dir(vault.root.join("Tasks"))
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|name| name.starts_with("Fresh"))
        .collect();
    assert_eq!(rows, ["Fresh.md"]);
}

fn bound_take(vault: &Vault, wait_ms: u64, status_if: &str, status: &str) -> Output {
    cli(
        vault,
        wait_ms,
        "en_US.UTF-8",
        &[
            "--json",
            "db",
            "set",
            "Tasks",
            "Row",
            "Status",
            status,
            "--if",
            status_if,
            "--also",
            "Session=agent-A",
        ],
    )
}

#[test]
fn a_take_that_binds_the_task_waits_through_unread_answers_and_writes_both_cells_once() {
    let vault = board();
    let started = Instant::now();
    let mut lease = Some(amby_core::structural::try_lease(&vault.root).unwrap());
    let (output, asked) = desktop(
        &vault,
        |_| {
            release(&mut lease, started, Duration::from_millis(1500));
            Some("invalidArguments")
        },
        || bound_take(&vault, 20_000, "To Do", "In Progress"),
    );
    assert!(asked >= 1);
    assert_eq!(output.status.code(), Some(0), "{output:?}");
    let text = row(&vault);
    assert_eq!(text.matches("Status: In Progress").count(), 1, "{text}");
    assert_eq!(text.matches("Session: agent-A").count(), 1, "{text}");
}

#[test]
fn a_take_that_was_published_before_the_unread_answer_is_never_written_again() {
    let vault = board();
    let started = Instant::now();
    let mut lease = Some(amby_core::structural::try_lease(&vault.root).unwrap());
    let mut published = String::new();
    let (output, _) = desktop(
        &vault,
        |n| {
            if n == 1 {
                published =
                    row(&vault).replace("Status: To Do", "Status: In Progress\nSession: agent-A");
                fs::write(vault.root.join("Tasks/Row.md"), &published).unwrap();
            }
            release(&mut lease, started, Duration::from_millis(1200));
            Some("invalidArguments")
        },
        || bound_take(&vault, 20_000, "To Do", "In Progress"),
    );
    assert_eq!(output.status.code(), Some(6), "{output:?}");
    assert_eq!(reply(&output)["error"]["code"], "valueChanged");
    assert_eq!(
        row(&vault),
        published,
        "byte-identical to what was published"
    );
}

#[test]
fn a_take_whose_primary_cell_already_holds_the_new_value_is_not_repeated() {
    // The first try of such a take is a legitimate no-op of the status that still writes the
    // name; a repeat after an unread answer must not overwrite a name another writer put there.
    for (status_if, status) in [
        ("In Progress", "In Progress"),
        ("in progress", "In Progress"),
        ("IN PROGRESS", "in progress"),
    ] {
        let vault = board();
        fs::write(
            vault.root.join("Tasks/Row.md"),
            row(&vault).replace("Status: To Do", "Status: In Progress"),
        )
        .unwrap();
        let alone = bound_take(&vault, 5_000, status_if, status);
        assert_eq!(alone.status.code(), Some(0), "{status_if}: {alone:?}");
        assert!(row(&vault).contains("Session: agent-A"));
        fs::write(
            vault.root.join("Tasks/Row.md"),
            row(&vault).replace("Session: agent-A\n", ""),
        )
        .unwrap();

        let started = Instant::now();
        let mut lease = Some(amby_core::structural::try_lease(&vault.root).unwrap());
        let mut theirs = String::new();
        let (output, _) = desktop(
            &vault,
            |n| {
                if n == 2 {
                    theirs = row(&vault).replace(
                        "Status: In Progress\n",
                        "Status: In Progress\nSession: agent-C\n",
                    );
                    fs::write(vault.root.join("Tasks/Row.md"), &theirs).unwrap();
                }
                release(&mut lease, started, Duration::from_millis(1800));
                Some("invalidArguments")
            },
            || bound_take(&vault, 20_000, status_if, status),
        );
        assert_eq!(output.status.code(), Some(6), "{status_if}: {output:?}");
        assert_eq!(reply(&output)["error"]["code"], "valueChanged");
        assert_eq!(row(&vault), theirs, "{status_if}: the other name stays");
    }
}

#[test]
fn a_take_held_to_the_deadline_returns_the_desktops_code_with_the_hint() {
    let vault = board();
    let _lease = amby_core::structural::try_lease(&vault.root).unwrap();
    let before = row(&vault);
    let (output, _) = desktop(
        &vault,
        |_| Some("invalidArguments"),
        || bound_take(&vault, 1500, "To Do", "In Progress"),
    );
    assert_eq!(output.status.code(), Some(2), "{output:?}");
    let reply = reply(&output);
    assert_eq!(reply["error"]["code"], "invalidArguments", "{reply}");
    assert_eq!(reply["error"]["olderDesktop"], true, "{reply}");
    assert_eq!(row(&vault), before);
}
