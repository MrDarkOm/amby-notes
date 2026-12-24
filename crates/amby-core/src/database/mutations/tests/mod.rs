use std::fs;
use std::path::{Path, PathBuf};

use serde_json::json;

use crate::database::format::{parse_manifest, raw_revision, PropertyValue};
use crate::database::validation::validate_manifest;
use crate::frontmatter::{self};
use crate::self_write::SelfWriteTracker;

use super::*;
use crate::database::history::DatabaseHistoryState;
use crate::database::value_batch_recovery::{
    journal_bytes, read_batch_journal, recovery_step_paths, rollback_batch_journal,
    BatchRecoveryJournal, BatchRecoveryStep,
};
use crate::vault_context::VaultContext;

mod common;
mod create;
mod failure_reasons;
mod history_undo;
mod kinds;
mod option_refusals;
mod property_config;
mod property_create;
mod property_edit;
mod property_options;
mod property_type;
mod property_type_relation;
mod property_type_relation_guards;
mod relation_schema;
mod relation_schema_crash;
mod relation_value;
mod relation_value_two_way;
mod typed_sources;
mod value_batch;
mod value_batch_crash;
mod value_batch_index;
mod value_batch_races;
mod value_refusals;

use common::*;
