//! Guards that commands acquiring vault locks (`mutation_gate` or `conn`), rebuilding database
//! projections, or blocking on sync session work never run synchronously on the window/main thread.

const VAULT_COMMAND_SOURCES: &[(&str, &str)] = &[
    ("app_data.rs", include_str!("../app_data.rs")),
    ("commands/ai_chats.rs", include_str!("ai_chats.rs")),
    ("commands/assets.rs", include_str!("assets.rs")),
    ("commands/database.rs", include_str!("database.rs")),
    ("commands/history.rs", include_str!("history.rs")),
    (
        "commands/icons_favorites.rs",
        include_str!("icons_favorites.rs"),
    ),
    ("commands/import_files.rs", include_str!("import_files.rs")),
    ("commands/mutations.rs", include_str!("mutations.rs")),
    (
        "commands/mutations/removal.rs",
        include_str!("mutations/removal.rs"),
    ),
    (
        "commands/note_templates.rs",
        include_str!("note_templates.rs"),
    ),
    ("commands/notes.rs", include_str!("notes.rs")),
    ("commands/plugin_notes.rs", include_str!("plugin_notes.rs")),
    ("commands/project.rs", include_str!("project.rs")),
    ("commands/properties.rs", include_str!("properties.rs")),
    ("commands/sync.rs", include_str!("sync.rs")),
    ("commands/undo.rs", include_str!("undo.rs")),
    ("commands/vault.rs", include_str!("vault.rs")),
];

/// Commands in the files above that intentionally stay synchronous because they never acquire
/// `VaultContext` locks, perform no vault disk/SQLite I/O, and never block on sync passes.
const ALLOWED_SYNC_COMMANDS: &[(&str, &str)] = &[
    // App-global data (not vault-scoped; does not touch VaultContext locks).
    ("app_data.rs", "read_app_data"),
    ("app_data.rs", "write_app_data"),
    ("app_data.rs", "compare_write_app_data"),
    // Pure in-memory state / non-blocking signal / OS shell reveal.
    ("commands/assets.rs", "open_in_explorer"),
    ("commands/database.rs", "get_database_history_status"),
    ("commands/properties.rs", "list_property_template"),
    ("commands/sync.rs", "sync_check_password"),
    ("commands/sync.rs", "sync_set_enroll_code"),
    ("commands/sync.rs", "sync_cancel_pending"),
    ("commands/sync.rs", "sync_status"),
    ("commands/sync.rs", "sync_vault_status"),
    ("commands/sync.rs", "sync_run_now"),
    ("commands/sync.rs", "sync_approve"),
];

fn extract_sync_commands(source: &str) -> Vec<String> {
    let lines: Vec<&str> = source.lines().collect();
    let mut sync_commands = Vec::new();
    for (idx, line) in lines.iter().enumerate() {
        let trimmed = line.trim();
        if !trimmed.starts_with("#[tauri::command") {
            continue;
        }
        let uses_attr_async = trimmed.contains("(async)");
        for candidate in lines.iter().skip(idx + 1).take(12) {
            let candidate = candidate.trim();
            if candidate.starts_with('#') || candidate.starts_with("//") || candidate.is_empty() {
                continue;
            }
            if let Some(rest) = candidate.strip_prefix("pub fn ") {
                if let Some(name) = rest.split('(').next() {
                    let label = if uses_attr_async {
                        format!("{name} (uses #[tauri::command(async)] instead of pub async fn + spawn_blocking)")
                    } else {
                        name.trim().to_owned()
                    };
                    sync_commands.push(label);
                }
            }
            break;
        }
    }
    sync_commands
}

#[test]
fn rebuild_database_projection_runs_off_the_main_thread() {
    let source = include_str!("database.rs");
    for name in [
        "rebuild_database_projection",
        "refresh_database_change",
        "set_database_module_enabled",
    ] {
        assert!(
            source.contains(&format!("pub async fn {name}(")),
            "{name} must be async and run via spawn_blocking so it never blocks the window thread"
        );
    }
}

#[test]
fn vault_locking_commands_never_run_on_the_main_thread() {
    let mut violations = Vec::new();
    for &(file, source) in VAULT_COMMAND_SOURCES {
        for name in extract_sync_commands(source) {
            if !ALLOWED_SYNC_COMMANDS.contains(&(file, name.as_str())) {
                violations.push(format!("{file}: {name}"));
            }
        }
    }
    assert!(
        violations.is_empty(),
        "Synchronous vault/sync commands block the window thread when reindex holds the lock:\n  {}",
        violations.join("\n  ")
    );
}

