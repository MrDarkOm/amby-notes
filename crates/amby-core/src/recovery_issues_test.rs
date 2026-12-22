use super::*;
use crate::archive::test_support::Vault;

const RELATIONS: &str = ".amby/recovery/database_relations";
const BATCHES: &str = ".amby/recovery/database_batches";

#[test]
fn a_vault_without_recovery_data_has_no_issues_and_a_retry_changes_nothing() {
    let vault = Vault::new();
    vault.put("a.md", b"a");
    assert!(list(&vault.root).is_empty());
    assert!(retry(&vault.root).unwrap().is_empty());
    assert_eq!(vault.read("a.md").as_deref(), Some(&b"a"[..]));
}

#[test]
fn an_unreadable_journal_holds_every_database_and_survives_a_retry() {
    let vault = Vault::new();
    let location = format!("{RELATIONS}/op.json");
    vault.put(&location, b"not json");
    for issues in [list(&vault.root), retry(&vault.root).unwrap()] {
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].kind, RecoveryIssueKind::Blocking);
        assert_eq!(issues[0].operation, RecoveryIssueOperation::RelationValue);
        assert!(issues[0].unreadable && issues[0].all_databases);
        assert_eq!(issues[0].location, location);
        assert!(issues[0].saved_at_ms.is_some());
    }
    assert_eq!(vault.read(&location).as_deref(), Some(&b"not json"[..]));
}

#[test]
fn a_journal_and_its_backups_set_aside_are_one_issue_that_blocks_nothing() {
    let vault = Vault::new();
    vault.put(&format!("{BATCHES}/quarantine/op.json"), b"{}");
    vault.put(&format!("{BATCHES}/quarantine/op/0.bin"), b"backup");
    vault.put(&format!("{RELATIONS}/quarantine/orphan/0.bin"), b"copy");
    vault.put(".amby/property-ops/quarantine/edit.json", b"{}");
    vault.put(".amby/recovery/creative/quarantine/shop.json", b"{}");
    let issues = list(&vault.root);
    let seen: Vec<_> = issues
        .iter()
        .map(|issue| (issue.operation, issue.location.as_str()))
        .collect();
    assert_eq!(
        seen,
        [
            (
                RecoveryIssueOperation::RelationValue,
                ".amby/recovery/database_relations/quarantine/orphan"
            ),
            (
                RecoveryIssueOperation::Values,
                ".amby/recovery/database_batches/quarantine/op.json"
            ),
            (
                RecoveryIssueOperation::PropertyEdit,
                ".amby/property-ops/quarantine/edit.json"
            ),
            (
                RecoveryIssueOperation::Workshop,
                ".amby/recovery/creative/quarantine/shop.json"
            ),
        ]
    );
    assert!(issues
        .iter()
        .all(|issue| issue.kind == RecoveryIssueKind::SetAside));
    // The text lock is a file of its own; take it before comparing.
    drop(crate::paths::lock_text_write(&vault.root).unwrap());
    let before = vault.files();
    assert_eq!(retry(&vault.root).unwrap(), issues);
    assert_eq!(vault.files(), before, "nothing is removed");
}

#[test]
fn a_retry_sets_an_unreadable_batch_journal_aside_and_frees_the_databases() {
    let vault = Vault::new();
    vault.put(&format!("{BATCHES}/bad.json"), b"not json");
    assert_eq!(list(&vault.root)[0].kind, RecoveryIssueKind::Blocking);
    let left = retry(&vault.root).unwrap();
    assert_eq!(left.len(), 1);
    assert_eq!(left[0].kind, RecoveryIssueKind::SetAside);
    assert_eq!(
        vault
            .read(&format!("{BATCHES}/quarantine/bad.json"))
            .as_deref(),
        Some(&b"not json"[..])
    );
}

#[cfg(unix)]
#[test]
fn a_linked_recovery_folder_is_reported_and_not_followed() {
    let vault = Vault::new();
    let outside = Vault::new();
    outside.put("quarantine/x.json", b"{}");
    std::fs::create_dir_all(vault.path(".amby/recovery")).unwrap();
    std::os::unix::fs::symlink(&outside.root, vault.path(RELATIONS)).unwrap();
    let issues = list(&vault.root);
    assert_eq!(issues.len(), 1);
    assert_eq!(issues[0].operation, RecoveryIssueOperation::Unknown);
    assert!(issues[0].all_databases);
}
