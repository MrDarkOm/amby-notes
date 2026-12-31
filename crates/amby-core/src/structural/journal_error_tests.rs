//! The exact text of every refusal of the structural journal: desktop activation sends it over IPC
//! behind `vaultRecoveryRequired: `, so it has to stay byte for byte.
use super::*;

struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        let root =
            std::env::temp_dir().join(format!("amby-journal-errors-{}", ulid::Ulid::generate()));
        fs::create_dir_all(root.join(".amby/recovery/cli")).unwrap();
        Self(root.canonicalize().unwrap())
    }

    fn write(&self, relative: &str, bytes: impl AsRef<[u8]>) {
        let path = self.0.join(relative);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }

    fn journal(&self, version: u32, steps: &[Step]) {
        let journal = serde_json::json!({ "version": version, "steps": steps });
        self.write(RELATIVE, journal.to_string());
    }

    fn refusal(&self) -> String {
        let text = recover(&self.0)
            .expect_err("recovery must be refused")
            .to_string();
        assert_eq!(
            super::super::recover_desktop(&self.0).unwrap_err(),
            format!("vaultRecoveryRequired: {text}")
        );
        text
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn a_move() -> Step {
    Step::Move {
        from: "A.md".into(),
        to: "B.md".into(),
        digest: "0".repeat(64),
        identity: None,
    }
}

#[test]
fn an_unusable_journal_is_refused_with_the_same_sentences() {
    let vault = Scratch::new();
    fs::create_dir(vault.0.join(RELATIVE)).unwrap();
    assert_eq!(vault.refusal(), "Structural journal is not a regular file");
    fs::remove_dir(vault.0.join(RELATIVE)).unwrap();

    vault.write(RELATIVE, "not json");
    assert_eq!(vault.refusal(), "Invalid structural journal");

    vault.journal(3, &[]);
    assert_eq!(vault.refusal(), "Unsupported or invalid structural journal");

    vault.journal(
        1,
        &[Step::History {
            changes: vec![(".amby/x".into(), "y".into())],
        }],
    );
    assert_eq!(vault.refusal(), "Unsafe structural journal step");

    vault.journal(1, &[a_move()]);
    vault.write(CURSOR, "2");
    assert_eq!(vault.refusal(), "Invalid structural recovery cursor");
    vault.write(CURSOR, "x");
    assert_eq!(vault.refusal(), "Invalid structural recovery cursor");
}

#[test]
fn a_changed_vault_is_refused_with_the_same_sentences() {
    let vault = Scratch::new();
    vault.journal(1, &[a_move()]);
    assert_eq!(
        vault.refusal(),
        "Move paths changed during structural recovery"
    );

    vault.journal(
        1,
        &[Step::Rewrite {
            path: "A.md".into(),
            before: "old".into(),
            after: "new".into(),
            snapshot: ulid::Ulid::generate().to_string(),
            rule: None,
        }],
    );
    vault.write("A.md", "someone else's");
    assert_eq!(
        vault.refusal(),
        "Rewrite source changed during structural recovery"
    );
    fs::remove_file(vault.0.join("A.md")).unwrap();
    fs::create_dir(vault.0.join("A.md")).unwrap();
    assert_eq!(vault.refusal(), "Expected a regular file");

    let record = format!(".amby/archive/.meta/{}.json", ulid::Ulid::generate());
    vault.write(&record, "someone else's");
    vault.journal(
        1,
        &[Step::ArchiveRecord {
            path: record,
            before: Some("old".into()),
            after: None,
        }],
    );
    assert_eq!(
        vault.refusal(),
        "Archive record changed during structural recovery"
    );
}

#[test]
fn a_tree_that_cannot_be_fingerprinted_is_refused_with_the_same_sentences() {
    let vault = Scratch::new();
    vault.write(
        &format!("Folder/.amby-tmp-{}", ulid::Ulid::generate()),
        "half",
    );
    let folder = vault.0.join("Folder");
    let unpublished = fingerprint(&folder).err().map(|error| error.to_string());
    assert_eq!(
        unpublished.as_deref(),
        Some("The moved tree contains an unpublished write")
    );
    #[cfg(unix)]
    {
        fs::create_dir(vault.0.join("Linked")).unwrap();
        std::os::unix::fs::symlink(&folder, vault.0.join("Linked/link")).unwrap();
        let linked = fingerprint(&vault.0.join("Linked"))
            .err()
            .map(|error| error.to_string());
        assert_eq!(
            linked.as_deref(),
            Some("The moved tree contains a symbolic link or special file")
        );
    }
}