/// Async commands in `VAULT_COMMAND_SOURCES` that intentionally do NOT route through
/// `mutation_queue` because they are pure reads, OS picker/external-file dialogs, network-only
/// sync account/server calls, or network-download sync restore commands (which already ran
/// asynchronously before Card 39 and acquire `mutation_gate` only around the final disk write).
const ALLOWED_UNSEQUENCED_ASYNC_COMMANDS: &[(&str, &str)] = &[
    // Pure vault reads.
    ("app_data.rs", "read_vault_meta"),
    ("commands/ai_chats.rs", "ai_search_consent"),
    ("commands/ai_chats.rs", "ai_list_chats"),
    ("commands/ai_chats.rs", "ai_load_chat"),
    ("commands/database.rs", "database_layout_status"),
    ("commands/database.rs", "get_database_module_state"),
    ("commands/database.rs", "resolve_database_asset_paths"),
    ("commands/database.rs", "search_relation_candidates"),
    ("commands/database.rs", "get_database_agent_guide"),
    ("commands/database.rs", "resolve_record_references"),
    ("commands/database.rs", "get_database_view"),
    ("commands/database.rs", "list_databases"),
    ("commands/database.rs", "get_database_note_context"),
    ("commands/database.rs", "query_database"),
    ("commands/database.rs", "aggregate_database"),
    ("commands/history.rs", "list_snapshots"),
    ("commands/history.rs", "get_history_stats"),
    ("commands/history.rs", "preview_history_cleanup"),
    ("commands/history.rs", "read_snapshot_text"),
    ("commands/history.rs", "read_recovery"),
    ("commands/history.rs", "list_recovery"),
    ("commands/history.rs", "list_staging_recovery"),
    ("commands/history.rs", "list_recovery_issues"),
    ("commands/history.rs", "list_trash"),
    ("commands/history.rs", "read_trash_preview"),
    ("commands/history.rs", "list_archive"),
    ("commands/history.rs", "read_archive_preview"),
    ("commands/icons_favorites.rs", "load_icons_favorites"),
    ("commands/mutations.rs", "note_layers"),
    ("commands/note_templates.rs", "list_note_templates"),
    ("commands/note_templates.rs", "read_note_template"),
    ("commands/notes.rs", "read_file"),
    ("commands/notes.rs", "get_file_revision"),
    ("commands/notes.rs", "open_note"),
    ("commands/notes.rs", "read_note"),
    ("commands/notes.rs", "get_note_metadata"),
    ("commands/notes.rs", "get_file_metadata"),
    ("commands/notes.rs", "get_note_properties"),
    ("commands/notes.rs", "list_tags"),
    ("commands/notes.rs", "search_notes"),
    ("commands/notes.rs", "get_link_graph"),
    ("commands/plugin_notes.rs", "plugin_list_notes"),
    ("commands/plugin_notes.rs", "plugin_read_attachment"),
    ("commands/project.rs", "list_projects"),
    ("commands/project.rs", "resolve_workshop_folder"),
    ("commands/project.rs", "list_note_references"),
    ("commands/project.rs", "list_text_stats"),
    ("commands/project.rs", "list_notebooks"),
    ("commands/project.rs", "preview_story_restore"),
    ("commands/project.rs", "get_dossier_template"),
    ("commands/properties.rs", "get_property_panel"),
    ("commands/properties.rs", "property_storage_status"),
    ("commands/properties.rs", "inspect_properties"),
    ("commands/properties.rs", "list_property_rebind_offers"),
    ("commands/sync.rs", "sync_read_conflict_versions"),
    ("commands/sync.rs", "sync_read_group_conflict"),
    ("commands/vault.rs", "inspect_id_migrations"),
    // OS dialogs / external files (not vault mutations).
    ("commands/assets.rs", "pick_asset_file"),
    ("commands/assets.rs", "export_text_file"),
    ("commands/assets.rs", "import_text_file"),
    ("commands/vault.rs", "open_vault"),
    // Network / account sync commands (no local vault lock across awaits).
    ("commands/sync.rs", "sync_check_server"),
    ("commands/sync.rs", "sync_prepare_account"),
    ("commands/sync.rs", "sync_confirm_recovery_code"),
    ("commands/sync.rs", "sync_sign_in"),
    ("commands/sync.rs", "sync_recover"),
    ("commands/sync.rs", "sync_list_devices"),
    ("commands/sync.rs", "sync_disconnect_device"),
    ("commands/sync.rs", "sync_sign_out"),
    ("commands/sync.rs", "sync_change_password"),
    ("commands/sync.rs", "sync_rename_device"),
    ("commands/sync.rs", "sync_rename_account"),
    ("commands/sync.rs", "sync_list_spaces"),
    ("commands/sync.rs", "sync_account_overview"),
    ("commands/sync.rs", "sync_delete_space"),
    ("commands/sync.rs", "sync_enable_vault"),
    ("commands/sync.rs", "sync_note_versions"),
    ("commands/sync.rs", "sync_read_server_version"),
    ("commands/sync.rs", "sync_restore_server_version"),
    ("commands/sync.rs", "sync_deleted_files"),
    ("commands/sync.rs", "sync_restore_deleted"),
];

