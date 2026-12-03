//! Several agents on one vault: a command waits for the one before it, and a refusal names the
//! real reason (docs/road/agent-tasks.md, step 2).
#![allow(
    clippy::unwrap_used,
    reason = "a fixture that cannot be set up fails the test"
)]

mod common;

use amby_core::cli_ipc;
use common::{vault, Vault};
use serde_json::{json, Value};
use std::fs;
use std::io::Write;
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

const WRITE: Option<&str> = Some("--allow-write");

/// A "Tasks" database with a Status.
fn tasks() -> (Vault, String) {
    let vault = vault(true);
    let created = vault.tool(
        WRITE,
        "create_database",
        json!({"parent":".","name":"Tasks"}),
    );
    let id = created["databaseId"].as_str().unwrap().to_owned();
    vault.tool(
        WRITE,
        "add_database_property",
        json!({"databaseId":id,"name":"Status","propertyType":"status",
            "options":["To Do","Done"],"expectedRevision":created["revision"]}),
    );
    (vault, id)
}

fn run(vault: &Vault, wait_ms: u64, args: &[&str], input: &str) -> Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_amby"))
        .env("AMBY_APP_DATA_DIR", &vault.home)
        .env("AMBY_LOCK_WAIT_MS", wait_ms.to_string())
        .env("LANG", "en_US.UTF-8")
        .env_remove("AMBY_LANG")
        .env_remove("LC_ALL")
        .env_remove("LC_MESSAGES")
        .args(["--json", "--vault"])
        .arg(&vault.root)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .unwrap();
    child.wait_with_output().unwrap()
}

fn body(output: &Output) -> Value {
    serde_json::from_slice(&output.stdout).unwrap_or_else(|_| panic!("{output:?}"))
}

#[test]
fn eight_agents_lose_and_repeat_nothing() {
    const AGENTS: usize = 8;
    const ROUNDS: usize = 8;
    let (vault, id) = tasks();
    std::thread::scope(|scope| {
        for agent in 0..AGENTS {
            let (vault, id) = (&vault, &id);
            scope.spawn(move || {
                let mut calls = Vec::new();
                for round in 0..ROUNDS {
                    let title = format!("A{agent} task {round}");
                    for (name, arguments) in [
                        (
                            "create_database_row",
                            json!({"databaseId":id,"title":title}),
                        ),
                        (
                            "set_database_value",
                            json!({"databaseId":"Tasks","noteId":title,"propertyId":"Status",
                                "value":"Done","expectedValue":"To Do"}),
                        ),
                        (
                            "append_note",
                            json!({"path":"Projects/Plan.md",
                                "content":format!("- line {agent}/{round}\n")}),
                        ),
                    ] {
                        calls.push(json!({"jsonrpc":"2.0","id":calls.len() + 1,
                            "method":"tools/call",
                            "params":{"name":name,"arguments":arguments}}));
                    }
                }
                for reply in &vault.mcp(WRITE, &calls)[1..] {
                    let text = reply["result"]["content"][0]["text"].as_str().unwrap();
                    let value: Value = serde_json::from_str(text).unwrap();
                    assert!(value.get("error").is_none(), "agent {agent}: {value}");
                }
            });
        }
    });
    let plan = vault.read("Projects/Plan.md");
    for agent in 0..AGENTS {
        for round in 0..ROUNDS {
            let file = vault.read(&format!("Tasks/A{agent} task {round}.md"));
            assert_eq!(file.matches("Status: Done").count(), 1, "{file}");
            let line = format!("- line {agent}/{round}\n");
            assert_eq!(plan.matches(&line).count(), 1, "{line} in {plan}");
        }
    }
    let rows = fs::read_dir(vault.root.join("Tasks"))
        .unwrap()
        .filter(|entry| {
            entry
                .as_ref()
                .unwrap()
                .path()
                .extension()
                .is_some_and(|ext| ext == "md")
        })
        .count();
    assert_eq!(rows, AGENTS * ROUNDS);
    assert!(plan.starts_with("---\namby-id: "), "{plan}");
}

#[test]
fn only_one_agent_takes_a_task() {
    let (vault, id) = tasks();
    vault.tool(
        WRITE,
        "create_database_row",
        json!({"databaseId":id,"title":"One"}),
    );
    let taken = AtomicUsize::new(0);
    std::thread::scope(|scope| {
        for _ in 0..6 {
            scope.spawn(|| {
                let reply = vault.tool(
                    WRITE,
                    "set_database_value",
                    json!({"databaseId":"Tasks","noteId":"One","propertyId":"Status",
                        "value":"Done","expectedValue":"To Do"}),
                );
                match reply["error"].as_str() {
                    None => {
                        taken.fetch_add(1, Ordering::SeqCst);
                    }
                    Some(code) => assert_eq!(code, "valueChanged", "{reply}"),
                }
            });
        }
    });
    assert_eq!(taken.into_inner(), 1);
}

#[test]
fn a_command_waits_until_the_vault_is_free() {
    for args in [
        &["rename", "Projects/Plan.md", "Planned"][..],
        &["prop", "set", "Projects/Meeting.md", "status", "done"][..],
        &["recover"][..],
    ] {
        let (vault, _) = tasks();
        let lease = amby_core::structural::try_lease(&vault.root).unwrap();
        std::thread::scope(|scope| {
            let command = scope.spawn(|| run(&vault, 20_000, args, ""));
            std::thread::sleep(Duration::from_millis(700));
            assert!(!command.is_finished(), "{args:?} did not wait");
            drop(lease);
            let output = command.join().unwrap();
            assert!(output.status.success(), "{args:?}: {output:?}");
        });
    }
}

