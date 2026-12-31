mod ai;
mod android_update;
mod app_data;
mod app_icon;
mod cli_open;
mod cli_path;
mod cli_structural;
mod commands;
mod credentials;
mod dictation;
mod external_error;
mod keychain_access;
pub mod logging;
mod mcp_clients;
mod package_manager;
mod page_info;
mod path_grants;
pub mod plugin_development;
mod plugin_network;
mod plugin_secrets;
mod plugin_zip;
mod release_identity;
#[cfg(any(target_os = "android", test))]
mod secure_reset;
mod shadow_check;
mod start_over;
mod state;
pub mod sync;
mod system_open;
mod terminate_gate;
mod tls;
mod updater;
mod watcher;
mod web_view;

#[cfg(feature = "native-contract")]
mod native_contract;
#[cfg(feature = "native-contract")]
pub use native_contract::run_native_contract;

#[cfg(test)]
mod security_integration_test;

#[cfg(test)]
mod desktop_e2e_tests;

#[cfg(test)]
mod archive_command_tests;

#[cfg(test)]
mod index_incremental_tests;

#[cfg(test)]
mod property_migration_flow_test;

#[cfg(test)]
mod tree_patch_tests;

#[cfg(test)]
mod note_modules_tests;
#[cfg(test)]
mod plugin_notes_tests;

#[cfg(test)]
mod database_row_undo_tests;
#[cfg(test)]
mod undo_tests;

use amby_core::{
    archive, archive_migration, bundle, database, durable, frontmatter, history, lock_util, model,
    paths, project, property_groups, property_template, recovery, recycle_bin, storage_error,
    system_recycle_bin, vault_context,
};
pub use amby_core::{index, vault, vault_index};

use logging::DebugState;
use state::*;
use watcher::WatcherState;

/// IPC-03: the paths of a drag-and-drop are remembered here, before the webview can act on them, so
/// that `import_asset` and `import_files` accept only what the person really dropped. Tauri's own
/// handler runs first and only queues the event for the page; this one runs before the page answers.
fn remember_dropped_paths<R: tauri::Runtime>(
    webview: &tauri::Webview<R>,
    event: &tauri::WebviewEvent,
) {
    use tauri::Manager;
    if let tauri::WebviewEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
        webview
            .state::<path_grants::PathGrants>()
            .grant_sources(paths);
    }
}

/// Same as `remember_dropped_paths` for `WebviewWindow` drops: Tauri 2 delivers drops on a
/// `WindowContent` webview as `WindowEvent::DragDrop` rather than `WebviewEvent::DragDrop`.
fn remember_window_dropped_paths<R: tauri::Runtime>(
    window: &tauri::Window<R>,
    event: &tauri::WindowEvent,
) {
    use tauri::Manager;
    if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
        window
            .state::<path_grants::PathGrants>()
            .grant_sources(paths);
    }
}

/// The pages of web tabs live only as long as the main window they are drawn over.
#[cfg(any(target_os = "macos", target_os = "windows"))]
fn close_web_views_with_main_window<R: tauri::Runtime>(
    window: &tauri::Window<R>,
    event: &tauri::WindowEvent,
) {
    if window.label() == state::MAIN_WINDOW_LABEL && matches!(event, tauri::WindowEvent::Destroyed)
    {
        web_view::host::close(None);
    }
}

/// Single source of truth for the command set — drives both the runtime
/// invoke handler and the generated TypeScript bindings (so the frontend IPC
/// types can't drift from the Rust signatures).
// A single expansion embeds the macOS debug Info.plist once, including in harness builds.
fn desktop_context() -> tauri::Context<tauri::Wry> {
    tauri::generate_context!()
}

