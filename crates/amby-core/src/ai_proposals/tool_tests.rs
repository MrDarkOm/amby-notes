//! The generic proposal path: any shared write tool as a proposal.

use std::fs;
use std::path::PathBuf;

use serde_json::{json, Value};

use super::*;
use crate::ai_tools::{Approval, PANEL_EXCEPTIONS};

fn vault(name: &str) -> PathBuf {
    let root = std::env::temp_dir().join(format!("amby-{name}-{}", ulid::Ulid::generate()));
    fs::create_dir_all(root.join("chosen")).unwrap();
    fs::create_dir_all(root.join("other")).unwrap();
    let root = fs::canonicalize(root).unwrap();
    fs::write(root.join("chosen/a.md"), "# A\nold line\n").unwrap();
    fs::write(root.join("other/b.md"), "# B\nsecret\n").unwrap();
    root
}

fn whole() -> WriteScope {
    WriteScope {
        vault: true,
        ..WriteScope::default()
    }
}

fn narrow() -> WriteScope {
    WriteScope {
        vault: false,
        notes: Vec::new(),
        folders: vec!["chosen".into()],
    }
}

fn apply_offline(root: &std::path::Path, proposal: &Proposal) -> Result<Applied, &'static str> {
    apply_tool(
        root,
        proposal,
        &|mutation| crate::vault_tools::execute_offline(root, "", mutation),
        &|| crate::structural::recover(root),
    )
}