#[test]
fn a_vault_that_stays_busy_is_reported_after_the_wait() {
    let (vault, _) = tasks();
    let _lease = amby_core::structural::try_lease(&vault.root).unwrap();
    let before = vault.read("Projects/Plan.md");
    let started = Instant::now();
    let output = run(&vault, 400, &["rename", "Projects/Plan.md", "Planned"], "");
    assert!(started.elapsed() >= Duration::from_millis(400));
    assert!(started.elapsed() < Duration::from_secs(10));
    assert_eq!(output.status.code(), Some(7));
    assert_eq!(body(&output)["error"]["code"], "vaultBusy");
    assert_eq!(vault.read("Projects/Plan.md"), before);
}

#[test]
fn a_bulk_edit_waits_for_a_busy_vault_once_not_for_every_note() {
    let (vault, _) = tasks();
    for number in 0..12 {
        fs::write(
            vault.root.join(format!("Daily/{number}.md")),
            "---\nstatus: active\n---\nBody\n",
        )
        .unwrap();
    }
    let _lease = amby_core::structural::try_lease(&vault.root).unwrap();
    let started = Instant::now();
    let output = run(
        &vault,
        600,
        &[
            "bulk", "set", "status", "done", "--folder", "Daily", "--yes",
        ],
        "",
    );
    assert!(started.elapsed() < Duration::from_secs(4), "{output:?}");
    assert_eq!(output.status.code(), Some(8), "{output:?}");
    let reply = body(&output);
    let notes = reply["data"]["notes"].as_array().unwrap();
    assert_eq!(notes.len(), 13, "{reply}");
    assert!(
        notes.iter().all(|note| note["error"] == "vaultBusy"),
        "{reply}"
    );
}

/// A desktop that has another vault open: it refuses every request. Returns how many came.
fn other_desktop(vault: &Vault, work: impl FnOnce() + Send) -> usize {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let mut listener = {
        let _scope = runtime.enter();
        cli_ipc::Listener::bind(&vault.home).unwrap()
    };
    let mut asked = 0;
    std::thread::scope(|scope| {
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
                    let refusal = Err("vaultNotActive".into());
                    let _ = cli_ipc::write_response(&mut stream, refusal).await;
                }
            }
        });
        work.join().unwrap();
    });
    asked
}

#[test]
fn a_desktop_on_another_vault_does_not_end_the_wait_or_name_the_wrong_cause() {
    let (vault, _) = tasks();
    let lease = amby_core::structural::try_lease(&vault.root).unwrap();
    let asked = other_desktop(&vault, || {
        let output = run(&vault, 400, &["rename", "Projects/Plan.md", "Planned"], "");
        assert_eq!(body(&output)["error"]["code"], "vaultBusy", "{output:?}");
    });
    assert!(asked >= 1, "the desktop was not asked");
    let asked = other_desktop(&vault, || {
        std::thread::scope(|scope| {
            let command = scope.spawn(|| {
                run(
                    &vault,
                    20_000,
                    &["rename", "Projects/Plan.md", "Planned"],
                    "",
                )
            });
            std::thread::sleep(Duration::from_millis(1_500));
            drop(lease);
            let output = command.join().unwrap();
            assert!(output.status.success(), "{output:?}");
        });
    });
    // The desktop is asked now and then, not on every try.
    assert!((1..=4).contains(&asked), "asked {asked} times");
    assert!(vault.root.join("Projects/Planned.md").exists());
}

#[test]
fn parallel_appends_all_arrive() {
    let (vault, _) = tasks();
    std::thread::scope(|scope| {
        for agent in 0..8 {
            let vault = &vault;
            scope.spawn(move || {
                for round in 0..3 {
                    let output = run(
                        vault,
                        20_000,
                        &["append", "Projects/Meeting.md"],
                        &format!("- {agent}/{round}\n"),
                    );
                    assert!(output.status.success(), "{output:?}");
                }
            });
        }
    });
    let meeting = vault.read("Projects/Meeting.md");
    for agent in 0..8 {
        for round in 0..3 {
            let line = format!("- {agent}/{round}\r\n");
            assert_eq!(meeting.matches(&line).count(), 1, "{line:?} in {meeting}");
        }
    }
    assert!(meeting.starts_with(common::MEETING), "{meeting}");
}

/// Not a test: a process that holds a vault until it is killed.
#[test]
#[ignore = "started by a_killed_holder_frees_the_vault"]
fn holder() {
    let Some(root) = std::env::var_os("AMBY_TEST_HOLD") else {
        return;
    };
    let _lease = amby_core::structural::try_lease(std::path::Path::new(&root)).unwrap();
    fs::write(std::path::Path::new(&root).join("held"), "").unwrap();
    std::thread::sleep(Duration::from_secs(60));
}

#[test]
fn a_killed_holder_frees_the_vault() {
    let (vault, _) = tasks();
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "holder", "--ignored"])
        .env("AMBY_TEST_HOLD", &vault.root)
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let started = Instant::now();
    while !vault.root.join("held").exists() {
        assert!(started.elapsed() < Duration::from_secs(20));
        std::thread::sleep(Duration::from_millis(20));
    }
    let busy = run(&vault, 0, &["rename", "Projects/Plan.md", "Planned"], "");
    assert_eq!(body(&busy)["error"]["code"], "vaultBusy");
    std::thread::scope(|scope| {
        let command = scope.spawn(|| {
            run(
                &vault,
                20_000,
                &["rename", "Projects/Plan.md", "Planned"],
                "",
            )
        });
        std::thread::sleep(Duration::from_millis(300));
        child.kill().unwrap();
        child.wait().unwrap();
        let output = command.join().unwrap();
        assert!(output.status.success(), "{output:?}");
    });
}
