//! Any shared write tool as a proposal (docs/ai-harness.md, "Generic proposals"). A proposal
//! keeps the tool name and its arguments. Creating it runs the shared implementation with
//! `dryRun` (nothing is written); applying it runs the same call for real, once the files the
//! preview touched are still as the preview saw them. A tool that has no `dryRun` is checked
//! against its schema and shown as a summary of its arguments; its own revision guards then
//! refuse a stale change.

use std::path::Path;

use serde_json::{json, Value};

use super::{
    digest, note_path, note_text, Applied, ApprovalClass, Proposal, ProposalOp, WriteScope,
};
use crate::tool_set::{self, Failure, WriteHost};
use crate::vault_tools::modules::Module;
use crate::vault_tools::Mutation;

/// What a tool may reach in the panel's write scope.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Bound {
    /// The note the `path` argument names must be in the scope.
    Path,
    /// Every file the preview touches must be in the scope.
    Preview,
    /// Only the whole vault (the conversation's switch).
    Vault,
}

pub struct Policy {
    pub name: &'static str,
    /// How the approval mode treats it.
    pub kind: ApprovalClass,
    pub bound: Bound,
    /// It reaches the vault through change requests (and takes the desktop's gate itself);
    /// otherwise the caller holds the gate while it runs.
    pub engine: bool,
}

const fn policy(name: &'static str, kind: ApprovalClass, bound: Bound, engine: bool) -> Policy {
    Policy {
        name,
        kind,
        bound,
        engine,
    }
}

use ApprovalClass::{Always, Content, Structural};
use Bound::{Path as OnPath, Preview, Vault};

/// Every shared write tool the panel offers as a generic proposal, with its approval kind and
/// scope. A tool that is not listed does not exist here; its kind would be `Always`.
pub const POLICIES: &[Policy] = &[
    policy("write_note", Content, OnPath, false),
    policy("edit_section", Content, OnPath, false),
    policy("restore_version", Content, Preview, false),
    policy("new_note_from_template", Content, OnPath, false),
    policy("daily_note", Content, Vault, false),
    policy("add_attachment", Content, Vault, false),
    policy("reorder_properties", Content, OnPath, true),
    policy("set_property_appearance", Content, OnPath, true),
    policy("bulk_set_property", Structural, Vault, true),
    policy("bulk_move", Structural, Vault, true),
    policy("restore_item", Structural, Vault, true),
    policy("create_database", Content, Vault, true),
    policy("create_database_view", Content, Vault, true),
    policy("add_database_property", Content, Vault, true),
    policy("add_database_option", Content, Vault, true),
    policy("set_database_relation", Content, Vault, true),
    policy("create_database_relation", Structural, Vault, true),
    policy("rename_database", Structural, Vault, true),
    policy("rename_database_property", Structural, Vault, true),
    policy("delete_database_row", Always, Vault, true),
    policy("create_workshop", Content, Vault, true),
    policy("create_story", Content, Vault, true),
    policy("update_workshop", Content, Vault, true),
    policy("create_text_page", Content, Vault, true),
    policy("create_workshop_section", Content, Vault, true),
    policy("recover_operations", Always, Vault, true),
];

pub fn policy_of(name: &str) -> Option<&'static Policy> {
    POLICIES.iter().find(|policy| policy.name == name)
}

/// The approval kind of a generic tool; an unknown one always waits.
pub fn approval_kind(name: &str) -> ApprovalClass {
    policy_of(name).map_or(Always, |policy| policy.kind)
}

/// Whether applying a generic tool goes through change requests (no gate held by the caller).
pub fn is_engine_tool(name: &str) -> bool {
    policy_of(name).is_some_and(|policy| policy.engine)
}

/// Whether the shared definition of the tool has a `dryRun` argument.
pub fn supports_dry_run(name: &str) -> bool {
    tool_set::write_definition_of(name)
        .is_some_and(|tool| tool["inputSchema"]["properties"].get("dryRun").is_some())
}

/// The write tools the panel exposes through the generic path: every shared write tool that has
/// no typed proposal of its own.
pub fn generic_tool_names() -> Vec<String> {
    tool_set::write_definitions(&|_| true)
        .iter()
        .filter_map(|tool| tool["name"].as_str())
        .filter(|name| !crate::ai_tools::is_typed_write_tool(name))
        .map(str::to_owned)
        .collect()
}

