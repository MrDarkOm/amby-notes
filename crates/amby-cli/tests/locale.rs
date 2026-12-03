use serde_json::Value;
use std::fs;
use std::path::Path;
use std::process::Command;

fn cli(home: &Path) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_amby"));
    command.env("AMBY_APP_DATA_DIR", home);
    for key in ["AMBY_LANG", "AMBY_VAULT", "LC_ALL", "LC_MESSAGES", "LANG"] {
        command.env_remove(key);
    }
    command
}

fn assert_help_is_russian(command: &mut Command, russian: bool) {
    let output = command.arg("--help").output().expect("run amby --help");
    assert!(output.status.success());
    let text = String::from_utf8(output.stdout).expect("help output is UTF-8");
    let heading = if russian {
        "Использование"
    } else {
        "Usage"
    };
    assert!(text.contains(heading), "{text}");
}

#[test]
fn language_sources_follow_the_documented_priority() {
    let home = tempfile::tempdir().unwrap();
    let settings = home.path().join("settings.json");
    let original = "\u{feff}{\"prefs\":{\"language\":\"ru\",\"unknown\":true}}";
    fs::write(&settings, original).unwrap();

    assert_help_is_russian(
        cli(home.path())
            .arg("--lang=ru")
            .env("AMBY_LANG", "en")
            .env("LC_ALL", "C"),
        true,
    );
    assert_help_is_russian(
        cli(home.path())
            .args(["--lang", "en"])
            .env("AMBY_LANG", "ru"),
        false,
    );
    assert_help_is_russian(
        cli(home.path())
            .env("AMBY_LANG", "en")
            .env("LC_ALL", "ru_RU.UTF-8"),
        false,
    );
    assert_help_is_russian(
        cli(home.path())
            .env("LC_ALL", "C")
            .env("LC_MESSAGES", "ru_RU.UTF-8"),
        false,
    );
    assert_help_is_russian(cli(home.path()).env("LC_MESSAGES", "en-US"), false);
    assert_help_is_russian(cli(home.path()).env("LANG", "en_US.UTF-8"), true);
    assert_eq!(fs::read(&settings).unwrap(), original.as_bytes());
    assert_eq!(fs::read_dir(home.path()).unwrap().count(), 1);
}

#[test]
fn absent_or_unusable_settings_fall_back_to_lang() {
    let home = tempfile::tempdir().unwrap();
    let settings = home.path().join("settings.json");
    assert_help_is_russian(
        cli(home.path())
            .env("LC_ALL", "")
            .env("LANG", "ru_RU.UTF-8"),
        true,
    );
    assert_eq!(fs::read_dir(home.path()).unwrap().count(), 0);

    for original in ["{", r#"{"prefs":{"language":"fr"}}"#] {
        fs::write(&settings, original).unwrap();
        assert_help_is_russian(
            cli(home.path())
                .env("AMBY_LANG", "invalid")
                .env("LANG", "ru_RU.UTF-8"),
            true,
        );
        assert_eq!(fs::read(&settings).unwrap(), original.as_bytes());
    }
}

#[test]
fn language_applies_to_terminal_errors_and_preserves_json_error_codes() {
    let home = tempfile::tempdir().unwrap();
    let result = cli(home.path())
        .args(["ls", "--lang", "ru"])
        .output()
        .unwrap();
    assert_eq!(result.status.code(), Some(2));
    let stderr = String::from_utf8(result.stderr).unwrap();
    assert!(stderr.starts_with("Укажите хранилище"), "{stderr}");
    assert!(stderr.trim_end().ends_with("[vaultRequired]"), "{stderr}");

    let result = cli(home.path())
        .args(["ls", "--lang", "fr", "--json"])
        .output()
        .unwrap();
    assert_eq!(result.status.code(), Some(2));
    let reply: Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(reply["schemaVersion"], 1);
    assert_eq!(reply["error"]["code"], "usage");
}
