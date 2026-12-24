use super::*;
use serde_json::json;
use std::time::{SystemTime, UNIX_EPOCH};

const OUTER_ID: &str = "01J00000000000000000000000";
const INNER_ID: &str = "01J00000000000000000000001";
const FIRST_NOTE_ID: &str = "01J00000000000000000000002";
const SECOND_NOTE_ID: &str = "01J00000000000000000000003";

fn temp_vault(name: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let path = std::env::temp_dir().join(format!("amby-discovery-{name}-{nanos}"));
    fs::create_dir_all(&path).unwrap();
    path
}

fn write_manifest(root: &Path, id: &str, name: &str) {
    fs::create_dir_all(root).unwrap();
    fs::write(
        root.join(DATABASE_MANIFEST),
        serde_json::to_vec_pretty(&json!({
            "format": "amby-database",
            "formatVersion": 1,
            "databaseId": id,
            "name": name,
            "locked": false,
            "membership": {"kind": "filesystem-descendants", "recursive": true},
            "properties": [],
            "viewOrder": [],
            "defaultViewId": null,
            "templateOrder": [],
            "defaultTemplateId": null
        }))
        .unwrap(),
    )
    .unwrap();
}

fn write_note(path: &Path, id: &str, title: &str) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).unwrap();
    }
    fs::write(path, format!("---\namby-id: {id}\n---\n# {title}\n")).unwrap();
}

fn note<'a>(result: &'a DiscoveryResult, path: &str) -> &'a DiscoveredNote {
    result
        .notes
        .iter()
        .find(|note| note.relative_path == path)
        .unwrap()
}

fn has_code(result: &DiscoveryResult, code: DiagnosticCode) -> bool {
    result
        .diagnostics
        .iter()
        .any(|diagnostic| diagnostic.code == code)
}