/// The tools' definitions for the panel: the shared schema without `dryRun` (the panel previews
/// by itself) and with the proposal wording. A tool bounded by the whole vault is left out of a
/// context-only conversation.
pub fn definitions(vault: bool, enabled: &dyn Fn(Option<Module>) -> bool) -> Vec<Value> {
    tool_set::write_definitions(enabled)
        .into_iter()
        .filter(|tool| {
            let name = tool["name"].as_str().unwrap_or_default();
            !crate::ai_tools::is_typed_write_tool(name)
                && policy_of(name).is_some_and(|policy| vault || policy.bound != Vault)
        })
        .map(|mut tool| {
            if let Some(properties) = tool["inputSchema"]["properties"].as_object_mut() {
                properties.remove("dryRun");
            }
            let name = tool["name"].as_str().unwrap_or_default().to_owned();
            let waits = match approval_kind(&name) {
                ApprovalClass::Content => "the user applies it, or their approval mode applies it at once",
                ApprovalClass::Structural => "the user applies it; it is never applied at once unless they chose the unrestricted mode",
                ApprovalClass::Always => "the user applies it; it always waits for them",
            };
            let description = format!(
                "{} In this panel it creates a proposal: nothing changes until {waits}.",
                tool["description"].as_str().unwrap_or_default().trim_end()
            );
            tool["description"] = json!(description);
            tool["annotations"]["destructiveHint"] = json!(false);
            tool
        })
        .collect()
}

/// A host that runs nothing: previews never write.
type Run<'a> = &'a dyn Fn(&Mutation) -> Result<Value, &'static str>;
type Recover<'a> = &'a dyn Fn() -> Result<bool, &'static str>;

struct PanelHost<'a> {
    root: &'a Path,
    run: Option<Run<'a>>,
    recover: Option<Recover<'a>>,
}

impl WriteHost for PanelHost<'_> {
    fn root(&self) -> &Path {
        self.root
    }

    fn grant(&self) -> &str {
        ""
    }

    fn execute(&self, request: Mutation) -> Result<Value, String> {
        match self.run {
            Some(run) => run(&request).map_err(str::to_owned),
            None => Err("unavailable".into()),
        }
    }

    fn recover(&self) -> Result<bool, String> {
        match self.recover {
            Some(recover) => recover().map_err(str::to_owned),
            None => Err("unavailable".into()),
        }
    }
}

fn with_dry_run(arguments: &Value) -> Value {
    let mut request = arguments.clone();
    request["dryRun"] = json!(true);
    request
}

/// A vault path a tool names: not the archive, not the service folders, not outside the vault.
fn vault_path(path: &str) -> bool {
    !path.is_empty()
        && !path.starts_with('/')
        && !path.contains('\\')
        && !path
            .split('/')
            .any(|part| part == ".." || part.starts_with('.'))
}

/// The files a call touches: those its preview names (`affectedPaths`, or else the paths it
/// reports), or else the note its `path` names.
fn touched_paths(root: &Path, arguments: &Value, preview: Option<&Value>) -> Vec<String> {
    let mut paths: Vec<String> = Vec::new();
    let mut push = |value: Option<&Value>| {
        if let Some(path) = value.and_then(Value::as_str) {
            paths.push(path.to_owned());
        }
    };
    if let Some(preview) = preview {
        if let Some(list) = preview["affectedPaths"].as_array() {
            list.iter().for_each(|item| push(Some(item)));
        } else {
            for key in ["path", "source", "destination"] {
                push(preview.get(key));
            }
            if let Some(list) = preview["rewrittenPaths"].as_array() {
                list.iter().for_each(|item| push(Some(item)));
            }
            if let Some(notes) = preview["notes"].as_array() {
                notes.iter().for_each(|note| push(note.get("path")));
            }
        }
    }
    if paths.is_empty() {
        if let Some(path) = arguments.get("path").and_then(Value::as_str) {
            paths.push(note_path(root, path));
        }
    }
    paths.retain(|path| vault_path(path));
    paths.sort();
    paths.dedup();
    paths
}

/// A fingerprint of the files at `paths`: the contents of a file, the names inside a folder, and
/// "missing" for a path that does not exist, so a file that appears changes it.
fn stamp_files(root: &Path, paths: &[String]) -> Result<String, &'static str> {
    const WHOLE_FILE: u64 = 4 * 1024 * 1024;
    let mut text = String::new();
    for path in paths {
        let state = match std::fs::symlink_metadata(root.join(path)) {
            Err(_) => "missing".to_owned(),
            Ok(meta) if meta.is_dir() => {
                let mut names: Vec<String> = std::fs::read_dir(root.join(path))
                    .map_err(|_| "unavailable")?
                    .flatten()
                    .map(|entry| entry.file_name().to_string_lossy().into_owned())
                    .collect();
                names.sort();
                format!("dir:{}", digest(&names.join("\n")))
            }
            Ok(meta) if meta.len() <= WHOLE_FILE => std::fs::read(root.join(path))
                .map(|bytes| digest(&String::from_utf8_lossy(&bytes)) + &bytes.len().to_string())
                .map_err(|_| "unavailable")?,
            Ok(meta) => format!("large:{}", meta.len()),
        };
        text.push_str(&format!("{path}\t{state}\n"));
    }
    Ok(digest(&text))
}

