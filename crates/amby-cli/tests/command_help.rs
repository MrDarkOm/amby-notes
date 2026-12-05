mod common;

use common::vault;

#[test]
fn repeatable_vault_and_end_of_options() {
    let vault = vault(false);
    // The test helper supplies --vault first, so this also tests last-value-wins.
    let unavailable = vault.root.join("missing");
    let (exit, result) = vault.json(&["--vault", &unavailable.to_string_lossy(), "ls"]);
    assert_eq!(exit, Some(3));
    assert_eq!(result["error"]["code"], "vaultNotFound");

    let (exit, result) = vault.json(&["search", "--", "--json"]);
    assert_eq!(exit, Some(0), "{result}");
    assert_eq!(result["schemaVersion"], 1);
}

#[test]
fn duplicate_limit_is_a_json_usage_error() {
    let (exit, result) = vault(false).json(&["search", "--limit", "3", "--limit", "4"]);
    assert_eq!(exit, Some(2));
    assert_eq!(result["schemaVersion"], 1);
    assert_eq!(result["error"]["code"], "usage");
    assert_eq!(result["error"]["reason"], "duplicateFlag");
    assert_eq!(result["error"]["flag"], "--limit");
}

#[test]
fn missing_value_does_not_consume_json() {
    let output = vault(false).run(&["search", "--tag", "--json", "--help"]);
    assert_eq!(output.status.code(), Some(2));
    let result: serde_json::Value =
        serde_json::from_slice(&output.stdout).expect("JSON error envelope");
    assert_eq!(result["schemaVersion"], 1);
    assert_eq!(result["error"]["code"], "usage");
    assert_eq!(result["error"]["reason"], "missingFlagValue");
    assert_eq!(result["error"]["flag"], "--tag");
    assert_eq!(result["error"]["help"], "amby search --help");
}

#[test]
fn localized_help_resolves_overview_groups_and_commands() {
    let vault = vault(false);
    let overview = vault.ok(&["help", "--lang=en"]);
    let text = overview["usage"].as_str().expect("usage text");
    assert!(
        text.contains("local-first Markdown workspace CLI"),
        "{text}"
    );
    assert!(text.lines().count() <= 30, "{text}");
    assert!(text.contains("db, workshop"), "{text}");
    assert!(!text.contains("db set DB ROW"), "{text}");
    assert!(!text.contains('\u{1b}'), "{text}");

    for (english, russian, path, text) in [
        (
            vec!["db", "--help", "--lang=en"],
            vec!["help", "db", "--lang=ru"],
            "db",
            "db set DB ROW",
        ),
        (
            vec!["db", "set", "--help", "--lang=en"],
            vec!["help", "db", "set", "--lang=ru"],
            "db set",
            "--only-if",
        ),
        (
            vec!["help", "search", "--lang=en"],
            vec!["search", "-h", "--lang=ru"],
            "search",
            "--limit N",
        ),
        (
            vec!["db", "view", "--help", "--lang=en"],
            vec!["help", "db", "view", "--lang=ru"],
            "db view",
            "--props",
        ),
        (
            vec!["db", "view", "add", "--help", "--lang=en"],
            vec!["help", "db", "view", "add", "--lang=ru"],
            "db view add",
            "--layout",
        ),
        (
            vec!["outline", "--help", "--lang=en"],
            vec!["help", "outline", "--lang=ru"],
            "outline",
            "NOTE",
        ),
        (
            vec!["section", "--help", "--lang=en"],
            vec!["help", "section", "--lang=ru"],
            "section",
            "--occurrence N",
        ),
        (
            vec!["edit", "--help", "--lang=en"],
            vec!["help", "edit", "--lang=ru"],
            "edit",
            "--dry-run",
        ),
        (
            vec!["patch", "--help", "--lang=en"],
            vec!["help", "patch", "--lang=ru"],
            "patch",
            "--old TEXT",
        ),
        (
            vec!["workshop", "page", "new", "--help", "--lang=en"],
            vec!["help", "workshop", "page", "new", "--lang=ru"],
            "workshop page new",
            "--level-id ID",
        ),
        (
            vec!["completions", "--help", "--lang=en"],
            vec!["help", "completions", "--lang=ru"],
            "completions",
            "SHELL",
        ),
    ] {
        let en = vault.ok(&english);
        let ru = vault.ok(&russian);
        assert_eq!(en["command"], path);
        assert_eq!(ru["command"], path);
        assert!(
            en["usage"]
                .as_str()
                .is_some_and(|usage| usage.contains("Usage") && usage.contains(text)),
            "{en}"
        );
        assert!(
            ru["usage"]
                .as_str()
                .is_some_and(|usage| usage.contains("Использование") && usage.contains(text)),
            "{ru}"
        );
    }
}

#[test]
fn db_view_accepts_add_as_a_database_operand() {
    let vault = vault(false);
    let (exit, result) = vault.json(&["db", "view", "add", "Row", "--props"]);
    assert_ne!(exit, Some(2), "{result}");
}

#[test]
fn flag_diagnostics_include_available_corrections() {
    let vault = vault(false);
    let (_, reply) = vault.json(&["search", "--limt", "3"]);
    assert_eq!(reply["error"]["reason"], "unknownFlag");
    assert_eq!(reply["error"]["flag"], "--limt");
    assert_eq!(reply["error"]["suggestion"], "--limit");
    assert_eq!(reply["error"]["command"], "search");

    let (_, reply) = vault.json(&["db", "gudie"]);
    assert_eq!(reply["error"]["reason"], "unknownCommand");
    assert_eq!(reply["error"]["suggestion"], "db guide");
    assert_eq!(reply["error"]["help"], "amby db --help");

    let (_, reply) = vault.json(&["search", "notes", "--sort=title"]);
    assert_eq!(reply["error"]["reason"], "unsupportedFlagForCommand");
    assert_eq!(reply["error"]["flag"], "--sort");

    let (_, reply) = vault.json(&["db", "guide"]);
    assert_eq!(reply["error"]["reason"], "wrongArity");
    assert_eq!(reply["error"]["help"], "amby db guide --help");

    let output = vault.run(&["search", "--limt", "3", "--lang=ru"]);
    assert_eq!(output.status.code(), Some(2));
    assert!(output.stdout.is_empty());
    let message = String::from_utf8_lossy(&output.stderr);
    assert!(
        message.contains("Неизвестный параметр «--limt»."),
        "{message}"
    );
    assert!(message.contains("amby search --help"), "{message}");
    assert!(message.trim_end().ends_with("[usage]"), "{message}");
}

#[test]
fn inline_values_share_the_same_parse_and_validation_rules() {
    let vault = vault(false);
    let separated = vault.ok(&[
        "search", "--limit", "3", "--tag", "work", "--folder", "Projects",
    ]);
    let inline = vault.ok(&["search", "--limit=3", "--tag=work", "--folder=Projects"]);
    assert_eq!(separated, inline);

    let (_, reply) = vault.json(&["search", "--tag=--literal"]);
    assert_eq!(reply["ok"], true, "{reply}");
    let (_, reply) = vault.json(&["search", "--limit=0"]);
    assert_eq!(reply["error"]["reason"], "invalidFlagValue");
    let (_, reply) = vault.json(&["search", "--limit=3", "--limit=4"]);
    assert_eq!(reply["error"]["reason"], "duplicateFlag");
}
