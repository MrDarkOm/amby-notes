#![allow(
    clippy::unwrap_used,
    reason = "a fixture that cannot be set up fails the test"
)]

mod common;

use common::{vault, Vault};
use serde_json::json;
use std::fs;

const WORKSPACE: &str = ".amby/workspace.json";

fn workspace(migrated: bool) -> Vault {
    let vault = vault(false);
    fs::create_dir(vault.root.join(".amby")).unwrap();
    let mut config = json!({
        "profile": {"id": "minimal", "snapshot": {"unknown": true}},
        "enabledModules": ["example.unknown"],
        "customPresets": [{"id":"custom-1","label":"Notes","activeModules":["example.unknown"],"future":42}],
        "layout": {"activePresetId":"custom-1","activeModules":["example.unknown"],"future":true},
        "future": {"keep": true}
    });
    if migrated {
        config["presetMigrationVersion"] = json!(1);
    }
    fs::write(vault.root.join(WORKSPACE), config.to_string()).unwrap();
    vault
}

#[test]
fn lists_and_previews_then_updates_the_own_preset() {
    let vault = workspace(true);
    let list = vault.ok(&["modules"]);
    assert_eq!(list, vault.tool(None, "list_modules", json!({})));
    assert!(list["modules"].as_array().unwrap().iter().any(|entry| {
        entry["id"] == "amby.creative" && entry["requires"] == json!(["amby.databases"])
    }));
    let before = vault.read(WORKSPACE);
    let plan = vault.ok(&[
        "modules",
        "enable",
        "ТВОРЧЕСКАЯ МАСТЕРСКАЯ",
        "amby.daily",
        "--dry-run",
    ]);
    assert_eq!(
        plan["enabled"],
        json!(["amby.databases", "amby.creative", "amby.daily"])
    );
    assert_eq!(vault.read(WORKSPACE), before);
    vault.ok(&["modules", "enable", "creative", "daily"]);
    let updated: serde_json::Value = serde_json::from_str(&vault.read(WORKSPACE)).unwrap();
    assert_eq!(
        updated["enabledModules"],
        updated["layout"]["activeModules"]
    );
    assert_eq!(
        updated["customPresets"][0]["activeModules"],
        json!(["example.unknown", "databases", "creative", "daily"])
    );
    assert_eq!(updated["customPresets"][0]["future"], 42);
    assert_eq!(updated["layout"]["future"], true);
    assert_eq!(updated["profile"]["snapshot"]["unknown"], true);
    assert_eq!(updated["future"]["keep"], true);
    let before = vault.read(WORKSPACE);
    assert_eq!(
        vault.error(&["modules", "disable", "databases"]).1,
        "moduleRequired"
    );
    assert_eq!(vault.read(WORKSPACE), before);
    let result = vault.ok(&["modules", "disable", "databases", "--with-dependents"]);
    assert_eq!(
        result["disabled"],
        json!(["amby.creative", "amby.databases"])
    );
}

#[test]
fn legacy_config_is_readable_but_has_to_be_migrated_in_the_app() {
    let vault = workspace(false);
    let before = vault.read(WORKSPACE);
    assert!(vault.ok(&["modules"])["modules"].is_array());
    assert_eq!(
        vault.error(&["modules", "enable", "daily"]).1,
        "presetMigrationRequired"
    );
    assert_eq!(vault.read(WORKSPACE), before);
}

#[test]
fn a_legacy_write_is_delegated_before_the_offline_migration_check() {
    use amby_core::cli_ipc::{self, Payload};
    let vault = workspace(false);
    let _lease = amby_core::structural::try_lease(&vault.root).unwrap();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let mut listener = {
        let _scope = runtime.enter();
        cli_ipc::Listener::bind(&vault.home).unwrap()
    };
    std::thread::scope(|scope| {
        let cli = scope.spawn(|| vault.error(&["modules", "enable", "daily"]));
        runtime.block_on(async {
            let mut stream =
                tokio::time::timeout(std::time::Duration::from_secs(10), listener.accept())
                    .await
                    .unwrap()
                    .unwrap();
            let request = cli_ipc::read_request(&mut stream).await.unwrap().unwrap();
            assert_eq!(request.vault, vault.root);
            assert_eq!(
                serde_json::to_value(request.action).unwrap()["kind"],
                "setModules"
            );
            cli_ipc::write_response(
                &mut stream,
                Err::<Payload, _>("presetMigrationRequired".into()),
            )
            .await
            .unwrap();
        });
        assert_eq!(cli.join().unwrap().1, "presetMigrationRequired");
    });
}

#[test]
fn redirected_text_list_and_shell_completions_are_discoverable() {
    let vault = workspace(true);
    let list = vault.run(&["--lang", "ru", "modules"]);
    assert!(list.status.success());
    let list = String::from_utf8(list.stdout).unwrap();
    assert!(list.contains("amby.databases\t[ ]\tБазы данных"));
    assert!(list.contains("amby.creative\t[ ]\tТворческая мастерская\tamby.databases"));
    for shell in ["bash", "zsh", "fish", "powershell"] {
        let script = vault.run(&["completions", shell]);
        assert!(script.status.success());
        let script = String::from_utf8(script.stdout).unwrap();
        assert!(script.contains("modules"), "{shell}");
        assert!(script.contains("with-dependents"), "{shell}");
    }
}