fn extract_async_commands(source: &str) -> Vec<(String, String)> {
    let production = source.split("#[cfg(test)]").next().unwrap_or(source);
    let lines: Vec<&str> = production.lines().collect();
    let mut commands = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        if !lines[i].trim().starts_with("#[tauri::command") {
            i += 1;
            continue;
        }
        for (offset, candidate) in lines.iter().skip(i + 1).take(12).enumerate() {
            let trimmed = candidate.trim();
            if trimmed.starts_with('#') || trimmed.starts_with("//") || trimmed.is_empty() {
                continue;
            }
            if let Some(rest) = trimmed.strip_prefix("pub async fn ") {
                if let Some(name) = rest.split('(').next() {
                    let start = i + 1 + offset;
                    let mut end = start + 1;
                    while end < lines.len() && !lines[end].trim().starts_with("#[tauri::command") {
                        end += 1;
                    }
                    let body = lines[start..end].join("\n");
                    commands.push((name.trim().to_owned(), body));
                }
            }
            break;
        }
        i += 1;
    }
    commands
}

#[test]
fn every_moved_write_command_uses_the_shared_mutation_helper() {
    let mut violations = Vec::new();
    for &(file, source) in VAULT_COMMAND_SOURCES {
        let production = source.split("#[cfg(test)]").next().unwrap_or(source);
        if production.contains("write_sequencer().ticket(") {
            violations.push(format!(
                "{file}: uses per-key write_sequencer().ticket() instead of shared mutation_queue"
            ));
        }
        for (name, body) in extract_async_commands(source) {
            if ALLOWED_UNSEQUENCED_ASYNC_COMMANDS.contains(&(file, name.as_str())) {
                continue;
            }
            let uses_helper = body.contains("vault_mutation_storage(")
                || body.contains("vault_mutation_db(")
                || body.contains("vault_mutation_project(")
                || body.contains("vault_mutation(")
                || body.contains("ordered_mutation_storage(")
                || body.contains("recovery_mutation_storage(")
                || body.contains("reindex_vault_staged(")
                || body.contains("with_notified_property_mutation!(")
                || body.contains("run_id_migration(");
            if !uses_helper {
                violations.push(format!("{file}: {name}"));
            }
        }
    }
    assert!(
        violations.is_empty(),
        "Write commands must route through commands::mutation_queue for FIFO ordering and invocation-time vault generation checks:\n  {}",
        violations.join("\n  ")
    );
}

#[test]
fn list_files_acquires_mutation_gate() {
    let source = include_str!("vault.rs");
    let start = source
        .find("fn list_files(")
        .expect("list_files command must exist");
    let body = &source[start..];
    let end = body
        .find("#[tauri::command]")
        .or_else(|| body.find("#[cfg("))
        .unwrap_or(body.len());
    let fn_body = &body[..end];
    assert!(
        fn_body.contains("vault_mutation_storage"),
        "list_files calls refresh() which mutates SQLite and must run via vault_mutation_storage (ticket + mutation_gate + generation check)"
    );
}

#[test]
fn reindex_vault_prepares_outside_vault_mutation_queue() {
    let source = include_str!("vault.rs");
    let start = source
        .find("pub async fn reindex_vault(")
        .expect("reindex_vault command must exist");
    let body = &source[start..];
    let end = body
        .find("const ID_MIGRATION_PROGRESS_EVENT")
        .unwrap_or(body.len());
    let fn_body = &body[..end];
    assert!(
        !fn_body.contains("vault_mutation_storage("),
        "reindex_vault must not hold the vault mutation queue across the disk walk and projection preparation"
    );
    assert!(
        fn_body.contains("reindex_vault_staged"),
        "reindex_vault must run disk walk and projection preparation outside the queue and hold the queue only for publication"
    );
}

#[test]
fn recovery_draft_commands_never_wait_for_vault_mutation_queue_or_gate() {
    let source = include_str!("history.rs");
    for (name, expected) in [
        ("save_recovery", "recovery_mutation_storage("),
        ("delete_recovery", "recovery_mutation_storage("),
    ] {
        let start = source
            .find(&format!("pub async fn {name}("))
            .unwrap_or_else(|| panic!("{name} command must exist"));
        let rest = &source[start..];
        let end = rest.find("#[tauri::command]").unwrap_or(rest.len());
        let fn_body = &rest[..end];
        assert!(
            fn_body.contains(expected) && !fn_body.contains("vault_mutation_storage("),
            "{name} must use {expected} so recovery drafts never wait behind reindex or vault mutations"
        );
    }
    for name in ["read_recovery", "list_recovery"] {
        let start = source
            .find(&format!("pub async fn {name}("))
            .unwrap_or_else(|| panic!("{name} command must exist"));
        let rest = &source[start..];
        let end = rest.find("#[tauri::command]").unwrap_or(rest.len());
        let fn_body = &rest[..end];
        assert!(
            !fn_body.contains("mutation_gate"),
            "{name} must not lock mutation_gate (RECOVERY_IO_LOCK and scoped_recovery_root guard recovery files)"
        );
    }
}
