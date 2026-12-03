//! `amby db guide`: the instructions for an agent, and the proof that its own commands work
//! (docs/road/agent-tasks.md, step 6).
#![allow(
    clippy::unwrap_used,
    reason = "a fixture that cannot be set up fails the test"
)]

mod common;

use common::{vault, Vault};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::process::{Command, Output};

const WRITE: Option<&str> = Some("--allow-write");

/// Every file of the vault, the service folders included.
fn snapshot(root: &Path) -> BTreeMap<String, Vec<u8>> {
    fn walk(root: &Path, folder: &Path, files: &mut BTreeMap<String, Vec<u8>>) {
        for entry in fs::read_dir(folder).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(root, &path, files);
            } else {
                let name = path
                    .strip_prefix(root)
                    .unwrap()
                    .to_string_lossy()
                    .into_owned();
                files.insert(name, fs::read(&path).unwrap());
            }
        }
    }
    let mut files = BTreeMap::new();
    walk(root, root, &mut files);
    files
}

fn russian_labels() -> Value {
    json!({
        "property:status":"Статус","status:todo":"К выполнению","status:inProgress":"В работе",
        "status:review":"На проверке","status:done":"Готово","property:assignee":"Исполнитель",
        "assignee:agent":"Агент","assignee:owner":"Владелец","property:labels":"Метки",
        "property:dependsOn":"Зависит от","property:blocks":"Блокирует",
        "property:session":"Сессия","view:board":"Доска","view:table":"Таблица",
        "template:task":"Задача","heading:description":"Описание",
        "heading:criteria":"Критерии приёмки","heading:notes":"Заметки"
    })
}

/// Names a shell and the `NAME=VALUE` grammar would trip over.
fn hostile_labels() -> Value {
    json!({
        "property:status":"Work flow","status:todo":"To \"Do\" $HOME","status:inProgress":"In `work` 100%",
        "status:review":"Check = it!","status:done":"Done: yes\\no","property:assignee":"Who",
        "assignee:agent":"it's an agent","assignee:owner":"-owner"
    })
}

fn task_board(vault: &Vault, name: &str, labels: Value) -> String {
    let created = vault.tool(
        WRITE,
        "create_database",
        json!({"parent":".","name":name,"kind":"taskBoard","labels":labels}),
    );
    assert!(created.get("error").is_none(), "{created}");
    created["databaseId"].as_str().unwrap().to_owned()
}

fn guide(vault: &Vault, database: &str) -> String {
    let output = vault.run(&["db", "guide", database]);
    assert!(output.status.success(), "{output:?}");
    String::from_utf8(output.stdout).unwrap()
}

/// The commands of a guide: the code spans that start with `amby ` or `echo `.
fn spans(text: &str) -> Vec<String> {
    text.lines()
        .flat_map(|line| line.split('`').skip(1).step_by(2))
        .filter(|span| span.starts_with("amby ") || span.starts_with("echo "))
        .map(str::to_owned)
        .collect()
}

/// A shell in which `amby` is the binary under test and the vault is chosen as the guide says:
/// by `AMBY_VAULT`.
struct Shell {
    bin: tempfile::TempDir,
}

impl Shell {
    fn new() -> Self {
        let bin = tempfile::tempdir().unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(env!("CARGO_BIN_EXE_amby"), bin.path().join("amby")).unwrap();
        #[cfg(windows)]
        fs::copy(env!("CARGO_BIN_EXE_amby"), bin.path().join("amby.exe")).unwrap();
        Self { bin }
    }

    fn sh_program() -> std::path::PathBuf {
        #[cfg(windows)]
        {
            for candidate in [
                r"C:\Program Files\Git\bin\sh.exe",
                r"C:\Program Files\Git\usr\bin\sh.exe",
                r"C:\Program Files (x86)\Git\bin\sh.exe",
            ] {
                let path = std::path::Path::new(candidate);
                if path.is_file() {
                    return path.to_path_buf();
                }
            }
        }
        std::path::PathBuf::from("sh")
    }

