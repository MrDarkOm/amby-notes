//! Opt-in real WebView/IPC harness. It uses the production command registry,
//! not a mock runtime or replacement storage implementation.
use crate::lock_util::LockExt;
use std::{
    fs,
    sync::{
        atomic::{AtomicI32, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use tauri::Manager;

#[path = "native_contract_ai.rs"]
mod fake_ai;
#[path = "native_contract_web.rs"]
mod web_probe;

pub(crate) struct NativeAppDataRoot(pub std::path::PathBuf);

/// The pages the contract harness may load (an allow-list: the name comes from the environment).
fn contract_page() -> &'static str {
    match std::env::var("AMBY_NATIVE_PAGE").as_deref() {
        Ok("sync-connect") => "tests/native/sync-connect.html",
        Ok("sync-vault") => "tests/native/sync-vault.html",
        _ => "tests/native/index.html",
    }
}

/// Full production React UI with isolated settings and WebView state. Files
/// remain available after exit so close/reopen and external edits are testable.
fn run_native_ui(root: std::path::PathBuf) {
    let root = root.canonicalize().expect("existing native UI test root");
    assert_eq!(
        fs::read_to_string(root.join(".native-ui-profile")).expect("read native UI profile marker"),
        "amby-native-ui-v1",
        "Only a profile created by the native UI runner may be used"
    );
    let profile = root.join(".webview");
    let mut context = crate::desktop_context();
    // Keep the main configuration for the production restore/recreate path,
    // but use only the disposable WebView profile and create it in setup.
    for window in &mut context.config_mut().app.windows {
        window.data_directory = Some(profile.clone());
        window.title = "Amby native UI smoke (isolated profile)".into();
    }
    crate::state::init_logging();
    let builder = crate::asset_protocol::register(tauri::Builder::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(target_os = "windows")]
    let builder = builder.plugin(crate::state::webview_accelerators_plugin());
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let builder = builder.on_window_event(|window, event| {
        if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
            crate::web_view::host::close(None);
        }
    });
    builder
        .manage(NativeAppDataRoot(root.join(".app-data")))
        .manage(crate::vault_context::VaultContext::new())
        .manage(crate::cli_open::PendingCliOpens::default())
        .manage(crate::watcher::WatcherState::new())
        .manage(crate::plugin_development::DevelopmentPluginState::default())
        .manage(crate::path_grants::PathGrants::trust_everything())
        .manage(crate::database::runtime_state::DatabaseRuntimeState::default())
        .manage(crate::database::mutation_state::DatabaseMutationState::default())
        .manage(crate::database::history::DatabaseHistoryState::default())
        .manage(crate::ai::AiStreamState::default())
        .manage(crate::ai::proposals::ProposalStore::default())
        .manage(crate::ai::codex::launch::LoginSlot::default())
        .manage(crate::ai::claude_code::launch::ClaudeLoginSlot::default())
        .manage(crate::logging::DebugState(crate::logging::global_runtime()))
        .invoke_handler(crate::specta_builder().invoke_handler())
        .on_menu_event(crate::state::handle_menu_event)
        .setup(move |app| {
            // Only the isolated UI runner consumes timing events from the test fixture.
            if std::env::var_os("AMBY_NATIVE_TIMING").is_some() {
                use tauri::Listener;
                app.listen("amby:startup-sample", |event| {
                    if event.payload().len() <= 1024 {
                        println!("AMBY_STARTUP={}", event.payload());
                    }
                });
            }
            crate::state::install_settings_requests(app.handle());
            crate::manage_profile_services(app)?;
            crate::cli_structural::start(app.handle());
            crate::plugin_development::refresh_watchers(app.handle());
            #[cfg(target_os = "macos")]
            app.set_menu(crate::state::app_menu(app.handle())?)?;
            let debug = crate::logging::global_runtime();
            debug.set_app(app.handle().clone());
            debug
                .configure_path(
                    crate::commands::debug::log_file_path(app.handle())
                        .map_err(std::io::Error::other)?,
                )
                .map_err(std::io::Error::other)?;
            web_probe::install(app);
            crate::state::show_and_focus_main_window(app.handle())?;
            if std::env::var_os("AMBY_NATIVE_KEEP_VISIBLE").is_some() {
                keep_a_strip_visible(app.handle().clone());
            }
            Ok(())
        })
        .build(context)
        .expect("native UI startup")
        .run(crate::state::handle_run_event);
}

/// macOS stops drawing a window that other windows cover completely, so a check driven in the
/// background would wait forever. The window floats above the others with only a narrow strip on
/// the screen; the application centres it once at startup, so the place is kept, not set once.
fn keep_a_strip_visible(app: tauri::AppHandle) {
    use tauri::Manager;
    const STRIP: f64 = 12.0;
    const SIZE: tauri::LogicalSize<f64> = tauri::LogicalSize::new(1280.0, 820.0);
    std::thread::spawn(move || {
        let mut prepared = false;
        loop {
            std::thread::sleep(Duration::from_secs(1));
            let Some(window) = app.get_webview_window("main") else {
                continue;
            };
            // Once only: a repeated call makes the page close its open menus.
            if !prepared {
                let _ = window.set_always_on_top(true);
                // Input events stretch a window that is mostly off the screen.
                let _ = window.set_min_size(Some(SIZE));
                let _ = window.set_max_size(Some(SIZE));
                prepared = true;
            }
            if let (Ok(Some(monitor)), Ok(position)) =
                (window.primary_monitor(), window.outer_position())
            {
                let scale = monitor.scale_factor();
                let x = monitor.position().x + monitor.size().width as i32 - (STRIP * scale) as i32;
                if (position.x - x).abs() > 2 {
                    let _ = window.set_position(tauri::PhysicalPosition::new(x, position.y));
                }
            }
        }
    });
}

// The real CLI runs outside the webview and writes directly to the disposable
// scenario vault. The marker is created only after the native watcher is ready.
fn spawn_cli_write_probe(
    app: tauri::AppHandle,
    root: std::path::PathBuf,
    binary: std::ffi::OsString,
) {
    std::thread::spawn(move || {
        use std::io::Write;
        use std::process::{Command, Stdio};
        let deadline = Instant::now() + Duration::from_secs(120);
        while Instant::now() < deadline {
            let vault = fs::read_dir(&root)
                .into_iter()
                .flatten()
                .flatten()
                .filter(|entry| entry.file_name().to_string_lossy().starts_with("case-"))
                .map(|entry| entry.path())
                .find(|path| path.join(".amby/cli-native-ready").is_file());
            if let Some(vault) = vault {
                let result = (|| -> std::io::Result<()> {
                    // Exercise the real watcher and sync release path before the WebView
                    // acknowledges the append. A direct CLI notification cannot pass this probe.
                    use crate::sync::{app_hooks::AppHooks, vault_fs::FsHooks};
                    let batch = app.state::<crate::watcher::WatcherState>().batch.clone();
                    let hooks = AppHooks::new(app.clone(), batch.clone());
                    let watched = vault.canonicalize()?.join("CLI external.md");
                    hooks.batch_begin();
                    let append = (|| -> std::io::Result<()> {
                        let mut child = Command::new(&binary)
                            .arg("--vault")
                            .arg(&vault)
                            .args(["append", "CLI external.md"])
                            .stdin(Stdio::piped())
                            .stdout(Stdio::null())
                            .spawn()?;
                        child
                            .stdin
                            .take()
                            .ok_or_else(|| std::io::Error::other("missing CLI stdin"))?
                            .write_all(b"external CLI edit\n")?;
                        if !child.wait()?.success() {
                            return Err(std::io::Error::other("CLI append failed"));
                        }
                        let timeout = Instant::now() + Duration::from_secs(5);
                        while !batch.holds_path(&watched) {
                            if Instant::now() >= timeout {
                                return Err(std::io::Error::other(
                                    "Watcher missed the batched CLI append",
                                ));
                            }
                            std::thread::sleep(Duration::from_millis(20));
                        }
                        Ok(())
                    })();
                    hooks.batch_end();
                    append?;
                    let ready = vault.join(".amby/cli-native-structural-ready");
                    while !ready.is_file() && Instant::now() < deadline {
                        std::thread::sleep(Duration::from_millis(25));
                    }
                    if !ready.is_file() {
                        return Err(std::io::Error::other(
                            "CLI structural probe was not started",
                        ));
                    }
                    let runtime = tokio::runtime::Builder::new_current_thread()
                        .enable_all()
                        .build()?;
                    let profile = root.join(".app-data");
                    let dispatch = |vault, version| {
                        use amby_core::cli_ipc::{self, Action, Request};
                        runtime.block_on(cli_ipc::dispatch(
                            &profile,
                            Request {
                                version,
                                vault,
                                action: Action::Archive {
                                    path: "CLI external.md".into(),
                                },
                            },
                        ))
                    };
                    let version = amby_core::cli_ipc::VERSION;
                    for (target, requested, expected) in [
                        (root.canonicalize()?, version, "vaultNotActive"),
                        (vault.canonicalize()?, version + 1, "desktopProtocolVersion"),
                    ] {
                        if !matches!(dispatch(target, requested), Err(code) if code == expected) {
                            return Err(std::io::Error::other(format!(
                                "Expected {expected} from desktop"
                            )));
                        }
                    }
                    let cli = |args: &[&str]| -> std::io::Result<serde_json::Value> {
                        let output = Command::new(&binary)
                            .env("AMBY_APP_DATA_DIR", &profile)
                            .arg("--vault")
                            .arg(&vault)
                            .arg("--json")
                            .args(args)
                            .output()?;
                        if !output.status.success() {
                            return Err(std::io::Error::other(format!(
                                "CLI {args:?} failed: {}",
                                String::from_utf8_lossy(&output.stdout)
                            )));
                        }
                        let reply: serde_json::Value = serde_json::from_slice(&output.stdout)?;
                        if reply["schemaVersion"] != 1 || reply["ok"] != true {
                            return Err(std::io::Error::other(format!(
                                "Unexpected CLI {args:?} reply: {reply}"
                            )));
                        }
                        Ok(reply["data"].clone())
                    };
                    let diagnosis = cli(&["doctor"])?;
                    if diagnosis["source"] != "flag"
                        || diagnosis["desktop"]["reachable"] != true
                        || diagnosis["desktop"]["protocol"] != "match"
                        || diagnosis["desktop"]["holdsLease"] != true
                    {
                        return Err(std::io::Error::other(format!(
                            "Expected doctor to see the active desktop lease: {diagnosis}"
                        )));
                    }
                    let modules = cli(&["modules", "enable", "daily"])?;
                    if modules["enabled"] != serde_json::json!(["amby.daily"]) {
                        return Err(std::io::Error::other(format!(
                            "Expected module change: {modules}"
                        )));
                    }
                    let workspace = vault.join(".amby/workspace.json");
                    let mut config: serde_json::Value =
                        serde_json::from_slice(&fs::read(&workspace)?)?;
                    if config["opaque"] != 42
                        || config["customPresets"][0]["activeModules"]
                            != serde_json::json!(["databases", "creative", "daily"])
                    {
                        return Err(std::io::Error::other(format!(
                            "Expected updated own preset: {config}"
                        )));
                    }
                    config["externalProbe"] = true.into();
                    amby_core::atomic_fs::atomic_write_bytes(
                        &workspace,
                        &serde_json::to_vec(&config)?,
                    )
                    .map_err(std::io::Error::other)?;
                    for args in [
                        &["rename", "CLI external.md", "CLI renamed"][..],
                        &["move", "CLI renamed.md", "Destination"][..],
                        &["archive", "Destination/CLI renamed.md"][..],
                        &["restore", "Destination/CLI renamed.md"][..],
                        &["recover"][..],
                    ] {
                        cli(args)?;
                    }
                    let note = "Destination/CLI history.md";
                    let note_path = vault.join(note);
                    let history_id = ulid::Ulid::generate().to_string();
                    let previous = format!(
                        "\u{feff}---\r\namby-id: {history_id}\r\n---\r\n# Native version\r\n"
                    );
                    let current = format!(
                        "\u{feff}---\r\namby-id: {history_id}\r\n---\r\n# Native current\r\n"
                    );
                    fs::write(&note_path, previous.as_bytes())?;
                    let version = amby_core::history::snapshot_before_write(
                        &vault,
                        &note_path,
                        current.as_bytes(),
                        amby_core::history::CLI_EDIT_REASON,
                    )
                    .map_err(std::io::Error::other)?
                    .ok_or_else(|| std::io::Error::other("Missing history fixture snapshot"))?;
                    fs::write(&note_path, current.as_bytes())?;
                    let preview = cli(&["history", "restore", note, &version, "--dry-run"])?;
                    if preview["dryRun"] != true
                        || preview["changed"] != true
                        || fs::read(&note_path)? != current.as_bytes()
                    {
                        return Err(std::io::Error::other(format!(
                            "Expected a read-only history restore preview: {preview}"
                        )));
                    }
                    let restored = cli(&["history", "restore", note, &version])?;
                    let versions = cli(&["history", "list", note])?;
                    let safety_id = versions["versions"][0]["id"]
                        .as_str()
                        .ok_or_else(|| std::io::Error::other("Missing restore safety snapshot"))?;
                    let safety = cli(&["history", "show", note, safety_id])?;
                    if restored["restored"] != true
                        || safety_id == version
                        || fs::read(&note_path)? != previous.as_bytes()
                        || safety["content"].as_str() != Some(current.as_str())
                    {
                        return Err(std::io::Error::other(format!(
                            "Expected a delegated, reversible history restore: {restored}"
                        )));
                    }
                    let call_tool = |grant: &str, name: &str, arguments: serde_json::Value| {
                        let mut child = Command::new(&binary)
                            .env("AMBY_APP_DATA_DIR", &profile)
                            .arg("--vault")
                            .arg(&vault)
                            .args(["mcp", grant])
                            .stdin(Stdio::piped())
                            .stdout(Stdio::piped())
                            .spawn()?;
                        let request = serde_json::json!({
                            "jsonrpc":"2.0", "id":1, "method":"tools/call",
                            "params":{"name":name, "arguments":arguments}
                        });
                        writeln!(
                            child
                                .stdin
                                .take()
                                .ok_or_else(|| std::io::Error::other("MCP stdin unavailable"))?,
                            "{request}"
                        )?;
                        let output = child.wait_with_output()?;
                        let reply: serde_json::Value = serde_json::from_slice(&output.stdout)?;
                        let text = reply["result"]["content"][0]["text"]
                            .as_str()
                            .ok_or_else(|| std::io::Error::other("Missing MCP result text"))?;
                        serde_json::from_str::<serde_json::Value>(text)
                            .map_err(std::io::Error::other)
                    };
                    let rename = serde_json::json!({"path":"Destination/CLI renamed.md","name":"CLI MCP renamed"});
                    let denied =
                        call_tool("--allow-write=Destination", "rename_item", rename.clone())?;
                    if denied["error"] != "outsideWriteScope" {
                        return Err(std::io::Error::other(format!(
                            "Expected delegated scope denial: {denied}"
                        )));
                    }
                    let allowed = call_tool("--allow-write", "rename_item", rename)?;
                    if allowed["destination"] != "Destination/CLI MCP renamed.md" {
                        return Err(std::io::Error::other(format!(
                            "Expected delegated rename: {allowed}"
                        )));
                    }
                    let denied = call_tool(
                        "--allow-write=Destination",
                        "create_database",
                        serde_json::json!({"parent":"Destination","name":"Inactive database"}),
                    )?;
                    if denied["error"] != "moduleDisabled" {
                        return Err(std::io::Error::other(format!(
                            "Expected disabled runtime module: {denied}"
                        )));
                    }
                    fs::write(vault.join(".amby/cli-native-enable-modules"), "")?;
                    let enabled = vault.join(".amby/cli-native-modules-enabled");
                    while !enabled.is_file() && Instant::now() < deadline {
                        std::thread::sleep(Duration::from_millis(25));
                    }
                    if !enabled.is_file() {
                        return Err(std::io::Error::other(
                            "Native harness did not enable modules",
                        ));
                    }
                    let scoped = |tool, args| call_tool("--allow-write=Destination", tool, args);
                    let database = scoped(
                        "create_database",
                        serde_json::json!({"parent":"Destination","name":"MCP Tasks"}),
                    )?;
                    let renamed = scoped(
                        "rename_database",
                        serde_json::json!({
                            "databaseId":database["databaseId"], "expectedRevision":database["revision"], "name":"MCP Tasks Renamed"
                        }),
                    )?;
                    if renamed["name"] != "MCP Tasks Renamed" {
                        return Err(std::io::Error::other(format!(
                            "Expected database rename: {renamed}"
                        )));
                    }
                    let targets = scoped(
                        "create_database",
                        serde_json::json!({
                            "parent":"Destination","name":"MCP Targets"
                        }),
                    )?;
                    let relation = scoped(
                        "create_database_relation",
                        serde_json::json!({
                            "databaseId":database["databaseId"],"targetDatabaseId":targets["databaseId"],
                            "name":"Related","inverseName":"Backlinks","expectedRevision":renamed["revision"],
                            "expectedTargetRevision":targets["revision"],"operationId":"native-relation"
                        }),
                    )?;
                    let left = scoped(
                        "create_database_row",
                        serde_json::json!({
                            "databaseId":database["databaseId"],"title":"Left"
                        }),
                    )?;
                    let right = scoped(
                        "create_database_row",
                        serde_json::json!({
                            "databaseId":targets["databaseId"],"title":"Right"
                        }),
                    )?;
                    let linked = scoped(
                        "set_database_relation",
                        serde_json::json!({
                            "databaseId":database["databaseId"],"noteId":left["noteId"],
                            "propertyId":relation["propertyId"],"targetNoteIds":[right["noteId"]],
                            "expectedRevision":left["revision"],"operationId":"native-link"
                        }),
                    )?;
                    if linked["affectedPaths"] != serde_json::json!([left["path"], right["path"]]) {
                        return Err(std::io::Error::other(format!(
                            "Expected both MCP relation paths: {linked}"
                        )));
                    }
                    let inverse = fs::read_to_string(
                        vault.join(
                            right["path"]
                                .as_str()
                                .ok_or_else(|| std::io::Error::other("No target row path"))?,
                        ),
                    )?;
                    if !left["noteId"]
                        .as_str()
                        .is_some_and(|id| inverse.contains(id))
                    {
                        return Err(std::io::Error::other(
                            "The inverse relation was not durably written",
                        ));
                    }
                    // Property edits run inside the app while it holds the index connection. The
                    // probe vault has no legacy properties, so it is in the group format as soon
                    // as the layout exists, as after the migration at the first opening.
                    let layout = amby_core::property_groups::layout_path(&vault);
                    if let Some(parent) = layout.parent() {
                        fs::create_dir_all(parent)?;
                    }
                    fs::write(&layout, amby_core::property_groups::layout_text())?;
                    let row_path = left["path"].clone();
                    let property = scoped(
                        "set_property",
                        serde_json::json!({"path":row_path,"name":"Native check","value":["a","b"]}),
                    )?;
                    let found = |listing: &serde_json::Value| {
                        listing["properties"].as_array().and_then(|items| {
                            items
                                .iter()
                                .find(|item| item["name"] == "Native check")
                                .cloned()
                        })
                    };
                    if found(&property).map(|item| item["items"].clone())
                        != Some(serde_json::json!(["a", "b"]))
                    {
                        return Err(std::io::Error::other(format!(
                            "Expected a delegated property write: {property}"
                        )));
                    }
                    let styled = scoped(
                        "set_property_appearance",
                        serde_json::json!({"path":row_path,"name":"Native check",
                            "settings":{"options":["a","b"],"colors":{"a":"green"}}}),
                    )?;
                    if found(&styled).map(|item| item["settings"]["colors"]["a"].clone())
                        != Some(serde_json::json!("green"))
                    {
                        return Err(std::io::Error::other(format!(
                            "Expected a delegated presentation write: {styled}"
                        )));
                    }
                    let names = styled["properties"]
                        .as_array()
                        .map(|items| {
                            items
                                .iter()
                                .rev()
                                .filter_map(|item| item["name"].as_str())
                                .map(str::to_owned)
                                .collect::<Vec<_>>()
                        })
                        .unwrap_or_default();
                    let ordered = scoped(
                        "reorder_properties",
                        serde_json::json!({"path":row_path,"names":names}),
                    )?;
                    let order: Vec<String> = ordered["properties"]
                        .as_array()
                        .map(|items| {
                            items
                                .iter()
                                .filter_map(|item| item["name"].as_str())
                                .map(str::to_owned)
                                .collect()
                        })
                        .unwrap_or_default();
                    if order.is_empty() || order != names {
                        return Err(std::io::Error::other(format!(
                            "Expected a delegated property order: {ordered}"
                        )));
                    }
                    let disposable_title = "Native disposable row";
                    let disposable_database = "MCP Tasks Renamed";
                    let disposable_row = scoped(
                        "create_database_row",
                        serde_json::json!({
                            "databaseId":database["databaseId"],"title":disposable_title
                        }),
                    )?;
                    let disposable_path = disposable_row["path"]
                        .as_str()
                        .ok_or_else(|| std::io::Error::other("No disposable row path"))?;
                    let preview = cli(&[
                        "db",
                        "delete",
                        disposable_database,
                        disposable_title,
                        "--dry-run",
                    ])?;
                    if preview["dryRun"] != true || !vault.join(disposable_path).is_file() {
                        return Err(std::io::Error::other(format!(
                            "Expected a read-only row deletion preview: {preview}"
                        )));
                    }
                    let deleted = cli(&["db", "delete", disposable_database, disposable_title])?;
                    if deleted["path"] != disposable_path
                        || deleted["destination"] != "systemTrash"
                        || vault.join(disposable_path).exists()
                    {
                        return Err(std::io::Error::other(format!(
                            "Expected a delegated row deletion: {deleted}"
                        )));
                    }
                    // Deletion runs inside the app as well: the note goes to the system trash
                    // (named so it is recognisable there) and leaves the index.
                    let doomed = "Destination/Amby native check - safe to delete.md";
                    fs::write(vault.join(doomed), "# Amby native check\n")?;
                    let deleted = scoped("delete_item", serde_json::json!({ "path": doomed }))?;
                    if deleted.get("error").is_some() || vault.join(doomed).exists() {
                        return Err(std::io::Error::other(format!(
                            "Expected a delegated deletion: {deleted}"
                        )));
                    }
                    let kept = "Amby native check - kept.md";
                    fs::write(vault.join(kept), "# Kept\n")?;
                    let outside = scoped("delete_item", serde_json::json!({ "path": kept }))?;
                    if outside["error"] != "outsideWriteScope" || !vault.join(kept).is_file() {
                        return Err(std::io::Error::other(format!(
                            "Expected a delegated deletion scope denial: {outside}"
                        )));
                    }
                    let workshop = scoped(
                        "create_workshop",
                        serde_json::json!({
                            "parent":"Destination","name":"MCP Workshop","operationId":"native-workshop"
                        }),
                    )?;
                    let updated = scoped(
                        "update_workshop",
                        serde_json::json!({
                            "workshopId":workshop["workshopId"],"expectedRevision":workshop["revision"],
                            "operationId":"native-workshop-details","tags":["native"]
                        }),
                    )?;
                    if updated["tags"] != serde_json::json!(["native"]) {
                        return Err(std::io::Error::other(format!(
                            "Expected workshop update: {updated}"
                        )));
                    }
                    let story = scoped(
                        "create_story",
                        serde_json::json!({
                            "workshopId":workshop["workshopId"],"title":"First Story","operationId":"native-story"
                        }),
                    )?;
                    let details = scoped(
                        "read_story",
                        serde_json::json!({"storyId":story["storyId"]}),
                    )?;
                    let page = scoped(
                        "create_text_page",
                        serde_json::json!({
                            "storyId":story["storyId"],"title":"First Page",
                            "levelId":details["text"]["levels"][0]["id"],"orderKey":"a0"
                        }),
                    )?;
                    let result_path = page["path"].as_str().map(|path| vault.join(path));
                    if !result_path.is_some_and(|path| path.is_file()) {
                        return Err(std::io::Error::other(format!(
                            "Expected lasting text page: {page}"
                        )));
                    }
                    fs::write(vault.join(".amby/cli-native-structural-result"), "done")?;
                    Ok(())
                })();
                if let Err(error) = result {
                    let _ = fs::write(
                        vault.join(".amby/cli-native-structural-result"),
                        error.to_string(),
                    );
                    eprintln!("Native CLI probe failed: {error}");
                }
                return;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
    });
}

pub fn run_native_contract() {
    if let Some(root) = std::env::var_os("AMBY_NATIVE_UI_ROOT") {
        run_native_ui(root.into());
        return;
    }
    let root =
        std::env::temp_dir().join(format!("amby-native-contract-{}", ulid::Ulid::generate()));
    fs::create_dir_all(&root).expect("create disposable native vault");
    let root = root.canonicalize().expect("canonical test root");
    if contract_page() == "tests/native/index.html" {
        // Under .amby so loading the harness root cannot index or rewrite the immutable copy.
        let fixture = root.join(".amby/native-backup-fixture");
        fs::create_dir_all(fixture.join(".amby")).expect("backup fixture directory");
        fs::write(fixture.join("note.md"), b"\xef\xbb\xbfNative backup\r\n")
            .expect("backup fixture note");
        fs::write(fixture.join(".amby/keep.bin"), [0, 255, 42]).expect("backup fixture sidecar");
        crate::sync::backup::set_home(root.join(".app-data").join("backups"));
        crate::sync::backup::ensure(&fixture).expect("verified native backup fixture");
    }
    let setup_root = root.clone();
    let fake_ai_url = if contract_page() == "tests/native/index.html" {
        fake_ai::start().expect("start disposable AI provider")
    } else {
        String::new()
    };
    let exit_code = Arc::new(AtomicI32::new(1));
    let result_code = exit_code.clone();
    let mut context = crate::desktop_context();
    context.config_mut().app.windows.clear();
    let builder = crate::asset_protocol::register(tauri::Builder::default());
    #[cfg(target_os = "windows")]
    let builder = builder.plugin(crate::state::webview_accelerators_plugin());
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(NativeAppDataRoot(root.join(".app-data")))
        .manage(crate::vault_context::VaultContext::new())
        .manage(crate::cli_open::PendingCliOpens::default())
        .manage(crate::watcher::WatcherState::new())
        .manage(crate::path_grants::PathGrants::trust_everything())
        .manage(crate::database::runtime_state::DatabaseRuntimeState::default())
        .manage(crate::database::mutation_state::DatabaseMutationState::default())
        .manage(crate::database::history::DatabaseHistoryState::default())
        .manage(crate::ai::AiStreamState::default())
        .manage(crate::ai::proposals::ProposalStore::default())
        .manage(crate::ai::codex::launch::LoginSlot::default())
        .manage(crate::ai::claude_code::launch::ClaudeLoginSlot::default())
        .manage(crate::logging::DebugState(crate::logging::global_runtime()))
        .invoke_handler(crate::specta_builder().invoke_handler())
        .setup(move |app| {
            crate::manage_profile_services(app)?;
            let debug = crate::logging::global_runtime();
            debug.set_app(app.handle().clone());
            debug
                .configure_path(
                    crate::commands::debug::log_file_path(app.handle())
                        .map_err(std::io::Error::other)?,
                )
                .map_err(std::io::Error::other)?;
            let initialization = format!(
                "window.__AMBY_NATIVE_TEST_ROOT__ = {}; window.__AMBY_NATIVE_AI_URL__ = {}; window.__AMBY_NATIVE_SYNC__ = {};",
                serde_json::to_string(&setup_root.to_string_lossy())?,
                serde_json::to_string(&fake_ai_url)?,
                // Where the sync check finds its server and the one-time codes (env, never a file).
                serde_json::json!({
                    "url": std::env::var("AMBY_NATIVE_SYNC_URL").ok(),
                    "username": std::env::var("AMBY_NATIVE_SYNC_USER").ok(),
                    "enrollCode": std::env::var("AMBY_NATIVE_SYNC_CODE").ok(),
                    // The check of two computers: which one this process is, the password of the
                    // account and the name of the shared space.
                    "role": std::env::var("AMBY_NATIVE_SYNC_ROLE").ok(),
                    "password": std::env::var("AMBY_NATIVE_SYNC_PASSWORD").ok(),
                    "spaceName": std::env::var("AMBY_NATIVE_SYNC_SPACE").ok(),
                })
            );
            let builder = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App(contract_page().into()),
            )
            .title("Amby native storage contract (disposable vault)")
            .data_directory(setup_root.join(".webview"))
            .initialization_script(initialization);
            crate::devtools::build_window(builder)?;
            if contract_page() == "tests/native/index.html" {
                crate::cli_structural::start(app.handle());
                if let Some(binary) = std::env::var_os("AMBY_NATIVE_CLI_BIN") {
                    spawn_cli_write_probe(app.handle().clone(), setup_root.clone(), binary);
                }
                let name = "Command line note.md";
                fs::write(setup_root.join(name), "# Command line note")?;
                for path in ["../outside.md", name] {
                    crate::cli_open::enqueue(app.handle(), [
                        amby_core::desktop_launch::OPEN_NOTE_FLAG.into(),
                        setup_root.as_os_str().to_owned(),
                        path.into(),
                    ]);
                }
            }
            let handle = app.handle().clone();
            let report = setup_root.join("result.json");
            std::thread::spawn(move || {
                let deadline = Instant::now() + Duration::from_secs(120);
                loop {
                    if let Ok(bytes) = fs::read(&report) {
                        if let Ok(result) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                            println!("AMBY_NATIVE_RESULT={result}");
                            let code = if result["passed"] == true { 0 } else { 1 };
                            result_code.store(code, Ordering::SeqCst);
                            handle.exit(code);
                            break;
                        }
                    }
                    if Instant::now() >= deadline {
                        eprintln!("Native contract timed out before reporting");
                        handle.exit(1);
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
            });
            Ok(())
        })
        .build(context)
        .expect("native contract WebView startup");
    app.run(|handle, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            handle
                .state::<crate::vault_context::VaultContext>()
                .conn
                .lock_or_recover()
                .take();
        }
    });
    if let Err(error) = fs::remove_dir_all(&root) {
        eprintln!("Native test cleanup failed for {}: {error}", root.display());
        exit_code.store(1, Ordering::SeqCst);
    }
    std::process::exit(exit_code.load(Ordering::SeqCst));
}