/// Register the same profile-scoped services in the desktop app and both native harnesses.
pub(crate) fn manage_profile_services(app: &tauri::App) -> Result<(), String> {
    use std::sync::Arc;
    use tauri::Manager;

    let (root, isolated) = app_data::app_root_with_isolation(app.handle())?;
    #[cfg(target_os = "android")]
    amby_core::paths::set_android_lock_home(root.join("vault-locks"));
    app.manage(credentials::AiCredentials::for_profile(isolated));
    app.manage(plugin_secrets::PluginSecrets::for_profile(isolated));

    // Pre-sync copies of vaults live in app data, never beside a vault.
    sync::backup::set_home(root.join("backups"));
    let secrets = sync::secrets::for_profile(isolated, || {
        sync::secrets::BundledSecrets::new(sync::secrets::SystemSecrets::default())
    });
    let connection: Arc<dyn sync::connection::ConnectionStore> = Arc::new(
        sync::connection::FileConnectionStore::new(root.join(sync::connection::CONNECTION_FILE)),
    );
    app.manage(sync::service::SyncService::new(
        secrets.clone(),
        connection.clone(),
    ));
    let batch = app.state::<WatcherState>().batch.clone();
    app.manage(sync::runtime::SyncRuntime::new(
        secrets,
        connection,
        tauri::async_runtime::handle().inner().clone(),
        sync::session::Schedule::production(),
        Arc::new(sync::app_hooks::AppHooks::new(app.handle().clone(), batch)),
    ));
    Ok(())
}

