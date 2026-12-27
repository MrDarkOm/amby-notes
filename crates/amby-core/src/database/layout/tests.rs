use super::*;

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("amby-layout-{}", ulid::Ulid::generate()));
        fs::create_dir_all(root.join("Db/.ambd/templates")).unwrap();
        let database = "01J00000000000000000000000";
        let template = "01J00000000000000000000001";
        fs::write(root.join("Db/Db.json"), serde_json::to_vec(&json!({
            "format": "amby-database", "formatVersion": 1, "databaseId": database, "name": "Db",
            "properties": [], "viewOrder": [], "templateOrder": [template], "defaultTemplateId": template,
            "future": {"keep": true}
        })).unwrap()).unwrap();
        fs::write(root.join(format!("Db/.ambd/templates/{template}.json")), serde_json::to_vec(&json!({
            "format": "amby-database-template", "formatVersion": 1, "databaseId": database, "templateId": template,
            "name": "Template", "body": "## Body\n", "values": {}, "future": 42
        })).unwrap()).unwrap();
        fs::create_dir_all(root.join("Db/.ambd/assets/01J00000000000000000000002")).unwrap();
        fs::write(
            root.join("Db/.ambd/assets/01J00000000000000000000002/a.png"),
            b"image",
        )
        .unwrap();
        Self(root.canonicalize().unwrap())
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn scan_is_read_only_and_upgrade_preserves_templates_assets_and_unknown_data() {
    let fixture = Fixture::new();
    let path = fixture.0.join("Db/Db.json");
    let original = fs::read(&path).unwrap();
    assert_eq!(scan(&fixture.0).unwrap().pending_databases, 1);
    assert_eq!(fs::read(&path).unwrap(), original);
    assert_eq!(upgrade(&fixture.0).unwrap().pending_databases, 0);
    let manifest = parse_manifest(&fs::read(path).unwrap()).unwrap().value;
    assert_eq!(manifest.format_version, 2);
    assert_eq!(manifest.extra["future"]["keep"], true);
    let templates = manifest.templates().unwrap();
    assert_eq!(templates[0].body, "## Body\n");
    assert_eq!(templates[0].extra["future"], 42);
    assert_eq!(
        fs::read(fixture.0.join("Db/assets/01J00000000000000000000002/a.png")).unwrap(),
        b"image"
    );
    assert!(!fixture
        .0
        .join("Db/.ambd/templates/01J00000000000000000000001.json")
        .exists());
    assert!(upgrade(&fixture.0).is_ok());
    let journal = fs::read_dir(fixture.0.join(JOURNALS))
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    assert_eq!(fs::read(journal.join("0.backup")).unwrap(), original);
}

#[test]
fn collision_rejects_the_whole_preflight_without_touching_sources() {
    let fixture = Fixture::new();
    let path = fixture.0.join("Db/Db.json");
    let original = fs::read(&path).unwrap();
    let destination = fixture.0.join("Db/assets/01J00000000000000000000002/a.png");
    fs::create_dir_all(destination.parent().unwrap()).unwrap();
    fs::write(&destination, b"different").unwrap();
    crate::database::failure::check_refusal(
        upgrade(&fixture.0).unwrap_err(),
        "databaseLayoutFailed",
        "An asset destination contains different bytes",
        "failed",
        "unavailable",
    );
    assert_eq!(fs::read(path).unwrap(), original);
    assert_eq!(fs::read(destination).unwrap(), b"different");
}

#[test]
fn preflight_keeps_unknown_numbers_exact_and_rejects_legacy_record_values() {
    let fixture = Fixture::new();
    let path = fixture.0.join("Db/Db.json");
    let original = fs::read_to_string(&path).unwrap();
    let changed = original.replacen('{', "{\"unknownDecimal\":0.10000000000000000000001,", 1);
    fs::write(&path, &changed).unwrap();
    crate::database::failure::check_refusal(
        upgrade(&fixture.0).unwrap_err(),
        "databaseLayoutFailed",
        "Conversion would round an unknown numeric field",
        "invalid_config",
        "invalidArguments",
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), changed);
    fs::write(&path, original.as_bytes()).unwrap();
    fs::create_dir_all(fixture.0.join("Db/.ambd/records")).unwrap();
    fs::write(fixture.0.join("Db/.ambd/records/old.json"), b"legacy data").unwrap();
    crate::database::failure::check_refusal(
        upgrade(&fixture.0).unwrap_err(),
        "databaseLayoutFailed",
        "Legacy record values require a separate reviewed conversion",
        "failed",
        "unavailable",
    );
    assert_eq!(fs::read_to_string(path).unwrap(), original);
}