#[test]
fn a_write_tool_becomes_a_proposal_with_a_diff_and_writes_nothing() {
    let root = vault("tool-preview");
    let before = fs::read(root.join("chosen/a.md")).unwrap();
    let proposal = propose_tool(
        &root,
        &narrow(),
        "write_note",
        &json!({"path": "chosen/a.md", "content": "# A\nnew line\n"}),
    )
    .unwrap();
    assert_eq!(proposal.path, "chosen/a.md");
    assert!(proposal.diff.contains("-old line") && proposal.diff.contains("+new line"));
    assert!(matches!(&proposal.op, ProposalOp::Tool { tool, .. } if tool == "write_note"));
    assert_eq!(fs::read(root.join("chosen/a.md")).unwrap(), before);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn applying_runs_the_same_call_and_can_be_undone_from_its_version() {
    let root = vault("tool-apply");
    let proposal = propose_tool(
        &root,
        &narrow(),
        "write_note",
        &json!({"path": "chosen/a.md", "content": "# A\nnew line\n"}),
    )
    .unwrap();
    let applied = apply_offline(&root, &proposal).unwrap();
    assert_eq!(
        fs::read_to_string(root.join("chosen/a.md")).unwrap(),
        "# A\nnew line\n"
    );
    assert!(applied.snapshot_id.is_some() && !applied.removed);
    undo(&root, &narrow(), &applied).unwrap();
    assert_eq!(
        fs::read_to_string(root.join("chosen/a.md")).unwrap(),
        "# A\nold line\n"
    );
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn applying_after_an_outside_change_is_outdated_and_writes_nothing() {
    let root = vault("tool-stale");
    let proposal = propose_tool(
        &root,
        &narrow(),
        "write_note",
        &json!({"path": "chosen/a.md", "content": "# A\nnew line\n"}),
    )
    .unwrap();
    fs::write(root.join("chosen/a.md"), "# A\nsomeone else\n").unwrap();
    assert_eq!(apply_offline(&root, &proposal).unwrap_err(), "outdated");
    assert_eq!(
        fs::read_to_string(root.join("chosen/a.md")).unwrap(),
        "# A\nsomeone else\n"
    );
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_section_edit_previews_and_applies() {
    let root = vault("tool-section");
    fs::write(root.join("chosen/s.md"), "# S\n\n## Todo\n- [ ] one\n").unwrap();
    let proposal = propose_tool(
        &root,
        &narrow(),
        "edit_section",
        &json!({"path": "chosen/s.md", "heading": "Todo", "check": [1]}),
    )
    .unwrap();
    assert!(proposal.diff.contains("+- [x] one"), "{}", proposal.diff);
    apply_offline(&root, &proposal).unwrap();
    assert!(fs::read_to_string(root.join("chosen/s.md"))
        .unwrap()
        .contains("- [x] one"));

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn tools_that_reach_past_the_context_need_the_vault_switch() {
    let root = vault("tool-bound");
    // A note outside the chosen folder, and a tool that is not about one note.
    assert_eq!(
        propose_tool(
            &root,
            &narrow(),
            "write_note",
            &json!({"path": "other/b.md", "content": "x"})
        )
        .unwrap_err()
        .into_json()["error"],
        "outsideWriteScope"
    );
    assert_eq!(
        propose_tool(&root, &narrow(), "recover_operations", &json!({}))
            .unwrap_err()
            .into_json()["error"],
        "outsideWriteScope"
    );
    assert_eq!(
        propose_tool(&root, &whole(), "no_such_tool", &json!({}))
            .unwrap_err()
            .into_json()["error"],
        "unknownTool"
    );
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_tool_without_dry_run_is_shown_as_a_summary_and_checked_against_its_schema() {
    let root = vault("tool-summary");
    assert!(!supports_dry_run("reorder_properties"));
    let bad = propose_tool(
        &root,
        &narrow(),
        "reorder_properties",
        &json!({"path":"chosen/a.md"}),
    );
    assert_eq!(bad.unwrap_err().into_json()["error"], "invalidArguments");
    let extra = propose_tool(
        &root,
        &narrow(),
        "reorder_properties",
        &json!({"path":"chosen/a.md","names":["a"],"surprise":1}),
    );
    assert_eq!(extra.unwrap_err().into_json()["error"], "invalidArguments");
    let proposal = propose_tool(
        &root,
        &narrow(),
        "reorder_properties",
        &json!({"path":"chosen/a.md","names":["b","a"]}),
    )
    .unwrap();
    assert!(proposal.diff.contains("@@ reorder_properties @@"));
    assert!(proposal.diff.contains("+names:"));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_database_rename_previews_with_its_dry_run() {
    use crate::vault_tools::{execute_offline, Mutation};
    let root = vault("tool-rename-db");
    let run = |request: Value| {
        let request: Mutation = serde_json::from_value(request).unwrap();
        execute_offline(&root, "", &request).unwrap()
    };
    let created = run(json!({"kind":"createDatabase","parent":"chosen","name":"Tasks"}));
    let proposal = propose_tool(
        &root,
        &whole(),
        "rename_database",
        &json!({"databaseId": created["databaseId"], "name": "Work", "expectedRevision": created["revision"]}),
    )
    .unwrap();
    assert!(supports_dry_run("rename_database"));
    assert!(!proposal.affected.is_empty());
    // A stale revision is refused at once with the tool's own code.
    let stale = propose_tool(
        &root,
        &whole(),
        "rename_database",
        &json!({"databaseId": created["databaseId"], "name": "Work", "expectedRevision": "mcp-old"}),
    );
    assert_eq!(stale.unwrap_err().into_json()["error"], "revisionConflict");
    apply_offline(&root, &proposal).unwrap();
    // The same proposal cannot run twice: the manifest changed.
    assert_eq!(apply_offline(&root, &proposal).unwrap_err(), "outdated");
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn every_approval_kind_is_explicit_and_the_unknown_waits() {
    // Structural moves wait unless unrestricted; content edits apply in Automatic.
    let tool = |name: &str| ProposalOp::Tool {
        tool: name.into(),
        arguments: json!({}),
    };
    for (name, kind) in [
        ("write_note", ApprovalClass::Content),
        ("edit_section", ApprovalClass::Content),
        ("create_database", ApprovalClass::Content),
        ("bulk_move", ApprovalClass::Structural),
        ("restore_item", ApprovalClass::Structural),
        ("rename_database", ApprovalClass::Structural),
        ("delete_database_row", ApprovalClass::Always),
        ("recover_operations", ApprovalClass::Always),
        ("something_new", ApprovalClass::Always),
    ] {
        assert_eq!(tool(name).approval_kind(), kind, "{name}");
    }
    assert!(Approval::Auto.applies_at_once(&tool("write_note")));
    assert!(!Approval::Manual.applies_at_once(&tool("write_note")));
    assert!(!Approval::Auto.applies_at_once(&tool("bulk_move")));
    assert!(Approval::Turbo.applies_at_once(&tool("bulk_move")));
    for approval in [Approval::Manual, Approval::Auto, Approval::Turbo] {
        assert!(
            !approval.applies_at_once(&tool("delete_database_row")),
            "{approval:?}"
        );
        assert!(
            !approval.applies_at_once(&tool("something_new")),
            "{approval:?}"
        );
        assert!(!approval.applies_at_once(&ProposalOp::Delete {
            path: "a.md".into()
        }));
    }
}

#[test]
fn every_shared_write_tool_is_typed_or_generic_with_a_policy() {
    // A new write tool must be given a kind and a scope here, or it waits as unknown.
    for name in generic_tool_names() {
        assert!(
            tool_policy_of(&name).is_some(),
            "{name} has no row in ai_proposals::tool::POLICIES"
        );
    }
    for policy in TOOL_POLICIES {
        assert!(
            generic_tool_names().iter().any(|name| name == policy.name),
            "{} is not a shared write tool without a typed proposal",
            policy.name
        );
    }
    assert!(PANEL_EXCEPTIONS
        .iter()
        .all(|(_, reason)| !reason.is_empty()));
}

#[test]
fn the_panel_offers_generic_writes_without_dry_run_and_only_inside_its_reach() {
    let wide = crate::ai_tools::panel_tool_definitions(None, true, crate::ai_tools::Writes::Vault);
    let names = |tools: &[Value]| -> Vec<String> {
        tools
            .iter()
            .filter_map(|tool| tool["name"].as_str().map(str::to_owned))
            .collect()
    };
    let wide_names = names(&wide);
    for name in generic_tool_names() {
        assert!(wide_names.contains(&name), "{name}");
    }
    for tool in &wide {
        let text = tool["description"].as_str().unwrap();
        if generic_tool_names()
            .iter()
            .any(|name| tool["name"] == *name)
        {
            assert!(text.contains("proposal"), "{text}");
            assert!(tool["inputSchema"]["properties"].get("dryRun").is_none());
        }
    }
    let narrow_tools =
        crate::ai_tools::panel_tool_definitions(None, false, crate::ai_tools::Writes::Context);
    let narrow_names = names(&narrow_tools);
    assert!(narrow_names.contains(&"write_note".to_owned()));
    assert!(!narrow_names.contains(&"bulk_move".to_owned()));
    assert!(!narrow_names.contains(&"recover_operations".to_owned()));
    let off = crate::ai_tools::panel_tool_definitions(None, true, crate::ai_tools::Writes::Off);
    assert!(!names(&off).contains(&"write_note".to_owned()));
}

#[test]
fn a_switched_off_module_hides_its_tools_from_the_panel() {
    let root = vault("tool-modules");
    fs::create_dir_all(root.join(".amby")).unwrap();
    fs::write(
        root.join(".amby/workspace.json"),
        r#"{"profile":{"id":"custom","catalogRevision":"2026-11-20"},"enabledModules":[]}"#,
    )
    .unwrap();
    let tools =
        crate::ai_tools::panel_tool_definitions(Some(&root), true, crate::ai_tools::Writes::Vault);
    let names: Vec<&str> = tools
        .iter()
        .filter_map(|tool| tool["name"].as_str())
        .collect();
    for hidden in [
        "create_database",
        "list_databases",
        "list_workshops",
        "daily_note",
    ] {
        assert!(!names.contains(&hidden), "{hidden}");
    }
    assert!(names.contains(&"write_note") && names.contains(&"read_note"));
    fs::remove_dir_all(root).unwrap();
}