/// The arguments of a tool without a `dryRun`, checked against its schema: every required one
/// present, none unknown, each of the declared type.
fn check_shape(tool: &str, arguments: &Value) -> Result<(), &'static str> {
    let definition = tool_set::write_definition_of(tool).ok_or("unknownTool")?;
    let schema = &definition["inputSchema"];
    let object = arguments.as_object().ok_or("invalidArguments")?;
    let properties = schema["properties"].as_object().ok_or("invalidArguments")?;
    if let Some(required) = schema["required"].as_array() {
        if required
            .iter()
            .filter_map(Value::as_str)
            .any(|key| !object.contains_key(key))
        {
            return Err("invalidArguments");
        }
    }
    for (key, value) in object {
        let declared = properties.get(key).ok_or("invalidArguments")?;
        let fits = |kind: &str| match kind {
            "string" => value.is_string(),
            "boolean" => value.is_boolean(),
            "integer" => value.is_i64() || value.is_u64(),
            "number" => value.is_number(),
            "array" => value.is_array(),
            "object" => value.is_object(),
            "null" => value.is_null(),
            _ => true,
        };
        let allowed = match &declared["type"] {
            Value::String(kind) => fits(kind),
            Value::Array(kinds) => kinds.iter().filter_map(Value::as_str).any(fits),
            _ => true,
        };
        if !allowed {
            return Err("invalidArguments");
        }
    }
    Ok(())
}

fn shorten(text: &str, max: usize) -> String {
    let mut shown: String = text.chars().take(max).collect();
    if text.chars().count() > max {
        shown.push('…');
    }
    shown
}

/// How a change reads on its card: the diff the tool made, or else its arguments.
fn describe(
    tool: &str,
    target: &str,
    arguments: &Value,
    preview: Option<&Value>,
) -> (String, bool) {
    const LIMIT: usize = 20_000;
    if let Some(diff) = preview.and_then(|preview| preview["diff"].as_str()) {
        let cut = diff.char_indices().nth(LIMIT).map(|(index, _)| index);
        let shown = cut.map_or(diff, |cut| &diff[..cut]);
        return (
            shown.to_owned(),
            cut.is_some() || preview.is_some_and(|p| p["diffTruncated"] == true),
        );
    }
    let mut diff = format!("--- {target}\n+++ {target}\n@@ {tool} @@\n");
    if let Some(object) = arguments.as_object() {
        for (key, value) in object {
            let shown = match value {
                Value::String(text) => shorten(text, 200),
                other => shorten(&other.to_string(), 200),
            };
            diff.push_str(&format!("+{key}: {}\n", shown.replace('\n', " ")));
        }
    }
    (diff, false)
}

/// Codes a tool may answer with, as the stable strings the panel reports.
fn static_code(code: &str) -> &'static str {
    const CODES: &[&str] = &[
        "invalidArguments",
        "accessDenied",
        "outsideWriteScope",
        "notFound",
        "alreadyExists",
        "mutationConflict",
        "operationTooLarge",
        "recoveryRequired",
        "vaultBusy",
        "vaultNotActive",
        "revisionConflict",
        "unknownOption",
        "invalidValue",
        "unsupportedProperty",
        "locked",
        "readOnly",
        "invalidEncoding",
        "invalidFrontmatter",
        "historyFailed",
        "propertyNotFound",
        "ambiguousProperty",
        "propertiesNotMigrated",
        "propertiesFormatNewer",
        "propertiesReadOnly",
        "noteWithoutId",
        "propertyRejected",
        "trashUnavailable",
        "moduleDisabled",
        "ambiguousNote",
        "ambiguousDatabase",
        "invalidGroup",
        "valueChanged",
        "rowExists",
        "unknownTemplate",
        "ambiguousTemplate",
        "repeatedProperty",
        "relationValue",
        "invalidAssignment",
        "unsupportedFilter",
        "invalidSortField",
        "tooManyRelationTargets",
        "invalidRelation",
        "invalidDatabase",
        "operationIdReused",
        "rolledBack",
        "unreadableValue",
        "unwritableProperty",
        "statusRequired",
        "propertyExists",
        "optionExists",
        "optionNameInUse",
        "textNotFound",
        "textNotUnique",
        "noChange",
        "tooManyNotes",
        "attachmentTooLarge",
        "databaseLocked",
        "unknownTool",
        "unavailable",
    ];
    CODES
        .iter()
        .find(|known| **known == code)
        .copied()
        .unwrap_or("unavailable")
}

/// A refusal that means the target is no longer as the proposal saw it.
fn stale(code: &str) -> &'static str {
    match code {
        "notFound" | "mutationConflict" | "alreadyExists" | "revisionConflict" | "textNotFound"
        | "textNotUnique" | "valueChanged" | "rowExists" | "noChange" => "outdated",
        other => static_code(other),
    }
}