#[test]
fn interrupted_publication_can_be_rolled_back_but_a_later_external_edit_is_preserved() {
    let fixture = Fixture::new();
    let mut plan = plan(&fixture.0, &fixture.0.join("Db")).unwrap();
    let directory = fixture.0.join(JOURNALS).join("test");
    fs::create_dir_all(&directory).unwrap();
    for (index, bytes) in plan.originals.iter().enumerate() {
        let source = bytes.clone().unwrap_or_else(|| {
            fs::read(fixture.0.join(&plan.journal.files[index].source)).unwrap()
        });
        fs::write(directory.join(format!("{index}.backup")), source).unwrap();
    }
    fs::write(fixture.0.join("Db/Db.json"), &plan.updated).unwrap();
    rollback(&fixture.0, &directory, &mut plan.journal).unwrap();
    assert_eq!(
        fs::read(fixture.0.join("Db/Db.json")).unwrap(),
        plan.originals[0].as_ref().unwrap().clone()
    );
    fs::write(fixture.0.join("Db/Db.json"), b"external edit").unwrap();
    assert!(rollback(&fixture.0, &directory, &mut plan.journal).is_err());
    assert_eq!(
        fs::read(fixture.0.join("Db/Db.json")).unwrap(),
        b"external edit"
    );
}

#[test]
fn publication_failures_leave_the_original_or_a_complete_converted_database() {
    for nth in 1..=9 {
        let fixture = Fixture::new();
        let original = fs::read(fixture.0.join("Db/Db.json")).unwrap();
        frontmatter::inject_nth_atomic_write_failure(nth, false);
        let result = upgrade(&fixture.0);
        frontmatter::clear_atomic_write_failure();
        if result.is_err() {
            assert_eq!(
                fs::read(fixture.0.join("Db/Db.json")).unwrap(),
                original,
                "failure {nth}"
            );
        } else {
            assert_eq!(scan(&fixture.0).unwrap().pending_databases, 0);
        }
    }
}

#[test]
fn the_layout_check_does_not_read_the_notes_of_the_vault() {
    use crate::database::discovery::{discover_databases, discover_vault, test_seam};
    let fixture = Fixture::new();
    fs::write(fixture.0.join("Broken.md"), b"---\namby-id: [\n---\n\xff").unwrap();
    fs::create_dir_all(fixture.0.join("Bad")).unwrap();
    fs::write(
        fixture.0.join("Bad/Bad.json"),
        br#"{"format":"amby-database""#,
    )
    .unwrap();
    assert_eq!(
        discover_databases(&fixture.0).unwrap(),
        discover_vault(&fixture.0).unwrap().databases
    );
    test_seam::DISCOVER_VAULT_CALLS.with(|calls| calls.set(0));
    assert_eq!(scan(&fixture.0).unwrap().pending_databases, 1);
    test_seam::DISCOVER_VAULT_CALLS.with(|calls| assert_eq!(calls.get(), 0));
}

/// The fixture of the database benchmarks (`scripts/generate-database-fixture.mjs`) must be what
/// the app writes today: nothing for the layout conversion, and every value read from its note.
/// A few rows are enough, so the script's writer is called directly (its CLI starts at 10,000).
#[test]
fn the_benchmark_fixture_has_the_current_layout_and_its_values_are_read() {
    use crate::database::discovery::discover_databases;
    use crate::database::projection::rebuild_database_projection;

    let script =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../scripts/generate-database-fixture.mjs");
    // Rows 1 to 3; only the first one fills the nine "Text" properties.
    for (properties, expected_values) in [(20, 20 + 11 + 11), (60, 60 + 51 + 51)] {
        let root = std::env::temp_dir().join(format!("amby-db-fixture-{}", ulid::Ulid::generate()));
        let output = std::process::Command::new("node")
            .args(["--input-type=module", "-e"])
            .arg(
                "const [script, output, count] = process.argv.slice(1);\
                 const { pathToFileURL } = await import('node:url');\
                 const { writeDatabaseFixture } = await import(pathToFileURL(script));\
                 await writeDatabaseFixture({ output, size: 3, propertyCount: Number(count) });",
            )
            .arg(&script)
            .arg(&root)
            .arg(properties.to_string())
            .output()
            .expect("node runs the fixture script");
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let root = Fixture(root.canonicalize().unwrap());

        assert_eq!(scan(&root.0).unwrap().pending_databases, 0);
        assert_eq!(discover_databases(&root.0).unwrap().len(), 1);
        let manifest =
            parse_manifest(&fs::read(root.0.join("Characters/Characters.json")).unwrap())
                .unwrap()
                .value;
        assert_eq!(manifest.views.len(), 4);
        assert!(!root.0.join("Characters/.ambd").exists());

        let connection = crate::index::open_connection(&root.0).unwrap();
        crate::index::sync_vault(&connection, &root.0).unwrap();
        rebuild_database_projection(&connection, &root.0).unwrap();
        let values: i64 = connection
            .query_row("SELECT COUNT(*) FROM db_values", [], |row| row.get(0))
            .unwrap();
        assert_eq!(values, expected_values, "{properties} properties");
    }
}

