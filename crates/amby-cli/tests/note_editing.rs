//! Stage 4 CLI contract tests: outline, section, view stdin piping, patch, and interactive edit.
#![allow(
    clippy::unwrap_used,
    reason = "a test fixture that cannot be set up fails the test"
)]

mod common;

use common::{vault, MEETING};
use serde_json::{json, Value};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

fn run_with_stdin(
    args: &[&str],
    stdin_bytes: &[u8],
    vault_root: Option<&Path>,
    home: &Path,
) -> std::process::Output {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_amby"));
    cmd.env("AMBY_APP_DATA_DIR", home)
        .env_remove("AMBY_VAULT")
        .env("LANG", "en_US.UTF-8")
        .env_remove("AMBY_LANG")
        .env_remove("LC_ALL")
        .env_remove("LC_MESSAGES")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(root) = vault_root {
        cmd.arg("--vault").arg(root);
    }
    cmd.args(args);
    let mut child = cmd.spawn().unwrap();
    child.stdin.take().unwrap().write_all(stdin_bytes).unwrap();
    child.wait_with_output().unwrap()
}

/// Write an executable helper script that copies `source` onto the edited temp path (`$1`/`%~1`),
/// optionally also overwriting `concurrent_target` with `concurrent_source` to simulate a race.
fn make_editor_script(
    dir: &Path,
    name: &str,
    source: Option<&Path>,
    concurrent: Option<(&Path, &Path)>,
    exit_code: i32,
) -> PathBuf {
    #[cfg(windows)]
    {
        let script = dir.join(format!("{name}.cmd"));
        let mut body = String::from("@echo off\r\n");
        if let Some((target, replacement)) = concurrent {
            body.push_str(&format!(
                "copy /y \"{}\" \"{}\" >nul\r\n",
                replacement.display(),
                target.display()
            ));
        }
        if let Some(source) = source {
            body.push_str(&format!(
                "copy /y \"{}\" \"%~1\" >nul\r\n",
                source.display()
            ));
        }
        body.push_str(&format!("exit /b {exit_code}\r\n"));
        fs::write(&script, body).unwrap();
        script
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let script = dir.join(format!("{name}.sh"));
        let mut body = String::from("#!/bin/sh\n");
        if let Some((target, replacement)) = concurrent {
            body.push_str(&format!(
                "cp '{}' '{}'\n",
                replacement.display(),
                target.display()
            ));
        }
        if let Some(source) = source {
            body.push_str(&format!("cp '{}' \"$1\"\n", source.display()));
        }
        body.push_str(&format!("exit {exit_code}\n"));
        fs::write(&script, body).unwrap();
        fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).unwrap();
        script
    }
}

fn run_edit(
    vault: &common::Vault,
    args: &[&str],
    visual: Option<&str>,
    editor: Option<&str>,
) -> std::process::Output {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_amby"));
    cmd.env("AMBY_APP_DATA_DIR", &vault.home)
        .env_remove("AMBY_VAULT")
        .env("LANG", "en_US.UTF-8")
        .env_remove("AMBY_LANG")
        .env_remove("LC_ALL")
        .env_remove("LC_MESSAGES")
        .env_remove("VISUAL")
        .env_remove("EDITOR")
        .arg("--vault")
        .arg(&vault.root)
        .args(args);
    if let Some(visual) = visual {
        cmd.env("VISUAL", visual);
    }
    if let Some(editor) = editor {
        cmd.env("EDITOR", editor);
    }
    cmd.output().unwrap()
}