fn specta_builder() -> tauri_specta::Builder<tauri::Wry> {
    tauri_specta::Builder::<tauri::Wry>::new()
        .error_handling(tauri_specta::ErrorHandlingMode::Result)
        .dangerously_cast_bigints_to_number()
        .disable_serde_phases()
        .commands(tauri_specta::collect_commands![
            updater::app_release_version,
            cli_open::dev_updates_launch_enabled,
            updater::check_app_update,
            cli_open::take_cli_open,
            android_update::commands::check_android_update,
            android_update::commands::download_android_update,
            android_update::commands::cancel_android_update,
            android_update::commands::install_android_update,
            android_update::commands::android_update_install_status,
            android_update::commands::abandon_android_update_install,
            android_update::commands::open_android_install_settings,
            commands::vault::load_vault,
            commands::vault::load_active_vault,
            commands::vault::refresh_vault_paths,
            commands::vault::reindex_vault,
            commands::vault::apply_id_migration,
            commands::vault::apply_note_id_migration,
            commands::vault::inspect_id_migrations,
            commands::vault::recover_id_migration,
            commands::vault::list_files,
            commands::notes::read_file,
            commands::notes::write_file,
            commands::notes::get_file_revision,
            commands::notes::save_conflict_copy,
            commands::history::list_snapshots,
            commands::history::get_history_stats,
            commands::history::preview_history_cleanup,
            commands::history::cleanup_history,
            commands::history::restore_snapshot,
            commands::history::delete_snapshot,
            commands::history::read_snapshot_text,
            commands::history::save_recovery,
            commands::history::read_recovery,
            commands::history::delete_recovery,
            commands::history::list_recovery,
            commands::history::list_recovery_issues,
            commands::history::retry_recovery,
            commands::history::list_staging_recovery,
            commands::history::restore_staging_recovery_copy,
            commands::history::delete_staging_recovery,
            commands::history::list_trash,
            commands::history::read_trash_preview,
            commands::history::restore_trash,
            commands::history::purge_trash,
            commands::history::list_archive,
            commands::history::read_archive_preview,
            commands::history::restore_archive,
            commands::history::purge_archive,
            commands::history::rollback_archive_migration,
            commands::ai_chats::ai_list_chats,
            commands::ai_chats::ai_load_chat,
            commands::ai_chats::ai_save_chat,
            commands::ai_chats::ai_trash_chat,
            commands::ai_chats::ai_search_consent,
            commands::ai_chats::ai_set_search_consent,
            ai::turn::ai_run_turn,
            ai::proposals::ai_apply_proposal,
            ai::proposals::ai_reject_proposal,
            ai::proposals::ai_undo_proposal,
            dictation::start_system_dictation,
            ai::local_apps::ai_local_app_installed,
            ai::codex::launch::ai_codex_status,
            ai::codex::launch::ai_codex_login,
            ai::codex::launch::ai_codex_login_cancel,
            ai::codex::launch::ai_codex_logout,
            ai::claude_code::launch::ai_claude_status,
            ai::claude_code::launch::ai_claude_login,
            ai::claude_code::launch::ai_claude_login_cancel,
            ai::claude_code::launch::ai_claude_logout,
            commands::notes::open_note,
            commands::notes::read_note,
            commands::notes::write_note,
            commands::notes::restore_deleted_note,
            commands::notes::get_note_metadata,
            commands::notes::get_note_properties,
            commands::notes::backup_custom_properties,
            commands::properties::list_property_template,
            commands::properties::get_property_panel,
            commands::properties::restore_dormant_property,
            commands::properties::purge_dormant_property,
            commands::properties::accept_property_rename_hint,
            commands::properties::dismiss_property_rename_hint,
            commands::properties::property_storage_status,
            commands::properties::open_vault_properties,
            commands::properties::take_property_file_value,
            commands::properties::create_note_property,
            commands::properties::rename_note_property,
            commands::properties::change_note_property_type,
            commands::properties::set_note_property_appearance,
            commands::properties::set_note_property_value,
            commands::properties::set_note_pages_flag,
            commands::properties::set_note_property_list,
            commands::properties::reorder_note_properties,
            commands::properties::delete_note_property,
            commands::properties::rollback_properties_migration,
            commands::properties::check_old_version_property_edits,
            commands::properties::acknowledge_old_version_properties,
            commands::properties::resolve_old_version_property_conflict,
            commands::properties::inspect_properties,
            commands::properties::list_property_rebind_offers,
            commands::properties::rebind_note_properties,
            commands::properties::delete_orphan_properties,
            commands::notes::list_tags,
            commands::notes::search_notes,
            commands::notes::get_link_graph,
            commands::mutations::ensure_bundle,
            commands::mutations::create_note,
            commands::note_templates::list_note_templates,
            commands::note_templates::read_note_template,
            commands::note_templates::create_note_from_template,
            commands::note_templates::open_daily_note,
            commands::note_templates::create_note_template,
            commands::mutations::create_layer,
            commands::mutations::create_canvas,
            commands::mutations::attach_canvas_to_note,
            commands::mutations::create_sketch,
            commands::mutations::attach_sketch_to_note,
            commands::mutations::unlink_layer,
            commands::mutations::delete_layer,
            commands::mutations::note_layers,
            commands::mutations::move_item,
            commands::mutations::create_file,
            commands::mutations::create_folder,
            commands::mutations::rename_item,
            commands::mutations::delete_item,
            commands::mutations::archive_item,
            commands::undo::undo_mutation,
            commands::undo::begin_merge,
            commands::undo::finish_merge,
            commands::notes::get_file_metadata,
            commands::vault::open_vault,
            commands::android_vault::android_vault_access,
            commands::android_vault::pick_android_vault,
            commands::vault::start_vault_watcher,
            commands::vault::stop_vault_watcher,
            commands::database::get_database_module_state,
            commands::database::database_layout_status,
            commands::database::upgrade_database_layout,
            commands::database::set_database_module_enabled,
            commands::database::rebuild_database_projection,
            commands::database::refresh_database_change,
            commands::database::create_database,
            commands::database::create_database_of_kind,
            commands::database::get_database_agent_guide,
            commands::database::create_database_property,
            commands::database::change_database_property_type,
            commands::database::delete_database_property,
            commands::database::reorder_database_properties,
            commands::database::rename_database,
            commands::database::rename_database_property,
            commands::database::apply_database_value_batch,
            commands::database::update_database_relation_value,
            commands::database::create_database_row,
            commands::database::duplicate_database_row,
            commands::database::import_database_asset,
            commands::database::resolve_database_asset_paths,
            commands::database::configure_database_rollup,
            commands::database::update_database_property_config,
            commands::database::update_database_property_options,
            commands::database::search_relation_candidates,
            commands::database::resolve_record_references,
            commands::database::sync_database_yaml,
            commands::database::resolve_database_yaml_conflict,
            commands::database::list_databases,
            commands::database::get_database_note_context,
            commands::database::query_database,
            commands::database::aggregate_database,
            commands::database::get_database_view,
            commands::database::create_database_view,
            commands::database::rename_database_view,
            commands::database::update_database_view_config,
            commands::database::duplicate_database_view,
            commands::database::delete_database_view,
            commands::database::reorder_database_views,
            commands::database::set_default_database_view,
            commands::database::undo_database_mutation,
            commands::database::redo_database_mutation,
            commands::database::get_database_history_status,
            commands::project::list_projects,
            commands::project::refresh_projects,
            commands::project::init_workshop,
            commands::project::complete_workshop,
            commands::project::resolve_workshop_folder,
            commands::project::create_story,
            commands::project::create_workshop_section,
            commands::project::create_text_page,
            commands::project::move_text_page,
            commands::project::list_note_references,
            commands::project::list_text_stats,
            commands::project::list_notebooks,
            commands::project::workshop_import,
            commands::project::update_workshop,
            commands::project::remove_workshop_section,
            commands::project::reorder_workshop_sections,
            commands::project::update_text_levels,
            commands::project::add_text_status,
            commands::project::preview_story_restore,
            commands::project::restore_story_file,
            commands::project::add_story_links,
            commands::project::ensure_plot_links,
            commands::project::get_dossier_template,
            commands::project::update_dossier_template,
            commands::project::create_workshop_entity,
            commands::assets::open_in_explorer,
            commands::external::open_attachment,
            commands::external::reveal_vault_folder,
            commands::external::reveal_app_data_folder,
            commands::external::save_attachment_copy,
            commands::external::open_web_address,
            commands::cli_path::cli_path_status,
            commands::cli_path::cli_path_install,
            commands::cli_path::cli_path_remove,
            commands::mcp_clients::mcp_clients_status,
            commands::mcp_clients::mcp_client_connect,
            commands::mcp_clients::mcp_client_disconnect,
            commands::start_over::start_over,
            commands::app_icon::get_app_icon_state,
            commands::app_icon::set_app_icon,
            commands::app_icon::sync_app_icon_theme,
            commands::app_icon::set_custom_app_icon,
            commands::app_icon::clear_custom_app_icon,
            commands::external::fetch_page_info,
            commands::assets::import_asset,
            commands::assets::import_asset_bytes,
            commands::import_files::import_files,
            commands::assets::pick_asset_file,
            commands::assets::export_text_file,
            commands::assets::import_text_file,
            app_data::read_app_data,
            app_data::write_app_data,
            app_data::compare_write_app_data,
            app_data::read_vault_meta,
            app_data::write_vault_meta,
            commands::icons_favorites::load_icons_favorites,
            commands::icons_favorites::set_vault_icon,
            commands::icons_favorites::set_vault_favorite,
            commands::icons_favorites::write_vault_session,
            app_data::compare_write_workspace_config,
            app_data::delete_vault_meta,
            credentials::store_ai_credential,
            credentials::delete_ai_credential,
            credentials::delete_unreferenced_ai_credential,
            credentials::inspect_ai_credential,
            commands::backups::list_vault_backups,
            commands::backups::verify_vault_backup,
            commands::backups::restore_vault_backup,
            commands::backups::delete_vault_backup,
            commands::backups::reveal_vault_backup,
            commands::sync::sync_check_server,
            commands::sync::sync_check_password,
            commands::sync::sync_prepare_account,
            commands::sync::sync_confirm_recovery_code,
            commands::sync::sync_set_enroll_code,
            commands::sync::sync_cancel_pending,
            commands::sync::sync_sign_in,
            commands::sync::sync_recover,
            commands::sync::sync_status,
            commands::sync::sync_list_devices,
            commands::sync::sync_disconnect_device,
            commands::sync::sync_sign_out,
            commands::secure_storage::reset_secure_storage,
            commands::sync::sync_change_password,
            commands::sync::sync_rename_account,
            commands::sync::sync_rename_device,
            commands::sync::sync_vault_status,
            commands::sync::sync_list_spaces,
            commands::sync::sync_account_overview,
            commands::sync::sync_delete_space,
            commands::sync::sync_enable_vault,
            commands::sync::sync_disable_vault,
            commands::sync::sync_run_now,
            commands::sync::sync_approve,
            commands::sync::sync_resolve_conflict,
            commands::sync::sync_read_conflict_versions,
            commands::sync::sync_resolve_conflict_with_text,
            commands::sync::sync_read_group_conflict,
            commands::sync::sync_resolve_group_conflict,
            commands::sync::sync_note_versions,
            commands::sync::sync_read_server_version,
            commands::sync::sync_restore_server_version,
            commands::sync::sync_deleted_files,
            commands::sync::sync_restore_deleted,
            ai::cancel_ai_request,
            ai::ai_model_catalog,
            ai::ai_chat,
            commands::modules::stage_module_package,
            commands::modules::download_and_stage_module_package,
            commands::modules::publish_staged_module,
            commands::modules::rollback_module,
            commands::modules::uninstall_module_package,
            commands::modules::list_installed_module_packages,
            commands::modules::get_module_entry_path,
            commands::modules::read_verified_official_module,
            commands::modules::read_module_part,
            commands::modules::pick_plugin_package_file,
            commands::modules::inspect_community_plugin_file,
            commands::modules::install_community_plugin_file,
            commands::modules::install_community_plugin_from_github,
            commands::modules::read_community_module,
            commands::modules::pick_development_plugin,
            commands::modules::connect_development_plugin,
            commands::modules::list_development_plugins,
            commands::modules::disconnect_development_plugin,
            commands::modules::reload_development_plugin,
            commands::modules::read_development_plugin,
            commands::modules::fetch_plugin_registry,
            commands::modules::fetch_community_plugin_registry,
            commands::modules::fetch_plugin_manifest,
            commands::modules::fetch_plugin_versions,
            commands::modules::fetch_plugin_store_details,
            commands::modules::fetch_plugin_readme_image,
            commands::plugin_host::plugin_http_request,
            commands::plugin_host::cancel_plugin_http_request,
            commands::plugin_host::get_plugin_secret,
            commands::plugin_host::set_plugin_secret,
            commands::plugin_host::remove_plugin_secret,
            commands::plugin_notes::plugin_list_notes,
            commands::plugin_notes::plugin_read_note,
            commands::plugin_notes::plugin_create_note,
            commands::plugin_notes::plugin_read_attachment,
            commands::plugin_notes::plugin_add_attachment,
            commands::modules::verify_module_signature,
            commands::debug::open_log_folder,
            commands::debug::toggle_devtools,
            commands::debug::configure_debug,
            commands::debug::get_debug_status,
            commands::debug::append_debug_events,
            commands::debug::get_debug_events,
            commands::debug::get_debug_history,
            commands::debug::clear_debug_logs,
            commands::debug::flush_debug_logs,
            commands::web_view::web_view_open,
            commands::web_view::web_view_place,
            commands::web_view::web_view_navigate,
            commands::web_view::web_view_status,
            commands::web_view::web_view_close,
            commands::web_view::web_data_clear,
            commands::web_view::web_history_list,
            commands::web_view::web_history_set_recording,
            commands::web_view::web_history_remove,
        ])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    init_logging();
    tracing::info!(event = "app_starting");
    // Before the builder: sync resumes by itself and sends as soon as the app is set up.
    tls::init();
    let builder = specta_builder();
    #[cfg(debug_assertions)]
    builder
        .export(
            specta_typescript::Typescript::default().header("// @ts-nocheck\n"),
            "../src/lib/bindings.ts",
        )
        .ok();

    let result = tauri::Builder::default().plugin(tauri_plugin_dialog::init());
    #[cfg(target_os = "android")]
    let result = result
        .plugin(tauri_plugin_fs::init())
        .plugin(commands::mobile_import::display_info_plugin())
        .plugin(commands::android_vault::plugin())
        .on_window_event(|window, event| {
            use tauri::Manager;
            if window.label() == state::MAIN_WINDOW_LABEL
                && matches!(event, tauri::WindowEvent::Resumed)
            {
                commands::vault::resume_vault(window.app_handle());
            }
        });
    android_update::warn_if_test_build();
    let result = android_update::commands::plugin_if_android(result);
    #[cfg(desktop)]
    let result = result
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(desktop)]
    let result = result.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
        cli_open::handle_launch(app, args.into_iter().skip(1).map(std::ffi::OsString::from));
        if let Err(error) = show_and_focus_main_window(app) {
            tracing::warn!(event = "restore_window_failed", error = %error);
        }
    }));
    #[cfg(target_os = "windows")]
    let result = result.plugin(state::webview_accelerators_plugin());
    let result = result
        .manage(vault_context::VaultContext::new())
        .manage(WatcherState::new())
        .manage(plugin_development::DevelopmentPluginState::default())
        .manage(path_grants::PathGrants::default())
        .manage(cli_open::PendingCliOpens::default())
        .manage(cli_open::DevUpdatesLaunch::default())
        .manage(ai::AiStreamState::default())
        .manage(android_update::commands::AndroidUpdates::default())
        .manage(ai::proposals::ProposalStore::default())
        .manage(ai::codex::launch::LoginSlot::default())
        .manage(ai::claude_code::launch::ClaudeLoginSlot::default())
        .manage(database::runtime_state::DatabaseRuntimeState::default())
        .manage(database::mutation_state::DatabaseMutationState::default())
        .manage(database::history::DatabaseHistoryState::default())
        .manage(DebugState(logging::global_runtime()))
        .invoke_handler(builder.invoke_handler());
    #[cfg(desktop)]
    let result = result.on_menu_event(handle_menu_event);
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let result = result.on_window_event(close_web_views_with_main_window);
    let result = result
        .on_window_event(remember_window_dropped_paths)
        .on_webview_event(remember_dropped_paths)
        .setup(|app| {
            #[cfg(desktop)]
            cli_open::handle_launch(app.handle(), std::env::args_os().skip(1));
            state::install_settings_requests(app.handle());
            let debug = logging::global_runtime();
            debug.set_app(app.handle().clone());
            // Merely remember the path; the opt-in writer creates files only
            // after the user enables persistent diagnostics.
            match commands::debug::log_file_path(app.handle()) {
                Ok(log_path) => {
                    // Development builds compare every point update with a full read of the
                    // vault and write the differences beside the debug log.
                    #[cfg(debug_assertions)]
                    shadow_check::enable(log_path.with_file_name("shadow-mismatch.log"));
                    if let Err(error) = debug.configure_path(log_path) {
                        debug.set_file_error(error);
                    }
                }
                Err(_) => debug.set_file_error("AppDataUnavailable"),
            }

            manage_profile_services(app)?;
            #[cfg(desktop)]
            plugin_development::refresh_watchers(app.handle());

            #[cfg(desktop)]
            cli_structural::start(app.handle());

            app_icon::apply_saved_icon_on_startup(app.handle());

            if let Ok(modules_dir) = package_manager::modules_root(app.handle()) {
                use tauri::Manager;
                let _ = app
                    .handle()
                    .asset_protocol_scope()
                    .allow_directory(&modules_dir, true);
            }

            // Tauri creates this window from the configuration before calling
            // `setup`. Keeping creation declarative avoids a dev-only window
            // lifecycle and guarantees exactly one `main` window per process.
            // SAVE-04: Cmd+Q must reach the close handlers that save the last edits.
            #[cfg(target_os = "macos")]
            app.set_menu(app_menu(app.handle())?)?;
            show_and_focus_main_window(app.handle())
        })
        .build(desktop_context());

    let app = match result {
        Ok(app) => app,
        Err(error) => {
            report_startup_error(&error);
            return;
        }
    };
    app.run(handle_run_event);
}

#[cfg(test)]
mod specta_export {
    /// Regenerates src/lib/bindings.ts headlessly (`cargo test`), without
    /// launching the app. Tests may set AMBY_BINDINGS_OUTPUT to compare a
    /// temporary export without overwriting the checked-in binding file.
    #[test]
    fn export_bindings() {
        let output = std::env::var_os("AMBY_BINDINGS_OUTPUT")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| "../src/lib/bindings.ts".into());
        super::specta_builder()
            .export(
                specta_typescript::Typescript::default().header("// @ts-nocheck\n"),
                output,
            )
            .expect("failed to export typescript bindings");
    }
}