#[test]
fn discovers_attached_and_standalone_ownership_and_categories() {
    let vault = temp_vault("ownership");
    let attached = vault.join("Characters");
    let standalone = vault.join("Tasks");
    write_manifest(&attached, OUTER_ID, "Characters");
    write_manifest(&standalone, INNER_ID, "Tasks");
    write_note(
        &attached.join("Characters.md"),
        FIRST_NOTE_ID,
        "Database page",
    );
    write_note(&attached.join("Alice.md"), SECOND_NOTE_ID, "Alice");
    write_note(&attached.join("Category/Bob.md"), OUTER_ID, "Bob");
    write_note(&standalone.join("Task.md"), FIRST_NOTE_ID, "Task");

    let result = discover_vault(&vault).unwrap();
    assert_eq!(result.databases.len(), 2);
    assert_eq!(result.databases[0].kind, ContainerKind::Attached);
    assert_eq!(result.databases[1].kind, ContainerKind::Standalone);
    assert_eq!(
        note(&result, "Characters/Characters.md").owner_database_id,
        None
    );
    assert_eq!(
        note(&result, "Characters/Alice.md")
            .owner_database_id
            .as_deref(),
        Some(OUTER_ID)
    );
    assert_eq!(
        note(&result, "Characters/Category/Bob.md").category_path,
        vec!["Category"]
    );
    assert_eq!(
        note(&result, "Tasks/Task.md").owner_database_id.as_deref(),
        Some(INNER_ID)
    );
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn nearest_nested_database_owns_subtree_but_attached_main_stays_outer() {
    let vault = temp_vault("nested");
    let outer = vault.join("Outer");
    let inner = outer.join("Inner");
    write_manifest(&outer, OUTER_ID, "Outer");
    write_manifest(&inner, INNER_ID, "Inner");
    write_note(&inner.join("Inner.md"), FIRST_NOTE_ID, "Inner database");
    write_note(&inner.join("Child.md"), SECOND_NOTE_ID, "Child");

    let result = discover_vault(&vault).unwrap();
    assert_eq!(
        note(&result, "Outer/Inner/Inner.md")
            .owner_database_id
            .as_deref(),
        Some(OUTER_ID)
    );
    assert_eq!(
        note(&result, "Outer/Inner/Child.md")
            .owner_database_id
            .as_deref(),
        Some(INNER_ID)
    );
    assert_eq!(
        note(&result, "Outer/Inner/Child.md")
            .parent_note_id
            .as_deref(),
        Some(FIRST_NOTE_ID)
    );
    assert_eq!(note(&result, "Outer/Inner/Child.md").depth, 1);
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn confirms_w3_story_attached_inner_database_inside_stories_outer_database() {
    let vault = temp_vault("w3-workshop");
    let stories = vault.join("Истории");
    let story = stories.join("Моя история");
    let stories_id = "01J00000000000000000000010";
    let story_id = "01J00000000000000000000011";
    let story_card_id = "01J00000000000000000000012";
    let chapter1_id = "01J00000000000000000000013";
    let chapter2_id = "01J00000000000000000000014";

    write_manifest(&stories, stories_id, "Истории");
    write_manifest(&story, story_id, "Моя история");
    write_note(
        &story.join("Моя история.md"),
        story_card_id,
        "Карточка истории",
    );
    write_note(&story.join("Глава 1.md"), chapter1_id, "Глава 1");
    write_note(&story.join("Глава 2.md"), chapter2_id, "Глава 2");

    let result = discover_vault(&vault).unwrap();
    assert_eq!(result.databases.len(), 2);

    let story_card = note(&result, "Истории/Моя история/Моя история.md");
    let chapter1 = note(&result, "Истории/Моя история/Глава 1.md");
    let chapter2 = note(&result, "Истории/Моя история/Глава 2.md");

    // Main file is a row in outer database "Истории"
    assert_eq!(story_card.owner_database_id.as_deref(), Some(stories_id));
    assert_eq!(story_card.owner_container_path.as_deref(), Some("Истории"));

    // Other notes in folder are rows in inner database "Моя история", not outer
    assert_eq!(chapter1.owner_database_id.as_deref(), Some(story_id));
    assert_eq!(
        chapter1.owner_container_path.as_deref(),
        Some("Истории/Моя история")
    );
    assert_eq!(chapter2.owner_database_id.as_deref(), Some(story_id));
    assert_eq!(
        chapter2.owner_container_path.as_deref(),
        Some("Истории/Моя история")
    );

    // Chapters are NOT in outer database
    let outer_members = result
        .notes
        .iter()
        .filter(|n| n.owner_database_id.as_deref() == Some(stories_id))
        .map(|n| n.relative_path.as_str())
        .collect::<Vec<_>>();
    assert_eq!(outer_members, vec!["Истории/Моя история/Моя история.md"]);

    // Story card is NOT in inner database
    let inner_members = result
        .notes
        .iter()
        .filter(|n| n.owner_database_id.as_deref() == Some(story_id))
        .map(|n| n.relative_path.as_str())
        .collect::<Vec<_>>();
    assert_eq!(
        inner_members,
        vec![
            "Истории/Моя история/Глава 1.md",
            "Истории/Моя история/Глава 2.md"
        ]
    );

    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn corrupt_nested_manifest_is_a_hard_boundary() {
    let vault = temp_vault("broken-nested");
    let outer = vault.join("Outer");
    let inner = outer.join("Inner");
    write_manifest(&outer, OUTER_ID, "Outer");
    fs::create_dir_all(&inner).unwrap();
    fs::write(inner.join(DATABASE_MANIFEST), b"{not-json").unwrap();
    write_note(&inner.join("Child.md"), FIRST_NOTE_ID, "Child");

    let result = discover_vault(&vault).unwrap();
    assert_eq!(result.databases.len(), 1);
    assert_eq!(
        note(&result, "Outer/Inner/Child.md").owner_database_id,
        None
    );
    assert!(has_code(&result, DiagnosticCode::BrokenManifest));
    assert!(has_code(&result, DiagnosticCode::NestedBoundary));
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn duplicate_ids_titles_and_excluded_service_directories_are_visible() {
    let vault = temp_vault("diagnostics");
    write_manifest(&vault.join("One"), OUTER_ID, "Same");
    write_manifest(&vault.join("Two"), OUTER_ID, "Same");
    write_note(&vault.join("One/A.md"), FIRST_NOTE_ID, "Same note");
    write_note(&vault.join("One/B.md"), FIRST_NOTE_ID, "Same note");
    for directory in [".amby", ".obsidian", ".git", ".trash", "assets", ".ambd"] {
        let hidden = vault.join(directory).join("Hidden.md");
        if let Some(parent) = hidden.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(hidden, "# Hidden").unwrap();
    }

    let result = discover_vault(&vault).unwrap();
    assert_eq!(
        result
            .notes
            .iter()
            .filter(|note| note.relative_path.contains("Hidden"))
            .count(),
        0
    );
    assert!(has_code(&result, DiagnosticCode::DuplicateDatabaseId));
    assert!(has_code(&result, DiagnosticCode::DuplicateDatabaseTitle));
    assert!(has_code(&result, DiagnosticCode::DuplicateNoteId));
    assert!(has_code(&result, DiagnosticCode::DuplicateNoteTitle));
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn orphan_record_shard_and_missing_view_are_diagnosed() {
    let vault = temp_vault("shards");
    let database = vault.join("Database");
    write_manifest(&database, OUTER_ID, "Database");
    write_note(&database.join("Known.md"), FIRST_NOTE_ID, "Known");
    let records = database.join(".ambd/records");
    fs::create_dir_all(&records).unwrap();
    fs::write(
        records.join(format!("{SECOND_NOTE_ID}.json")),
        serde_json::to_vec_pretty(&json!({
            "format": "amby-database-record",
            "formatVersion": 1,
            "databaseId": OUTER_ID,
            "noteId": SECOND_NOTE_ID,
            "values": {}
        }))
        .unwrap(),
    )
    .unwrap();
    let manifest_path = database.join(DATABASE_MANIFEST);
    let mut manifest =
        serde_json::from_slice::<serde_json::Value>(&fs::read(&manifest_path).unwrap()).unwrap();
    manifest["viewOrder"] = json!([INNER_ID]);
    fs::write(
        &manifest_path,
        serde_json::to_vec_pretty(&manifest).unwrap(),
    )
    .unwrap();

    let result = discover_vault(&vault).unwrap();
    assert!(has_code(&result, DiagnosticCode::OrphanShard));
    assert!(has_code(&result, DiagnosticCode::MissingShard));
    fs::remove_dir_all(vault).unwrap();
}

#[cfg(unix)]
#[test]
fn symlink_escape_is_diagnosed_without_following_the_link() {
    use std::os::unix::fs::symlink;

    let vault = temp_vault("symlink");
    let outside = temp_vault("symlink-outside");
    write_manifest(&vault.join("Database"), OUTER_ID, "Database");
    write_note(&outside.join("Secret.md"), FIRST_NOTE_ID, "Secret");
    symlink(&outside, vault.join("Database/.ambd")).unwrap();
    let result = discover_vault(&vault).unwrap();
    assert!(has_code(&result, DiagnosticCode::SymlinkEscape));
    assert!(result
        .notes
        .iter()
        .all(|note| !note.relative_path.contains("Secret")));
    fs::remove_dir_all(vault).unwrap();
    fs::remove_dir_all(outside).unwrap();
}

#[test]
fn named_manifest_database_is_discovered_and_preferred_over_legacy() {
    let vault = temp_vault("named-manifest");
    let db_dir = vault.join("Projects");
    fs::create_dir_all(&db_dir).unwrap();

    // 1. Named manifest
    let manifest = json!({
        "format": "amby-database",
        "formatVersion": 1,
        "databaseId": OUTER_ID,
        "name": "Projects",
        "locked": false,
        "membership": {"kind": "filesystem-descendants", "recursive": true},
        "properties": [],
        "viewOrder": [],
        "defaultViewId": null,
        "templateOrder": [],
        "defaultTemplateId": null,
    });
    fs::write(
        db_dir.join("Projects.json"),
        serde_json::to_vec_pretty(&manifest).unwrap(),
    )
    .unwrap();

    // 2. An unrelated JSON file in another folder
    let config_dir = vault.join("Config");
    fs::create_dir_all(&config_dir).unwrap();
    fs::write(config_dir.join("Config.json"), b"{\"unrelated\": true}").unwrap();

    let result = discover_vault(&vault).unwrap();
    assert_eq!(result.databases.len(), 1);
    let db = &result.databases[0];
    assert_eq!(db.database_id, OUTER_ID);
    assert_eq!(db.name, "Projects");
    assert_eq!(
        db.manifest_path,
        vault.canonicalize().unwrap().join("Projects/Projects.json")
    );
    assert!(result.diagnostics.is_empty());

    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn parallel_reads_keep_serial_order_and_diagnostics_across_chunks() {
    let vault = temp_vault("parallel");
    let good = vault.join("Good.md");
    let hidden = vault.join(".Hidden.md");
    let bad_id = vault.join("Invalid.md");
    let broken = vault.join("Broken.md");
    write_note(&good, FIRST_NOTE_ID, "First");
    write_note(&hidden, FIRST_NOTE_ID, "Same ID");
    write_note(&bad_id, "invalid", "Invalid");
    fs::write(&broken, [0xff]).unwrap();
    let mut paths = vec![good; 1025];
    paths[255] = bad_id;
    paths[256] = hidden;
    paths[512] = broken;
    paths[1024] = vault.join("Gone.md");
    let scan = |workers| {
        let mut candidates = Vec::new();
        let mut diagnostics = Vec::new();
        let mut batch = paths.clone();
        read_note_batch(
            &vault,
            &mut batch,
            workers,
            &HashMap::new(),
            &mut candidates,
            &mut diagnostics,
        )
        .unwrap();
        assert!(batch.is_empty());
        (candidates, diagnostics)
    };
    let (notes, warnings) = scan(4);
    assert_eq!(notes.len(), 1023);
    assert_eq!(notes[256].relative_path, ".Hidden.md");
    assert_eq!(notes[256].note_id.as_deref(), Some(FIRST_NOTE_ID));
    assert_eq!(
        warnings.iter().map(|d| d.code).collect::<Vec<_>>(),
        [
            DiagnosticCode::InvalidNoteId,
            DiagnosticCode::BrokenNote,
            DiagnosticCode::BrokenNote
        ]
    );
    assert_eq!((notes, warnings), scan(1));
    fs::remove_dir_all(vault).unwrap();
}

#[cfg(unix)]
#[test]
fn a_queued_note_replaced_by_a_symlink_is_not_read() {
    let vault = temp_vault("queued-symlink");
    let outside = temp_vault("queued-outside");
    let file = outside.join("Outside.md");
    write_note(&file, FIRST_NOTE_ID, "Outside");
    let queued = vault.join("Queued.md");
    std::os::unix::fs::symlink(file, &queued).unwrap();
    let (notes, diagnostics) = read_candidates(&vault, &mut [queued], &HashMap::new());
    assert!(notes.is_empty());
    assert_eq!(diagnostics[0].code, DiagnosticCode::SymlinkEscape);
    fs::remove_dir_all(vault).unwrap();
    fs::remove_dir_all(outside).unwrap();
}

/// Indexes the vault, then compares discovery from the index with a full read.
fn assert_index_changes_nothing(vault: &Path, conn: &rusqlite::Connection) -> DiscoveryResult {
    let indexed = crate::index::indexed_notes(conn).unwrap();
    let full = discover_vault(vault).unwrap();
    assert_eq!(discover_indexed_vault(vault, &indexed).unwrap(), full);
    full
}

#[test]
fn discovery_from_the_index_equals_a_full_read_whatever_happened_to_the_notes() {
    let vault = temp_vault("indexed");
    let id = |index: usize| format!("01J000000000000000000001{index:02}");
    write_manifest(&vault.join("Outer"), OUTER_ID, "Outer");
    write_manifest(&vault.join("Outer/Inner"), INNER_ID, "Inner");
    for index in 0..12 {
        let folder = ["Outer", "Outer/Inner", "Outer/Row 1", "Loose"][index % 4];
        let path = vault.join(folder).join(format!("Row {index}.md"));
        write_note(&path, &id(index), &format!("Heading {index}"));
    }
    write_note(&vault.join("Outer/Same A.md"), FIRST_NOTE_ID, "Same");
    write_note(&vault.join("Outer/Same B.md"), FIRST_NOTE_ID, "Same");
    let text = |name: &str, content: &[u8]| fs::write(vault.join(name), content).unwrap();
    text(
        "Outer/Titled.md",
        format!("---\namby-id: {}\ntitle: Named\n---\n# Other\n", id(20)).as_bytes(),
    );
    text("Outer/Malformed.md", b"---\n: [\n---\ntext\n");
    text("Outer/Bad id.md", b"---\namby-id: not-an-id\n---\ntext\n");
    text("Outer/Bytes.md", &[0xff, 0xfe]);
    let conn = crate::index::open_connection(&vault).unwrap();
    crate::index::sync_vault(&conn, &vault).unwrap();
    let before = assert_index_changes_nothing(&vault, &conn);
    assert!(has_code(&before, DiagnosticCode::InvalidNoteId));
    assert!(has_code(&before, DiagnosticCode::DuplicateNoteId));
    assert!(has_code(&before, DiagnosticCode::BrokenNote));

    // The files move on, the index does not.
    write_note(
        &vault.join("Outer/Row 0.md"),
        SECOND_NOTE_ID,
        "A new longer heading",
    );
    fs::rename(vault.join("Loose/Row 3.md"), vault.join("Outer/Row 3.md")).unwrap();
    fs::remove_file(vault.join("Outer/Row 4.md")).unwrap();
    fs::remove_file(vault.join("Outer/Same A.md")).unwrap();
    write_note(&vault.join("Outer/Fresh.md"), &id(30), "Fresh");
    let after = assert_index_changes_nothing(&vault, &conn);
    assert_eq!(
        note(&after, "Outer/Row 0.md").note_id.as_deref(),
        Some(SECOND_NOTE_ID)
    );
    drop(conn);
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn an_unchanged_note_is_not_read_again() {
    let vault = temp_vault("not-read");
    write_note(&vault.join("A.md"), FIRST_NOTE_ID, "Heading");
    let conn = crate::index::open_connection(&vault).unwrap();
    crate::index::sync_vault(&conn, &vault).unwrap();
    // A title that only the index knows shows where it was taken from.
    conn.execute("UPDATE notes SET title = 'From the index'", [])
        .unwrap();
    let title = || {
        let indexed = crate::index::indexed_notes(&conn).unwrap();
        let found = discover_indexed_vault(&vault, &indexed).unwrap();
        note(&found, "A.md").title.clone()
    };
    assert_eq!(title(), "From the index");
    // Written under older rules, the index is not trusted.
    conn.execute(
        "UPDATE index_metadata SET value = '3' WHERE key = 'identity_version'",
        [],
    )
    .unwrap();
    assert_ne!(title(), "From the index");
    drop(conn);
    fs::remove_dir_all(vault).unwrap();
}

/// What `list_databases` answers from a discovery, as the window receives it.
fn listed(discovery: DiscoveryResult) -> serde_json::Value {
    let conn = rusqlite::Connection::open_in_memory().unwrap();
    let summaries = crate::database::summary::list_database_summaries(&conn, discovery);
    serde_json::to_value(summaries).unwrap()
}

fn assert_listing_equals_a_full_read(vault: &Path) -> serde_json::Value {
    let full = listed(discover_vault(vault).unwrap());
    assert_eq!(listed(discover_database_listing(vault).unwrap()), full);
    full
}

#[test]
fn the_database_listing_equals_a_full_read() {
    let vault = temp_vault("listing");
    let id = |index: usize| format!("01J000000000000000000001{index:02}");
    write_manifest(&vault.join("Outer"), OUTER_ID, "Outer");
    write_manifest(&vault.join("Outer/Inner"), INNER_ID, "Inner");
    write_manifest(&vault.join("Outer copy"), OUTER_ID, "Outer");
    write_manifest(&vault.join("Zed/Late"), &id(90), "Late");
    fs::create_dir_all(vault.join("Outer/Broken")).unwrap();
    fs::write(vault.join("Outer/Broken/ambd.json"), b"{").unwrap();
    let note = |path: &str, note_id: &str, title: &str| {
        write_note(&vault.join(path), note_id, title);
    };
    let text = |path: &str, content: &[u8]| {
        let path = vault.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
    };
    note("Outer/Outer.md", &id(0), "Outer");
    note("Outer/Inner/Inner.md", &id(1), "Inner");
    note("Outer/Inner/Deep/Row.md", &id(2), "Row");
    note("Outer/Same A.md", FIRST_NOTE_ID, "Same");
    note("Outer/Same B.md", FIRST_NOTE_ID, "Same");
    note("Outer copy/Same (conflict).md", FIRST_NOTE_ID, "Same");
    note("Zed/Late/Row.md", "not-an-id", "Row");
    note("Outer/Broken/Behind.md", &id(3), "Behind");
    note("Loose/Same A.md", FIRST_NOTE_ID, "Same");
    note("Outer other/Bad.md", "not-an-id", "Bad");
    text("Outer/No id.md", b"text\n");
    text("Outer/Malformed.md", b"---\n: [\n---\ntext\n");
    text("Outer/Bytes.md", &[0xff, 0xfe]);
    text("Outer/Metadata.md", &[0xff]);
    text("Outer/.hidden/Bytes.md", &[0xff]);
    text("Loose/Bytes.md", &[0xff]);
    text("Bytes.md", &[0xff]);
    #[cfg(unix)]
    {
        use std::os::unix::fs::{symlink, PermissionsExt};
        symlink("/etc/hosts", vault.join("Outer/Away.md")).unwrap();
        symlink("/etc/hosts", vault.join("Loose/Away.md")).unwrap();
        note("Outer/Closed.md", &id(4), "Closed");
        fs::set_permissions(
            vault.join("Outer/Closed.md"),
            fs::Permissions::from_mode(0o000),
        )
        .unwrap();
    }
    let listing = assert_listing_equals_a_full_read(&vault).to_string();
    for code in [
        "BrokenNote",
        "InvalidNoteId",
        "DuplicateNoteId",
        "DuplicateNoteTitle",
        "NestedBoundary",
    ] {
        assert!(listing.contains(code), "{code}");
    }

    // Renamed, removed and new files between two listings.
    fs::rename(vault.join("Loose/Same A.md"), vault.join("Outer/Moved.md")).unwrap();
    fs::remove_file(vault.join("Outer/Bytes.md")).unwrap();
    note("Outer/Inner/New.md", "not-an-id", "New");
    assert_listing_equals_a_full_read(&vault);
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn the_listing_of_a_database_at_the_vault_root_equals_a_full_read() {
    let vault = temp_vault("listing-root");
    write_manifest(&vault, OUTER_ID, "Root");
    write_manifest(&vault.join("Copy"), OUTER_ID, "Copy");
    write_note(&vault.join("A.md"), FIRST_NOTE_ID, "A");
    write_note(&vault.join("Copy/B.md"), FIRST_NOTE_ID, "B");
    let listing = assert_listing_equals_a_full_read(&vault).to_string();
    assert!(listing.contains("DuplicateNoteId"));
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn the_database_listing_does_not_read_notes_outside_databases() {
    let vault = temp_vault("listing-not-read");
    write_manifest(&vault.join("Db"), OUTER_ID, "Db");
    fs::write(vault.join("Db/Inside.md"), [0xff]).unwrap();
    fs::create_dir_all(vault.join("Loose")).unwrap();
    fs::write(vault.join("Loose/Outside.md"), [0xff]).unwrap();
    // A note that is read and is not text shows up as a diagnostic.
    let found = discover_database_listing(&vault).unwrap();
    assert_eq!(
        found
            .diagnostics
            .iter()
            .map(|diagnostic| diagnostic.path.as_str())
            .collect::<Vec<_>>(),
        ["Db/Inside.md"]
    );
    fs::remove_dir_all(vault).unwrap();
}

/// The parent and the depth of a note, looked up folder by folder for each note on its own.
fn parent_by_walking(
    note: &DiscoveredNote,
    notes: &[DiscoveredNote],
    root: Option<&Path>,
) -> Option<PathBuf> {
    let mut folder = note.path.parent()?.to_path_buf();
    while root.is_none_or(|root| folder.starts_with(root)) {
        let main = folder.join(format!("{}.md", folder.file_name()?.to_string_lossy()));
        if main != note.path && notes.iter().any(|other| other.path == main) {
            return Some(main);
        }
        if root == Some(folder.as_path()) {
            break;
        }
        folder = folder.parent()?.to_path_buf();
    }
    None
}

#[test]
fn every_note_gets_the_parent_and_depth_of_its_folders() {
    let vault = temp_vault("parents");
    write_manifest(&vault.join("A/Outer"), OUTER_ID, "Outer");
    write_manifest(&vault.join("A/Outer/Inner"), INNER_ID, "Inner");
    write_manifest(
        &vault.join("A/Outer/Bare/Late"),
        "01J00000000000000000000190",
        "Late",
    );
    let paths = [
        "Top.md",
        "A/A.md",
        "A/Loose.md",
        "A/B/Plain.md",
        "A/B/C/C.md",
        "A/B/C/Row.md",
        "A/B/C/D/D.md",
        "A/B/C/D/E/Deep.md",
        "A/Outer/Outer.md",
        "A/Outer/Row.md",
        "A/Outer/Group/Group.md",
        "A/Outer/Group/In group.md",
        "A/Outer/Group/Sub/Far.md",
        "A/Outer/Inner/Inner.md",
        "A/Outer/Inner/Row.md",
        "A/Outer/Inner/X/X.md",
        "A/Outer/Inner/X/Y/Row.md",
        "A/Outer/Bare/Late/Row.md",
        "v1.5/v1.5.md",
        "v1.5/Note.md",
        "Имя/Имя.md",
        "Имя/Строка.md",
        "Case/case.md",
        "Case/Row.md",
    ];
    for (index, path) in paths.iter().enumerate() {
        write_note(
            &vault.join(path),
            &format!("01J000000000000000000003{index:02}"),
            path,
        );
    }
    let vault = vault.canonicalize().unwrap();
    let notes = discover_vault(&vault).unwrap().notes;
    assert_eq!(notes.len(), paths.len());
    let by_path = |path: &Path| notes.iter().find(|note| note.path == path).unwrap();
    let mut nested = 0;
    for note in &notes {
        let root = note
            .owner_container_path
            .as_ref()
            .map(|root| vault.join(root));
        let parent = parent_by_walking(note, &notes, root.as_deref());
        let mut depth = 0;
        let mut above = parent.clone();
        while let Some(path) = above {
            depth += 1;
            above = parent_by_walking(by_path(&path), &notes, None);
        }
        nested = nested.max(depth);
        let parent_id = parent.and_then(|path| by_path(&path).note_id.clone());
        assert_eq!(
            (&note.parent_note_id, note.depth),
            (&parent_id, depth),
            "{}",
            note.relative_path
        );
    }
    assert!(nested >= 3);
    let owner = |path: &str| by_path(&vault.join(path)).owner_database_id.clone();
    assert_eq!(owner("A/Outer/Inner/Inner.md").as_deref(), Some(OUTER_ID));
    assert_eq!(owner("A/Outer/Inner/X/Y/Row.md").as_deref(), Some(INNER_ID));
    assert_eq!(owner("A/Outer/Row.md").as_deref(), Some(OUTER_ID));
    assert_eq!(owner("A/B/C/Row.md"), None);
    fs::remove_dir_all(vault).unwrap();
}