#[test]
fn outline_and_section_match_core_and_pipe_into_view_stdin() {
    let vault = vault(false);
    fs::write(
        vault.root.join("Projects/Guide.md"),
        "---\ntitle: Guide\nstatus: draft\n---\n# Guide\nintro\n## Notes\nfirst notes\n```\n## Not a heading\n```\n## Notes\nsecond **bold** notes\n# End\ndone\n",
    )
    .unwrap();

    // Outline is read-only and skips frontmatter and fenced code blocks.
    let outline = vault.ok(&["outline", "Guide"]);
    assert!(!vault.root.join(".amby").exists());
    assert_eq!(outline["path"], "Projects/Guide.md");
    assert_eq!(outline["total"], 4);
    assert_eq!(
        outline["headings"],
        json!([
            { "level": 1, "text": "Guide", "line": 5 },
            { "level": 2, "text": "Notes", "line": 7 },
            { "level": 2, "text": "Notes", "line": 12 },
            { "level": 1, "text": "End", "line": 14 }
        ])
    );

    let text_outline = vault.run(&["outline", "Projects/Guide.md"]);
    assert!(text_outline.status.success());
    let stdout = String::from_utf8(text_outline.stdout).unwrap();
    assert_eq!(stdout, "5\t# Guide\n7\t## Notes\n12\t## Notes\n14\t# End\n");

    // Repeated heading requires --occurrence; missing heading exits with code 3.
    let (code, err) = vault.error(&["section", "Guide", "Notes"]);
    assert_eq!(code, Some(4));
    assert_eq!(err, "headingNotUnique");

    let (code, err) = vault.error(&["section", "Guide", "Missing"]);
    assert_eq!(code, Some(3));
    assert_eq!(err, "headingNotFound");

    let (code, reply) = vault.json(&["section", "Guide", "Notes", "--occurrence=0"]);
    assert_eq!(code, Some(2));
    assert_eq!(reply["error"]["reason"], "invalidFlagValue");

    let second = vault.ok(&["section", "Guide", "Notes", "--occurrence=2"]);
    assert_eq!(second["heading"], "Notes");
    assert_eq!(second["startLine"], 12);
    assert_eq!(second["endLine"], 13);
    assert_eq!(second["content"], "## Notes\nsecond **bold** notes\n");

    // Raw text output of `amby section` pipes cleanly into `amby view -` without a vault.
    let section_raw = vault.run(&["section", "Guide", "Notes", "--occurrence", "2"]);
    assert!(section_raw.status.success());
    assert_eq!(
        String::from_utf8(section_raw.stdout.clone()).unwrap(),
        "## Notes\nsecond **bold** notes\n"
    );

    let piped = run_with_stdin(&["view", "-"], &section_raw.stdout, None, &vault.home);
    assert!(piped.status.success(), "{piped:?}");
    let rendered = String::from_utf8(piped.stdout).unwrap();
    assert!(rendered.contains("Notes"), "{rendered}");
    assert!(rendered.contains("second bold notes"), "{rendered}");
    assert!(!rendered.contains("**bold**"), "{rendered}");

    // `amby view - --props` renders frontmatter from stdin and `--json` exposes path "-".
    let stdin_doc = b"---\ntitle: Piped\nstatus: ok\n---\n# Piped\n\nBody\n";
    let viewed_props = run_with_stdin(&["view", "-", "--props"], stdin_doc, None, &vault.home);
    assert!(viewed_props.status.success(), "{viewed_props:?}");
    let props_text = String::from_utf8(viewed_props.stdout).unwrap();
    assert!(props_text.contains("Properties"), "{props_text}");
    assert!(props_text.contains("status: ok"), "{props_text}");
    assert!(props_text.contains("Body"), "{props_text}");

    let viewed_json = run_with_stdin(&["view", "-", "--json"], stdin_doc, None, &vault.home);
    assert!(viewed_json.status.success(), "{viewed_json:?}");
    let reply: Value = serde_json::from_slice(&viewed_json.stdout).unwrap();
    assert_eq!(reply["ok"], true);
    assert_eq!(reply["data"]["note"]["path"], "-");
    assert_eq!(reply["data"]["note"]["title"], "Piped");
}

