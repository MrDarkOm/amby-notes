//! Stage 5 CLI contract tests: shell completions and redirected TSV byte preservation.
#![allow(
    clippy::unwrap_used,
    reason = "a test fixture that cannot be set up fails the test"
)]

mod common;

use common::vault;
use serde_json::Value;
use std::process::Command;

fn run_bare(args: &[&str], home: &std::path::Path) -> std::process::Output {
    Command::new(env!("CARGO_BIN_EXE_amby"))
        .env("AMBY_APP_DATA_DIR", home)
        .env_remove("AMBY_VAULT")
        .env("LANG", "en_US.UTF-8")
        .env_remove("AMBY_LANG")
        .env_remove("LC_ALL")
        .env_remove("LC_MESSAGES")
        .args(args)
        .output()
        .unwrap()
}

#[test]
fn completions_generate_for_every_shell_without_a_vault_and_reject_unknown_shells() {
    let home = tempfile::tempdir().unwrap();

    for (shell, marker) in [
        ("powershell", "Register-ArgumentCompleter"),
        ("zsh", "#compdef amby"),
        ("bash", "complete -o default -F _amby_completions amby"),
        ("fish", "function __amby_cmd_path"),
    ] {
        let plain = run_bare(&["completions", shell], home.path());
        assert!(plain.status.success(), "{shell}: {plain:?}");
        let script = String::from_utf8(plain.stdout).unwrap();
        assert!(script.contains(marker), "{shell} missing {marker}");
        for expected in [
            "doctor",
            "outline",
            "section",
            "patch",
            "edit",
            "history",
            "completions",
        ] {
            assert!(script.contains(expected), "{shell} missing {expected}");
        }

        let json_out = run_bare(&["--json", "completions", shell], home.path());
        assert!(json_out.status.success(), "{shell} json: {json_out:?}");
        let reply: Value = serde_json::from_slice(&json_out.stdout).unwrap();
        assert_eq!(reply["ok"], true);
        assert_eq!(reply["data"]["shell"], shell);
        assert_eq!(reply["data"]["script"].as_str(), Some(script.as_str()));
    }

    let unknown = run_bare(&["--json", "completions", "csh"], home.path());
    assert_eq!(unknown.status.code(), Some(2));
    let reply: Value = serde_json::from_slice(&unknown.stdout).unwrap();
    assert_eq!(reply["error"]["code"], "usage");
    assert_eq!(reply["error"]["help"], "amby completions --help");
}

#[cfg(windows)]
#[test]
fn powershell_completion_script_parses_cleanly_in_windows_powershell() {
    let home = tempfile::tempdir().unwrap();
    let plain = run_bare(&["completions", "powershell"], home.path());
    assert!(plain.status.success());
    let script_path = home.path().join("amby-completions.ps1");
    std::fs::write(&script_path, &plain.stdout).unwrap();

    let check = Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            &format!(
                "$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('{}', [ref]$null, [ref]$e); if ($e.Count -gt 0) {{ $e | ForEach-Object {{ Write-Error $_.Message }}; exit 1 }}",
                script_path.display()
            ),
        ])
        .output();
    if let Ok(output) = check {
        assert!(
            output.status.success(),
            "PowerShell parse error: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
}

#[test]
fn redirected_search_info_and_prop_list_stay_plain_tsv_without_ansi() {
    let vault = vault(true);

    let search = vault.run(&["search", "Meeting"]);
    assert!(search.status.success());
    let search_out = String::from_utf8(search.stdout).unwrap();
    assert!(!search_out.contains('\x1b'), "{search_out}");
    assert!(
        search_out
            .lines()
            .any(|line| line == "Projects/Meeting.md\tMeeting"),
        "{search_out}"
    );

    let info = vault.run(&["info", "Meeting"]);
    assert!(info.status.success());
    let info_out = String::from_utf8(info.stdout).unwrap();
    assert!(!info_out.contains('\x1b'), "{info_out}");
    assert!(
        info_out.starts_with("Projects/Meeting.md\nid\t"),
        "{info_out}"
    );

    let props = vault.run(&["prop", "list", "Meeting"]);
    assert!(props.status.success());
    let props_out = String::from_utf8(props.stdout).unwrap();
    assert!(!props_out.contains('\x1b'), "{props_out}");
    assert!(
        props_out
            .lines()
            .any(|line| line == "status\tselect\tactive"),
        "{props_out}"
    );
}