/// Checks a tool call and describes it; the vault is not touched. The preview is the shared
/// implementation's own `dryRun`, so the model sees the refusals the tool would give.
pub fn propose_tool(
    root: &Path,
    scope: &WriteScope,
    tool: &str,
    arguments: &Value,
) -> Result<Proposal, Failure> {
    let policy = policy_of(tool).ok_or("unknownTool")?;
    let mut arguments = arguments.clone();
    arguments
        .as_object_mut()
        .ok_or("invalidArguments")?
        .remove("dryRun");
    match policy.bound {
        Bound::Vault if !scope.vault => return Err("outsideWriteScope".into()),
        Bound::Path => {
            let path = arguments
                .get("path")
                .and_then(Value::as_str)
                .ok_or("invalidArguments")?;
            if !scope.allows(&note_path(root, path)) {
                return Err("outsideWriteScope".into());
            }
        }
        _ => {}
    }
    if let Some(module) = tool_set::write_module_of(tool) {
        crate::vault_tools::modules::Modules::require(root, module)?;
    }
    let host = PanelHost {
        root,
        run: None,
        recover: None,
    };
    let preview = if supports_dry_run(tool) {
        Some(tool_set::call_write(
            &host,
            tool,
            &with_dry_run(&arguments),
        )?)
    } else {
        check_shape(tool, &arguments)?;
        None
    };
    if preview.as_ref().is_some_and(|p| p["changed"] == false) {
        return Err("noChange".into());
    }
    let touched = touched_paths(root, &arguments, preview.as_ref());
    if policy.bound != Bound::Vault && !touched.iter().all(|path| scope.allows(path)) {
        return Err("outsideWriteScope".into());
    }
    if policy.bound == Bound::Preview && touched.is_empty() {
        return Err("outsideWriteScope".into());
    }
    let target = touched.first().cloned().unwrap_or_else(|| tool.to_owned());
    let (diff, diff_truncated) = describe(tool, &target, &arguments, preview.as_ref());
    let listed = touched.len() > 200;
    Ok(Proposal {
        id: ulid::Ulid::generate().to_string(),
        path: target,
        base: Some(stamp_files(root, &touched)?),
        op: ProposalOp::Tool {
            tool: tool.to_owned(),
            arguments,
        },
        diff,
        diff_truncated,
        affected: touched.into_iter().take(200).collect(),
        affected_truncated: listed,
    })
}

/// Runs a generic proposal for real, if the files its preview touched are still as they were.
/// `run` carries out change requests and `recover` finishes an interrupted operation; a text
/// tool needs neither, so the caller holds the desktop's gate for it instead.
pub fn apply_tool(
    root: &Path,
    proposal: &Proposal,
    run: &dyn Fn(&Mutation) -> Result<Value, &'static str>,
    recover: &dyn Fn() -> Result<bool, &'static str>,
) -> Result<Applied, &'static str> {
    let ProposalOp::Tool { tool, arguments } = &proposal.op else {
        return Err("invalidArguments");
    };
    let preview = if supports_dry_run(tool) {
        let host = PanelHost {
            root,
            run: None,
            recover: None,
        };
        Some(
            tool_set::call_write(&host, tool, &with_dry_run(arguments))
                .map_err(|failure| stale(failure.code()))?,
        )
    } else {
        None
    };
    let touched = touched_paths(root, arguments, preview.as_ref());
    if proposal.base.as_deref() != Some(stamp_files(root, &touched)?.as_str()) {
        return Err("outdated");
    }
    let host = PanelHost {
        root,
        run: Some(run),
        recover: Some(recover),
    };
    let result =
        tool_set::call_write(&host, tool, arguments).map_err(|failure| stale(failure.code()))?;
    let affected = proposal.affected.clone();
    // A text change that left a version, or made a note, can be undone as any other edit.
    let note = matches!(
        tool.as_str(),
        "write_note" | "edit_section" | "new_note_from_template" | "daily_note"
    )
    .then(|| result["path"].as_str().map(str::to_owned))
    .flatten();
    if let Some(path) = note {
        let snapshot_id = result["snapshotId"].as_str().map(str::to_owned);
        let created = result["created"] == true || tool == "new_note_from_template";
        if snapshot_id.is_some() || created {
            return Ok(Applied {
                after: digest(&note_text(root, &path)?),
                path,
                snapshot_id,
                created,
                row: None,
                inverse: None,
                removed: false,
                affected,
            });
        }
    }
    Ok(Applied {
        path: proposal.path.clone(),
        snapshot_id: None,
        after: String::new(),
        created: false,
        row: None,
        inverse: None,
        // No inverse is kept: the card offers no Undo.
        removed: true,
        affected,
    })
}