#[test]
fn patch_replaces_body_fragments_with_guards_file_stdin_and_dry_run() {
    let vault = vault(false);

    // Missing --old and conflicting --new + --file are structured usage errors.
    let (code, reply) = vault.json(&["patch", "Meeting", "--new", "x"]);
    assert_eq!(code, Some(2));
    assert_eq!(reply["error"]["reason"], "missingRequiredFlag");
    assert_eq!(reply["error"]["flag"], "--old");

    let replacement_file = vault.home.join("replacement.md");
    fs::write(&replacement_file, "Notes on [[Plan]]\nand follow-up").unwrap();
    let (code, reply) = vault.json(&[
        "patch",
        "Meeting",
        "--old",
        "Agenda for [[Plan]]",
        "--new",
        "x",
        "--file",
        &replacement_file.to_string_lossy(),
    ]);
    assert_eq!(code, Some(2));
    assert_eq!(reply["error"]["reason"], "conflictingFlags");

    // Dry run returns unified diff and touches neither the note nor history.
    let preview = vault.ok(&[
        "patch",
        "Meeting",
        "--old",
        "Agenda for",
        "--new",
        "Notes on",
        "--dry-run",
    ]);
    assert_eq!(preview["dryRun"], true);
    assert_eq!(preview["changed"], true);
    assert_eq!(preview["replacements"], 1);
    assert!(preview["diff"]
        .as_str()
        .is_some_and(|diff| diff.contains("+Notes on [[Plan]]. #todo")));
    assert_eq!(vault.read("Projects/Meeting.md"), MEETING);
    assert_eq!(vault.snapshots(), 0);

    // Frontmatter keys cannot be matched; non-unique fragments fail unless --all is passed.
    let (code, err) = vault.error(&["patch", "Meeting", "--old", "status: active", "--new", "x"]);
    assert_eq!(code, Some(3));
    assert_eq!(err, "textNotFound");

    let (code, err) = vault.error(&["patch", "Meeting", "--old", "e", "--new", "E"]);
    assert_eq!(code, Some(4));
    assert_eq!(err, "textNotUnique");

    // Real patch with --file preserves CRLF and frontmatter and records a cli-edit snapshot.
    let applied = vault.ok(&[
        "patch",
        "Meeting",
        "--old",
        "Agenda for [[Plan]]",
        "--file",
        &replacement_file.to_string_lossy(),
    ]);
    assert_eq!(applied["changed"], true);
    assert_eq!(applied["replacements"], 1);
    assert!(applied["snapshotId"].is_string());
    assert_eq!(
        vault.read("Projects/Meeting.md"),
        MEETING.replace("Agenda for [[Plan]]", "Notes on [[Plan]]\r\nand follow-up")
    );
    let versions = vault.ok(&["history", "list", "Meeting"]);
    assert_eq!(versions["versions"][0]["reason"], "cli-edit");

    // --all replaces every occurrence; empty --new= deletes the match; stdin works without --new/--file.
    fs::write(
        vault.root.join("Projects/Repeat.md"),
        "TODO one\nTODO two\n",
    )
    .unwrap();
    let replaced_all = vault.ok(&[
        "patch",
        "Projects/Repeat.md",
        "--old",
        "TODO",
        "--new",
        "DONE",
        "--all",
    ]);
    assert_eq!(replaced_all["replacements"], 2);
    assert_eq!(vault.read("Projects/Repeat.md"), "DONE one\nDONE two\n");

    let deleted = vault.ok(&[
        "patch",
        "Projects/Repeat.md",
        "--old",
        "DONE ",
        "--new=",
        "--all",
    ]);
    assert_eq!(deleted["replacements"], 2);
    assert_eq!(vault.read("Projects/Repeat.md"), "one\ntwo\n");

    let stdin_patch = run_with_stdin(
        &["--json", "patch", "Projects/Repeat.md", "--old", "two"],
        b"TWO",
        Some(&vault.root),
        &vault.home,
    );
    assert!(stdin_patch.status.success(), "{stdin_patch:?}");
    let reply: Value = serde_json::from_slice(&stdin_patch.stdout).unwrap();
    assert_eq!(reply["ok"], true);
    assert_eq!(reply["data"]["replacements"], 1);
    assert_eq!(vault.read("Projects/Repeat.md"), "one\nTWO\n");
}