    fn run(&self, vault: &Vault, command: &str) -> Output {
        let existing = std::env::var_os("PATH").unwrap_or_default();
        let path = std::env::join_paths(
            std::iter::once(self.bin.path().to_path_buf()).chain(std::env::split_paths(&existing)),
        )
        .unwrap();
        Command::new(Self::sh_program())
            .arg("-c")
            .arg(command)
            .env("PATH", path)
            .env("AMBY_VAULT", &vault.root)
            .env("AMBY_APP_DATA_DIR", &vault.home)
            .env("LANG", "en_US.UTF-8")
            .env_remove("AMBY_LANG")
            .env_remove("LC_ALL")
            .env_remove("LC_MESSAGES")
            .output()
            .unwrap()
    }
}

fn stdout(output: &Output) -> String {
    String::from_utf8_lossy(&output.stdout).into_owned()
}

fn ok(output: &Output, what: &str) {
    assert!(output.status.success(), "{what}: {output:?}");
}

/// Follows a guide as an agent would, using nothing but its own commands. The names are what
/// the board was made with. A second agent, with its own name, is refused at every step.
fn follow(vault: &Vault, database: &str, working: &str, review: &str, done: &str) {
    let shell = Shell::new();
    let text = guide(vault, database);
    let commands = spans(&text);
    let find =
        |needle: &str| -> Vec<&String> { commands.iter().filter(|c| c.contains(needle)).collect() };
    let title = "Fix the helmet";
    let fill_as = |command: &str, handle: &str, agent: &str| {
        command
            .replace("\"TITLE\"", &format!("\"{title}\""))
            .replace("HANDLE", handle)
            .replace("AGENT", agent)
    };
    let fill = |command: &str, handle: &str| fill_as(command, handle, "agent-A");

    // Create a task, then find it by the guide's list command.
    let new = find("db new");
    assert_eq!(new.len(), 1, "{text}");
    ok(&shell.run(vault, &fill(new[0], "")), "new");
    let list = find("db rows");
    assert_eq!(list.len(), 1, "{text}");
    let listed = shell.run(vault, list[0]);
    ok(&listed, "list");
    let listed = stdout(&listed);
    let line = listed.lines().find(|l| l.contains(title)).expect(&listed);
    let handle = line.split('\t').next().unwrap().to_owned();
    assert_eq!(handle.len(), 6, "{line}");
    let folder = vault.ok(&["db", "rows", database])["database"]["path"]
        .as_str()
        .unwrap()
        .to_owned();
    let note = vault.root.join(&folder).join(format!("{title}.md"));

    // Read the task.
    let read = find("db cat");
    assert_eq!(read.len(), 1, "{text}");
    let body = shell.run(vault, &fill(read[0], &handle));
    ok(&body, "cat");
    assert!(stdout(&body).contains(title), "{body:?}");

    // Take it; a second agent, with its own name, is refused.
    let sets = find("db set");
    assert_eq!(sets.len(), 2, "take and review: {text}");
    ok(&shell.run(vault, &fill(sets[0], &handle)), "take");
    let refused = shell.run(vault, &fill_as(sets[0], &handle, "agent-B"));
    assert_eq!(refused.status.code(), Some(6), "{refused:?}");
    assert!(
        String::from_utf8_lossy(&refused.stderr)
            .to_lowercase()
            .contains("expected"),
        "readable refusal: {refused:?}"
    );
    let json = vault.ok(&["db", "rows", database]);
    assert!(
        json["rows"][0]["display"]
            .as_object()
            .unwrap()
            .values()
            .any(|value| value == working),
        "{json}"
    );
    assert!(
        json["rows"][0]["display"]
            .as_object()
            .unwrap()
            .values()
            .any(|value| value == "agent-A"),
        "the task is bound to its taker: {json}"
    );

    // The other agent can neither add to the task nor hand it over.
    let append = find("db append");
    assert_eq!(append.len(), 1, "{text}");
    let progress = vault.root.join("progress note.txt");
    fs::write(
        &progress,
        "Short note \u{41f}\u{440}\u{438}\u{432}\u{435}\u{442}\n",
    )
    .unwrap();
    // The path has a space, and on Windows backslashes: only the quotes of the guide keep it whole.
    // The fixture's root is canonical, which on Windows means a `\\?\` prefix that nobody types and
    // whose doubled backslash a POSIX shell halves.
    let shown = progress.display().to_string();
    let shown = shown.strip_prefix(r"\\?\").unwrap_or(&shown);
    let append = append[0].replace("PATH", shown);
    let taken = fs::read(&note).unwrap();
    for command in [&append, sets[1]] {
        let refused = shell.run(vault, &fill_as(command, &handle, "agent-B"));
        assert_eq!(refused.status.code(), Some(6), "{command}: {refused:?}");
    }
    assert_eq!(
        fs::read(&note).unwrap(),
        taken,
        "nothing of agent B reached the task"
    );

    // Record progress.
    ok(&shell.run(vault, &fill(&append, &handle)), "append");
    assert!(
        fs::read_to_string(&note)
            .unwrap()
            .contains("Short note \u{41f}\u{440}\u{438}\u{432}\u{435}\u{442}"),
        "{text}"
    );

    // Move it to review.
    ok(&shell.run(vault, &fill(sets[1], &handle)), "review");
    let json = vault.ok(&["db", "rows", database]);
    let shown = json["rows"][0]["display"].as_object().unwrap();
    assert!(shown.values().any(|value| value == review), "{json}");
    assert!(
        shown.values().all(|value| value != done),
        "never done: {json}"
    );
    assert!(commands.iter().all(|c| !c.contains(done)), "{text}");
}

#[test]
fn an_english_agent_can_follow_the_guide_to_the_letter() {
    let vault = vault(false);
    let id = task_board(&vault, "Tasks", json!({}));
    follow(&vault, &id, "In Progress", "Review", "Done");
}

#[test]
fn a_russian_agent_can_follow_the_guide_to_the_letter() {
    let vault = vault(false);
    let id = task_board(&vault, "Задачи", russian_labels());
    let text = guide(&vault, &id);
    assert!(
        text.contains("К выполнению") && text.contains("Исполнитель"),
        "{text}"
    );
    follow(&vault, &id, "В работе", "На проверке", "Готово");
}

#[test]
fn hostile_names_are_given_by_id_and_the_commands_still_work() {
    let vault = vault(false);
    let id = task_board(&vault, "Hostile", hostile_labels());
    let text = guide(&vault, &id);
    for command in spans(&text) {
        for bad in ['$', '%', '\\', '!', '\''] {
            assert!(!command.contains(bad), "{bad:?} in {command}\n{text}");
        }
    }
    follow(
        &vault,
        &id,
        "In `work` 100%",
        "Check = it!",
        "Done: yes\\no",
    );
}

#[test]
fn the_text_and_the_json_are_one_and_the_desktop_gets_the_same() {
    let vault = vault(false);
    let id = task_board(&vault, "Tasks", json!({}));
    let text = guide(&vault, &id);
    let data = vault.ok(&["db", "guide", &id]);
    assert_eq!(data["text"], text, "{data}");
    assert_eq!(data["databaseId"], id.as_str(), "{data}");
    assert_eq!(data["name"], "Tasks", "{data}");
    // By title and by folder the same database answers with the same text.
    assert_eq!(guide(&vault, "tasks"), text);
    assert_eq!(guide(&vault, "./Tasks"), text);
    // The desktop asks the core function the command calls.
    let from_core = amby_core::vault_tools::database_guide::read(&vault.root, &id).unwrap();
    assert_eq!(from_core.text, text);
    assert_eq!(from_core.database_id, id);
    // No absolute path of the vault, only its folder name.
    let name = vault
        .root
        .file_name()
        .unwrap()
        .to_string_lossy()
        .into_owned();
    assert!(text.contains(&name), "{text}");
    assert!(!text.contains(vault.root.to_str().unwrap()), "{text}");
    assert!(text.lines().count() < 40, "{text}");
}

#[test]
fn the_guide_writes_nothing() {
    let vault = vault(false);
    let id = task_board(&vault, "Tasks", json!({}));
    vault.ok(&["db", "new", "Tasks", "One"]);
    let before = snapshot(&vault.root);
    guide(&vault, &id);
    vault.ok(&["db", "guide", "Tasks"]);
    assert_eq!(snapshot(&vault.root), before);
}

#[test]
fn a_wrong_vault_cannot_resolve_the_database_the_guide_names() {
    let right = vault(false);
    let id = task_board(&right, "Tasks", json!({}));
    let wrong = vault(false);
    // Another vault with a database of the same title.
    task_board(&wrong, "Tasks", json!({}));
    wrong.ok(&["db", "new", "Tasks", "Theirs"]);
    let before = snapshot(&wrong.root);
    let shell = Shell::new();
    let text = guide(&right, &id);
    for command in spans(&text) {
        if !command.contains("db ") {
            continue;
        }
        let output = shell.run(
            &wrong,
            &command
                .replace("HANDLE", "abcdef")
                .replace("AGENT", "agent-A")
                .replace("\"TITLE\"", "\"X\""),
        );
        assert_eq!(output.status.code(), Some(3), "{command}: {output:?}");
    }
    assert_eq!(snapshot(&wrong.root), before);
    let (code, error) = wrong.error(&["db", "guide", &id]);
    assert_eq!((code, error.as_str()), (Some(3), "notFound"));
}

#[test]
fn refusals_are_those_of_the_other_database_reads() {
    let vault = vault(false);
    task_board(&vault, "Tasks", json!({}));
    let (code, error) = vault.error(&["db", "guide", "Nope"]);
    assert_eq!((code, error.as_str()), (Some(3), "notFound"));
    // Two databases of one title are ambiguous until one is named by its folder.
    fs::create_dir_all(vault.root.join("Other")).unwrap();
    let second = vault.tool(
        WRITE,
        "create_database",
        json!({"parent":"Other","name":"Tasks","kind":"taskBoard"}),
    );
    assert!(second.get("error").is_none(), "{second}");
    let (code, error) = vault.error(&["db", "guide", "Tasks"]);
    assert_eq!((code, error.as_str()), (Some(4), "ambiguousDatabase"));
    assert!(guide(&vault, "./Other/Tasks").contains("Tasks"));
    // Options that do not apply are usage errors.
    for args in [
        vec!["db", "guide", "Tasks", "--dry-run"],
        vec!["db", "guide", "Tasks", "--where", "Status=Done"],
        vec!["db", "guide", "Tasks", "--limit", "3"],
        vec!["db", "guide", "Tasks", "--set", "A=b"],
        vec!["db", "guide", "Tasks", "--if", "x"],
        vec!["db", "guide"],
    ] {
        let (code, error) = vault.error(&args);
        assert_eq!((code, error.as_str()), (Some(2), "usage"), "{args:?}");
    }
    // The module is needed, as for every `db` command.
    fs::create_dir_all(vault.root.join(".amby")).unwrap();
    fs::write(
        vault.root.join(".amby/workspace.json"),
        r#"{"profile":{"id":"custom","catalogRevision":"2026-11-20"},"enabledModules":["amby.tags"]}"#,
    )
    .unwrap();
    let (code, error) = vault.error(&["db", "guide", "Tasks"]);
    assert_eq!(error, "moduleDisabled", "{code:?}");
}

#[test]
fn a_database_without_status_and_a_status_that_groups_nothing_get_a_valid_guide() {
    let vault = vault(false);
    let plain = vault.tool(
        WRITE,
        "create_database",
        json!({"parent":".","name":"Plain"}),
    );
    let id = plain["databaseId"].as_str().unwrap().to_owned();
    let text = guide(&vault, &id);
    assert!(text.lines().count() < 40, "{text}");
    let commands = spans(&text);
    let shell = Shell::new();
    let new = commands.iter().find(|c| c.contains("db new")).unwrap();
    ok(
        &shell.run(&vault, &new.replace("\"TITLE\"", "\"A row\"")),
        "new",
    );
    let list = commands.iter().find(|c| c.contains("db rows")).unwrap();
    let listed = shell.run(&vault, list);
    ok(&listed, "list");
    assert!(stdout(&listed).contains("A row"), "{listed:?}");
    // A database with two Status properties and no board that groups by one has no workflow.
    let board = task_board(&vault, "Tasks", json!({}));
    let added = vault.tool(
        WRITE,
        "add_database_property",
        json!({"databaseId":board,"name":"Phase","propertyType":"status",
            "options":["Open","Closed"],
            "expectedRevision":vault.ok(&["db","show","Tasks"])["database"]["revision"]}),
    );
    assert!(added.get("error").is_none(), "{added}");
    let manifest_path = vault.root.join("Tasks/Tasks.json");
    let mut manifest: Value = serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
    manifest["views"]
        .as_array_mut()
        .unwrap()
        .retain(|v| v["layout"] != "board");
    let order = manifest["views"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v["viewId"].clone())
        .collect::<Vec<_>>();
    manifest["defaultViewId"] = order[0].clone();
    manifest["viewOrder"] = json!(order);
    fs::write(
        &manifest_path,
        serde_json::to_vec_pretty(&manifest).unwrap(),
    )
    .unwrap();
    let text = guide(&vault, &board);
    assert!(
        spans(&text).iter().all(|c| !c.contains("--where")),
        "{text}"
    );
}

#[test]
fn the_help_lists_the_guide() {
    let vault = vault(false);
    let help = String::from_utf8(vault.run(&["db", "--help"]).stdout).unwrap();
    assert!(help.contains("db guide DB"), "{help}");
}

/// A task board with one row `title`, its database ID and the row's handle.
fn board_with(vault: &Vault, title: &str) -> (String, String) {
    let id = task_board(vault, "Tasks", json!({}));
    let row = vault.ok(&["db", "new", &id, title]);
    (id, row["handle"].as_str().unwrap().to_owned())
}

fn append_file(vault: &Vault, name: &str, text: &str) -> String {
    let path = vault.root.join(name);
    fs::write(&path, text).unwrap();
    path.display().to_string()
}

#[test]
fn db_cat_and_append_never_reach_a_note_of_the_same_title_elsewhere() {
    let vault = vault(false);
    let (id, handle) = board_with(&vault, "Twin");
    // A note of the same title outside the database, and a same-named database in another vault.
    fs::write(vault.root.join("Twin.md"), "# Twin\n\nOutside.\n").unwrap();
    let other = self::vault(false);
    let (other_id, _) = board_with(&other, "Twin");
    let outside = fs::read(vault.root.join("Twin.md")).unwrap();
    let theirs = snapshot(&other.root);
    let file = append_file(&vault, "note.txt", "Progress\n");
    let appended = vault.ok(&["db", "append", &id, &handle, "--file", &file]);
    assert_eq!(appended["path"], "Tasks/Twin.md", "{appended}");
    // By title too: the row of that database, not the note outside.
    vault.ok(&["db", "append", &id, "twin", "--file", &file]);
    assert!(vault.read("Tasks/Twin.md").matches("Progress").count() == 2);
    assert_eq!(fs::read(vault.root.join("Twin.md")).unwrap(), outside);
    let cat = vault.ok(&["db", "cat", &id, &handle]);
    assert!(
        cat["content"].as_str().unwrap().contains("Progress"),
        "{cat}"
    );
    assert_eq!(cat["note"]["path"], "Tasks/Twin.md", "{cat}");
    // The other vault answers notFound to this vault's database ID and stays as it was.
    for args in [
        vec!["db", "cat", &id, &handle],
        vec!["db", "append", &id, &handle, "--file", &file],
    ] {
        let (code, error) = other.error(&args);
        assert_eq!((code, error.as_str()), (Some(3), "notFound"), "{args:?}");
    }
    assert_eq!(snapshot(&other.root), theirs);
    let _ = other_id;
}

#[test]
fn an_ambiguous_title_is_refused_with_candidates_and_nothing_is_written() {
    let vault = vault(false);
    let (id, _) = board_with(&vault, "Twin");
    vault.ok(&["db", "new", &id, "Twin", "--duplicate"]);
    let file = append_file(&vault, "note.txt", "x\n");
    let before = snapshot(&vault.root);
    let (code, reply) = vault.json(&["db", "append", &id, "Twin", "--file", &file]);
    assert_eq!(code, Some(4), "{reply}");
    assert_eq!(reply["error"]["code"], "ambiguousNote", "{reply}");
    assert_eq!(
        reply["error"]["candidates"].as_array().unwrap().len(),
        2,
        "{reply}"
    );
    let (code, error) = vault.error(&["db", "cat", &id, "Twin"]);
    assert_eq!((code, error.as_str()), (Some(4), "ambiguousNote"));
    assert_eq!(snapshot(&vault.root), before);
}

#[test]
fn append_keeps_non_ascii_text_the_bom_and_the_line_endings_and_dry_run_writes_nothing() {
    let vault = vault(false);
    let (id, _) = board_with(&vault, "Plain");
    let crlf =
        "\u{feff}---\r\namby-id: 01JD0000000000000000000001\r\nStatus: To Do\r\n---\r\nBody\r\n";
    fs::write(vault.root.join("Tasks/Crlf.md"), crlf).unwrap();
    let file = append_file(
        &vault,
        "note.txt",
        "\u{41f}\u{440}\u{438}\u{432}\u{435}\u{442}, \u{43c}\u{438}\u{440} \u{2713}\n",
    );
    let preview = vault.ok(&[
        "db",
        "append",
        &id,
        "01JD0000000000000000000001",
        "--file",
        &file,
        "--dry-run",
    ]);
    assert_eq!(preview["dryRun"], true, "{preview}");
    assert!(
        preview["diff"]
            .as_str()
            .unwrap()
            .contains("\u{43c}\u{438}\u{440}"),
        "{preview}"
    );
    assert_eq!(
        fs::read(vault.root.join("Tasks/Crlf.md")).unwrap(),
        crlf.as_bytes()
    );
    vault.ok(&["db", "append", &id, "Crlf", "--file", &file]);
    let after = fs::read(vault.root.join("Tasks/Crlf.md")).unwrap();
    assert!(
        after.starts_with(crlf.as_bytes()),
        "{}",
        String::from_utf8_lossy(&after)
    );
    assert!(String::from_utf8(after).unwrap().ends_with(
        "\u{41f}\u{440}\u{438}\u{432}\u{435}\u{442}, \u{43c}\u{438}\u{440} \u{2713}\r\n"
    ));
    // Options that do not fit are usage errors.
    for args in [
        vec!["db", "cat", &id, "Crlf", "--file", &file],
        vec!["db", "cat", &id, "Crlf", "--dry-run"],
        vec!["db", "append", &id, "Crlf", "--limit", "2"],
    ] {
        let (code, error) = vault.error(&args);
        assert_eq!((code, error.as_str()), (Some(2), "usage"), "{args:?}");
    }
}

#[test]
fn parallel_appends_by_handle_all_land() {
    let vault = vault(false);
    let (id, handle) = board_with(&vault, "Busy");
    let files: Vec<_> = (0..6)
        .map(|n| append_file(&vault, &format!("p{n}.txt"), &format!("line number {n}\n")))
        .collect();
    std::thread::scope(|scope| {
        for file in &files {
            let (vault, id, handle) = (&vault, &id, &handle);
            scope.spawn(move || {
                let output = vault.run(&["db", "append", id, handle, "--file", file]);
                assert!(output.status.success(), "{output:?}");
            });
        }
    });
    let note = vault.read("Tasks/Busy.md");
    for n in 0..6 {
        assert_eq!(
            note.matches(&format!("line number {n}")).count(),
            1,
            "{note}"
        );
    }
}

#[test]
fn a_text_error_shows_its_stable_code_after_the_sentence_and_nothing_else_changes() {
    let vault = vault(false);
    task_board(&vault, "Tasks", json!({}));
    let output = vault.run(&["db", "rows", "Nope"]);
    assert_eq!(output.status.code(), Some(3), "{output:?}");
    assert!(output.stdout.is_empty());
    let stderr = String::from_utf8(output.stderr).unwrap();
    assert_eq!(
        stderr.lines().next(),
        Some("Not found. Check the name or the path. [notFound]"),
        "{stderr}"
    );
    // Both languages, from the one place that prints errors.
    let russian = Command::new(env!("CARGO_BIN_EXE_amby"))
        .env("AMBY_APP_DATA_DIR", &vault.home)
        .env("LANG", "ru_RU.UTF-8")
        .env_remove("AMBY_LANG")
        .env_remove("LC_ALL")
        .env_remove("LC_MESSAGES")
        .arg("--vault")
        .arg(&vault.root)
        .args(["db", "rows", "Nope"])
        .output()
        .unwrap();
    let stderr = String::from_utf8(russian.stderr).unwrap();
    assert_eq!(
        stderr.lines().next(),
        Some("Не найдено. Проверьте имя или путь. [notFound]"),
        "{stderr}"
    );
    // A command that is not a command, and a refusal with detail: the code ends the first line.
    let usage = vault.run(&["db", "guide"]);
    assert!(String::from_utf8(usage.stderr)
        .unwrap()
        .starts_with("Wrong number of arguments. Run 'amby db guide --help'. [usage]\n"));
    // The JSON error and the exit code are as they were: the code is a field, the text has none.
    let (code, error) = vault.error(&["db", "rows", "Nope"]);
    assert_eq!((code, error.as_str()), (Some(3), "notFound"));
}
