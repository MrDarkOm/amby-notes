//! Vault services shared by Amby Notes and headless callers.

pub mod ai_proposals;
pub mod ai_tools;
pub mod archive;
pub mod archive_migration;
pub mod atomic_fs;
pub mod bundle;
pub mod cli_ipc;
pub mod database;
pub mod desktop_launch;
pub mod file_error;
pub mod frontmatter;
pub mod history;
pub mod history_error;
pub mod icons_favorites;
pub mod index;
pub mod lock_util;
pub mod mcp;
pub mod model;
pub mod note_edit;
pub mod note_outline;
pub mod note_section_edit;
pub mod note_templates;
pub mod note_versions;
pub mod paths;
pub mod project;
pub mod property_groups;
pub mod property_store;
pub mod property_template;
pub mod recovery;
pub mod recovery_error;
pub mod recovery_issues;
mod recovery_quarantine;
pub mod recycle_bin;
pub mod self_write;
pub mod staging_recovery;
pub mod storage_error;
pub mod structural;
pub mod system_recycle_bin;
pub mod tool_set;
pub mod undo;
pub mod vault;
pub mod vault_context;
pub mod vault_index;
pub mod vault_tools;

pub mod durable;

#[cfg(test)]
mod scale_bench_tests;