#[test]
fn a_manifest_changed_at_the_write_is_kept_and_the_upgrade_can_run_again() {
    let fixture = Fixture::new();
    let vault = fixture.0.clone();
    let path = vault.join("Db/Db.json");
    let mut changed: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    changed["name"] = json!("Renamed meanwhile");
    let changed = serde_json::to_vec(&changed).unwrap();
    let (target, bytes) = (path.clone(), changed.clone());
    crate::atomic_fs::before_replacing(&path, move || fs::write(target, bytes).unwrap());
    let result = upgrade(&vault);
    assert_eq!(fs::read(&path).unwrap(), changed);
    assert!(result.is_err());
    assert!(!vault
        .join("Db/assets/01J00000000000000000000002/a.png")
        .exists());
    assert_eq!(upgrade(&vault).unwrap().pending_databases, 0);
    let manifest = parse_manifest(&fs::read(&path).unwrap()).unwrap().value;
    assert_eq!(manifest.name, "Renamed meanwhile");
}

#[test]
fn the_manifest_is_written_under_the_text_lock() {
    let fixture = Fixture::new();
    let path = fixture.0.join("Db/Db.json");
    let free = std::rc::Rc::new(std::cell::Cell::new(None));
    let (seen, vault) = (free.clone(), fixture.0.clone());
    crate::atomic_fs::before_replacing(&path, move || {
        seen.set(Some(
            crate::paths::try_lock_text_write(&vault).unwrap().is_some(),
        ));
    });
    upgrade(&fixture.0).unwrap();
    assert_eq!(free.get(), Some(false));
}

/// A conversion that published the new manifest and stopped: its journal is still in progress.
fn interrupted(fixture: &Fixture) -> (Plan, PathBuf) {
    let plan = plan(&fixture.0, &fixture.0.join("Db")).unwrap();
    let directory = fixture.0.join(JOURNALS).join("test");
    fs::create_dir_all(&directory).unwrap();
    for (index, bytes) in plan.originals.iter().enumerate() {
        let source = bytes.clone().unwrap_or_else(|| {
            fs::read(fixture.0.join(&plan.journal.files[index].source)).unwrap()
        });
        fs::write(directory.join(format!("{index}.backup")), source).unwrap();
    }
    save_journal(&directory, &plan.journal).unwrap();
    fs::write(fixture.0.join("Db/Db.json"), &plan.updated).unwrap();
    (plan, directory)
}

type Seen = std::rc::Rc<std::cell::Cell<Option<bool>>>;

/// Records in `seen` whether the text lock was free when `path` was about to be replaced.
fn watch_lock(vault: PathBuf, path: &Path, seen: Seen) {
    crate::atomic_fs::before_replacing(path, move || {
        seen.set(Some(
            crate::paths::try_lock_text_write(&vault).unwrap().is_some(),
        ));
    });
}

#[test]
fn an_interrupted_conversion_is_rolled_back_under_the_text_lock() {
    let fixture = Fixture::new();
    interrupted(&fixture);
    let seen = Seen::default();
    watch_lock(
        fixture.0.clone(),
        &fixture.0.join("Db/Db.json"),
        seen.clone(),
    );
    upgrade(&fixture.0).unwrap();
    assert_eq!(seen.get(), Some(false));
}

#[test]
fn a_failed_conversion_is_rolled_back_under_the_text_lock() {
    let fixture = Fixture::new();
    let path = fixture.0.join("Db/Db.json");
    let original = fs::read(&path).unwrap();
    let template = fixture
        .0
        .join("Db/.ambd/templates/01J00000000000000000000001.json");
    let seen = Seen::default();
    let (vault, target, rearmed) = (fixture.0.clone(), path.clone(), seen.clone());
    crate::atomic_fs::before_replacing(&path, move || {
        // The conversion fails after the manifest, and its rollback writes the manifest again.
        fs::remove_file(template).unwrap();
        watch_lock(vault, &target, rearmed);
    });
    assert!(upgrade(&fixture.0).is_err());
    assert_eq!(seen.get(), Some(false));
    assert_eq!(fs::read(&path).unwrap(), original);
}

#[test]
fn a_manifest_changed_during_a_rollback_is_kept() {
    let fixture = Fixture::new();
    let (mut plan, directory) = interrupted(&fixture);
    let path = fixture.0.join("Db/Db.json");
    let target = path.clone();
    crate::atomic_fs::before_replacing(&path, move || fs::write(target, b"outside").unwrap());
    let result = rollback(&fixture.0, &directory, &mut plan.journal);
    assert_eq!(fs::read(&path).unwrap(), b"outside");
    assert!(result.is_err());
}