#[test]
fn interactive_edit_preserves_bom_frontmatter_skips_noop_and_refuses_conflicts() {
    let vault = vault(false);
    let note_path = vault.root.join("Projects/Bom.md");
    let original = "\u{feff}---\r\namby-id: 01JC0000000000000000000099\r\ntags: [work]\r\n---\r\n# Title\r\n\r\nOriginal body.\r\n";
    fs::write(&note_path, original).unwrap();

    // No VISUAL/EDITOR configured fails cleanly before touching the note.
    let missing = run_edit(&vault, &["--json", "edit", "Projects/Bom.md"], None, None);
    assert_eq!(missing.status.code(), Some(1));
    let reply: Value = serde_json::from_slice(&missing.stdout).unwrap();
    assert_eq!(reply["error"]["code"], "editorUnavailable");

    let scripts = tempfile::tempdir().unwrap();

    // No-op edit (even with LF-normalized identical body) writes nothing and creates no snapshot.
    let lf_same = scripts.path().join("lf-same.md");
    fs::write(&lf_same, "# Title\n\nOriginal body.\n").unwrap();
    let noop_script = make_editor_script(scripts.path(), "noop", Some(&lf_same), None, 0);
    let noop_cmd = format!("\"{}\"", noop_script.display());
    let noop = run_edit(
        &vault,
        &["--json", "edit", "Projects/Bom.md"],
        None,
        Some(&noop_cmd),
    );
    assert_eq!(noop.status.code(), Some(0), "{noop:?}");
    let reply: Value = serde_json::from_slice(&noop.stdout).unwrap();
    assert_eq!(reply["data"]["changed"], false);
    assert_eq!(reply["data"]["snapshotId"], Value::Null);
    assert_eq!(fs::read(&note_path).unwrap(), original.as_bytes());
    assert_eq!(vault.snapshots(), 0);

    // Non-zero editor exit aborts without committing.
    let edited_body = scripts.path().join("edited.md");
    fs::write(&edited_body, "# Title\n\nUpdated body.\n").unwrap();
    let fail_script = make_editor_script(scripts.path(), "fail", Some(&edited_body), None, 1);
    let fail_cmd = format!("\"{}\"", fail_script.display());
    let failed = run_edit(
        &vault,
        &["--json", "edit", "Projects/Bom.md"],
        Some(&fail_cmd),
        None,
    );
    assert_eq!(failed.status.code(), Some(1));
    let reply: Value = serde_json::from_slice(&failed.stdout).unwrap();
    assert_eq!(reply["error"]["code"], "editorFailed");
    assert_eq!(fs::read(&note_path).unwrap(), original.as_bytes());
    assert_eq!(vault.snapshots(), 0);

    // Dry run prints diff and leaves file untouched.
    let edit_script = make_editor_script(scripts.path(), "edit", Some(&edited_body), None, 0);
    let edit_cmd = format!("\"{}\"", edit_script.display());
    let preview = run_edit(
        &vault,
        &["--json", "edit", "Projects/Bom.md", "--dry-run"],
        Some(&edit_cmd),
        Some("ignored-editor"),
    );
    assert_eq!(preview.status.code(), Some(0), "{preview:?}");
    let reply: Value = serde_json::from_slice(&preview.stdout).unwrap();
    assert_eq!(reply["data"]["dryRun"], true);
    assert_eq!(reply["data"]["changed"], true);
    assert!(reply["data"]["diff"]
        .as_str()
        .is_some_and(|diff| diff.contains("+Updated body.")));
    assert_eq!(fs::read(&note_path).unwrap(), original.as_bytes());
    assert_eq!(vault.snapshots(), 0);

    // Concurrent external modification while editor is open returns revisionConflict (exit 6).
    let concurrent_note = scripts.path().join("concurrent.md");
    let concurrent_text = original.replace("Original body.", "External concurrent edit.");
    fs::write(&concurrent_note, &concurrent_text).unwrap();
    let race_script = make_editor_script(
        scripts.path(),
        "race",
        Some(&edited_body),
        Some((&note_path, &concurrent_note)),
        0,
    );
    let race_cmd = format!("\"{}\"", race_script.display());
    let conflict = run_edit(
        &vault,
        &["--json", "edit", "Projects/Bom.md"],
        Some(&race_cmd),
        None,
    );
    assert_eq!(conflict.status.code(), Some(6), "{conflict:?}");
    let reply: Value = serde_json::from_slice(&conflict.stdout).unwrap();
    assert_eq!(reply["error"]["code"], "revisionConflict");
    assert_eq!(fs::read(&note_path).unwrap(), concurrent_text.as_bytes());
    assert_eq!(vault.snapshots(), 0);

    // Clean edit commits via VISUAL, preserves BOM + frontmatter + CRLF, and snapshots cli-edit.
    fs::write(&note_path, original).unwrap();
    let committed = run_edit(
        &vault,
        &["--json", "edit", "Projects/Bom.md"],
        Some(&edit_cmd),
        Some("broken-editor-must-not-run"),
    );
    assert_eq!(committed.status.code(), Some(0), "{committed:?}");
    let reply: Value = serde_json::from_slice(&committed.stdout).unwrap();
    assert_eq!(reply["data"]["changed"], true);
    assert!(reply["data"]["snapshotId"].is_string());
    let expected = "\u{feff}---\r\namby-id: 01JC0000000000000000000099\r\ntags: [work]\r\n---\r\n# Title\r\n\r\nUpdated body.\r\n";
    assert_eq!(fs::read(&note_path).unwrap(), expected.as_bytes());
    let versions = vault.ok(&["history", "list", "Projects/Bom.md"]);
    assert_eq!(versions["versions"][0]["reason"], "cli-edit");

    // Malformed frontmatter is refused before opening any editor.
    fs::write(
        vault.root.join("Projects/Broken.md"),
        "---\nunterminated: [\nbody\n",
    )
    .unwrap();
    let broken = run_edit(
        &vault,
        &["--json", "edit", "Projects/Broken.md"],
        Some(&fail_cmd),
        None,
    );
    assert_eq!(broken.status.code(), Some(2), "{broken:?}");
    let reply: Value = serde_json::from_slice(&broken.stdout).unwrap();
    assert_eq!(reply["error"]["code"], "invalidFrontmatter");
}
