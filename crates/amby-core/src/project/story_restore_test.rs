//! A story whose `amby-story.json` is gone: what the preview finds, when it refuses, and that the
//! rebuild writes one new file and nothing else.

use std::fs;
use std::path::PathBuf;

use serde_json::{json, Value};

use super::create_test::{story, workshop, Fixture};
use super::index::load_catalog;
use super::model::{
    ProjectError, RestoreStoryFileRequest, StoryRestorePreview, StoryRestoreSource,
    UpdateTextLevelsRequest,
};
use super::settings::update_text_levels;
use super::story_restore::{preview, restore};
use super::text_test::Text;

const FOLDER: &str = "Saga/Истории/Глава 1";
const FILE: &str = "Saga/Истории/Глава 1/amby-story.json";

fn path(text: &Text, relative: &str) -> PathBuf {
    text.fixture.vault.join(relative)
}

/// Loses only the settings file and returns what it held.
fn lose(text: &Text) -> Vec<u8> {
    let bytes = fs::read(path(text, FILE)).unwrap();
    fs::remove_file(path(text, FILE)).unwrap();
    bytes
}

fn forget_history(text: &Text) {
    fs::remove_dir_all(path(text, ".amby/history")).ok();
}

fn look(text: &Text) -> StoryRestorePreview {
    preview(&text.fixture.env(), &text.connection, FOLDER).unwrap()
}

fn request(revision: &str) -> RestoreStoryFileRequest {
    RestoreStoryFileRequest {
        expected_generation: 1,
        folder_path: FOLDER.to_owned(),
        expected_revision: revision.to_owned(),
    }
}

fn blocked(text: &Text) -> (String, Vec<String>) {
    let before = text.fixture.tree();
    let found = look(text);
    assert_eq!(found.revision, None);
    assert_eq!(found.blockers.len(), 1);
    let refused = restore(&text.fixture.env(), &text.connection, &request("any")).unwrap_err();
    assert!(
        matches!(refused, ProjectError::Failed { ref code, .. } if *code == found.blockers[0].code)
    );
    assert_eq!(text.fixture.tree(), before, "a refusal writes nothing");
    (
        found.blockers[0].code.clone(),
        found.blockers[0].paths.clone(),
    )
}

fn change_manifest(text: &Text, change: impl FnOnce(&mut Value)) {
    let file = path(text, "Saga/Истории/Глава 1/Глава 1.json");
    let mut manifest: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    change(&mut manifest);
    fs::write(file, serde_json::to_vec_pretty(&manifest).unwrap()).unwrap();
}

#[test]
fn the_database_alone_gives_back_the_file_as_it_was_created() {
    let text = Text::new();
    let book = text.page("Книга", None, 0, "a0");
    text.page("Глава", Some(&book), 2, "a0");
    let lost = lose(&text);
    forget_history(&text);
    let before = text.fixture.tree();

    let found = look(&text);
    assert_eq!(found.source, StoryRestoreSource::Database);
    assert_eq!(
        found.story_id.as_deref(),
        Some(text.created.story_id.as_str())
    );
    let names: Vec<&str> = found
        .levels
        .iter()
        .map(|level| level.name.as_str())
        .collect();
    assert_eq!(names, ["Книга", "Том", "Глава", "Страница"]);
    assert_eq!(found.formats[0].key, "manuscript");
    assert!(found.other_properties.is_empty() && found.blockers.is_empty());
    assert_eq!(text.fixture.tree(), before, "a preview writes nothing");

    let revision = found.revision.unwrap();
    let restored = restore(&text.fixture.env(), &text.connection, &request(&revision)).unwrap();
    assert!(!restored.replayed);
    assert_eq!(fs::read(path(&text, FILE)).unwrap(), lost);
    let mut after = text.fixture.tree();
    after.remove(FILE);
    assert_eq!(after, before, "only the settings file is new");

    // The same request again answers the same and writes nothing.
    let again = restore(&text.fixture.env(), &text.connection, &request(&revision)).unwrap();
    assert!(again.replayed);
    text.refresh();
    let catalog = load_catalog(&text.connection, &text.fixture.vault, 1).unwrap();
    assert_eq!(
        catalog.workshops[0].stories[0].story_id,
        text.created.story_id
    );
}

#[test]
fn a_saved_version_brings_back_icons_and_unknown_fields_with_the_levels_of_today() {
    let text = Text::new();
    let mut document: Value =
        serde_json::from_slice(&fs::read(path(&text, FILE)).unwrap()).unwrap();
    document["future"] = json!({"kept": true});
    document["text"]["levels"][0]["icon"] = json!("icon:book");
    document["text"]["levels"][0]["future"] = json!(7);
    let bytes = serde_json::to_vec_pretty(&document).unwrap();
    fs::write(path(&text, FILE), &bytes).unwrap();
    let inputs = (0..4)
        .map(|index| super::model::TextLevelUpdateInput {
            id: Some(text.level(index)),
            name: format!("Уровень {index}"),
            icon: (index == 0).then(|| "icon:book".to_owned()),
        })
        .collect();
    update_text_levels(
        &text.fixture.env(),
        Some(&text.connection),
        &UpdateTextLevelsRequest {
            expected_generation: 1,
            operation_id: "op-1".to_owned(),
            story_id: text.created.story_id.clone(),
            expected_story_revision: crate::database::format::raw_revision(&bytes),
            levels: inputs,
        },
    )
    .unwrap();
    let lost: Value = serde_json::from_slice(&lose(&text)).unwrap();

    let found = look(&text);
    assert_eq!(found.source, StoryRestoreSource::History);
    assert_eq!(found.levels[1].name, "Уровень 1");
    restore(
        &text.fixture.env(),
        &text.connection,
        &request(&found.revision.unwrap()),
    )
    .unwrap();
    let back: Value = serde_json::from_slice(&fs::read(path(&text, FILE)).unwrap()).unwrap();
    assert_eq!(back, lost);
}

#[test]
fn an_existing_file_is_never_replaced_even_when_it_is_damaged() {
    let text = Text::new();
    fs::write(path(&text, FILE), b"not json").unwrap();
    assert_eq!(blocked(&text).0, "storyFileExists");
    assert_eq!(fs::read(path(&text, FILE)).unwrap(), b"not json");
}

#[test]
fn a_card_without_the_id_and_an_id_claimed_twice_are_refused() {
    let text = Text::new();
    let lost = lose(&text);
    let id = &text.created.story_id;
    // Another note says it is this story.
    fs::write(
        path(&text, "Copy.md"),
        format!("---\namby-story-id: \"{id}\"\n---\n"),
    )
    .unwrap();
    assert_eq!(
        blocked(&text),
        ("storyIdCollision".to_owned(), vec!["Copy.md".to_owned()])
    );
    fs::write(
        path(&text, "Copy.md"),
        format!("The text amby-story-id: {id}\n"),
    )
    .unwrap();
    assert!(
        look(&text).blockers.is_empty(),
        "the words in a body claim nothing"
    );
    // A settings file with the same ID lies elsewhere.
    fs::create_dir_all(path(&text, "Backup")).unwrap();
    fs::write(path(&text, "Backup/amby-story.json"), &lost).unwrap();
    assert_eq!(blocked(&text).1, ["Backup/amby-story.json"]);
    fs::remove_file(path(&text, "Backup/amby-story.json")).unwrap();

    let card = path(&text, "Saga/Истории/Глава 1/Глава 1.md");
    let without = fs::read_to_string(&card)
        .unwrap()
        .replace("amby-story-id", "other");
    fs::write(&card, without).unwrap();
    assert_eq!(blocked(&text).0, "storyIdMissing");
}

#[test]
fn a_second_claim_in_a_header_that_is_not_yaml_is_refused() {
    let text = Text::new();
    lose(&text);
    let id = &text.created.story_id;
    let copy = path(&text, "Copy.md");
    for (case, note) in [
        (
            "quoted",
            format!("---\namby-story-id: \"{id}\"\nbad: [\n---\n"),
        ),
        (
            "single quoted",
            format!("---\namby-story-id: '{id}'\nbad: [\n---\n"),
        ),
        (
            "unquoted",
            format!("---\nbad: [\namby-story-id: {id} # copy\n---\n"),
        ),
        (
            "CRLF",
            format!("---\r\namby-story-id: {id}\r\nbad: [\r\n---\r\n"),
        ),
        (
            "BOM",
            format!("\u{feff}---\namby-story-id: \"{id}\"\nbad: [\n---\n"),
        ),
        (
            "BOM and CRLF",
            format!("\u{feff}---\r\namby-story-id: \"{id}\"\r\nbad: [\r\n---\r\n"),
        ),
        ("open quote", format!("---\namby-story-id: \"{id}\n---\n")),
        (
            "key twice",
            format!("---\namby-story-id: {id}\namby-story-id: other\n---\n"),
        ),
        ("not closed", format!("---\namby-story-id: {id}\n")),
    ] {
        fs::write(&copy, note).unwrap();
        assert_eq!(
            blocked(&text),
            ("storyIdCollision".to_owned(), vec!["Copy.md".to_owned()]),
            "{case}"
        );
    }
}

#[test]
fn a_broken_header_without_this_id_claims_nothing() {
    let text = Text::new();
    lose(&text);
    let id = &text.created.story_id;
    let copy = path(&text, "Copy.md");
    for (case, note) in [
        ("no line", "---\nbad: [\n---\n".to_owned()),
        (
            "another ID",
            format!("---\namby-story-id: {id}X\nbad: [\n---\n"),
        ),
        (
            "nested",
            format!("---\nold:\n  amby-story-id: {id}\nbad: [\n---\n"),
        ),
        (
            "comment",
            format!("---\n# amby-story-id: {id}\nbad: [\n---\n"),
        ),
        ("body", format!("---\nbad: [\n---\namby-story-id: {id}\n")),
    ] {
        fs::write(&copy, note).unwrap();
        assert!(look(&text).blockers.is_empty(), "{case}");
    }
}

/// A note that cannot be read may be the second claim, so nothing is offered.
#[cfg(unix)]
#[test]
fn a_note_that_cannot_be_read_stops_the_preview() {
    use std::os::unix::fs::PermissionsExt;

    let text = Text::new();
    lose(&text);
    let copy = path(&text, "Copy.md");
    fs::write(&copy, "---\n---\n").unwrap();
    fs::set_permissions(&copy, fs::Permissions::from_mode(0o000)).unwrap();
    let looked = preview(&text.fixture.env(), &text.connection, FOLDER);
    let restored = restore(&text.fixture.env(), &text.connection, &request("any"));
    fs::set_permissions(&copy, fs::Permissions::from_mode(0o644)).unwrap();
    assert!(looked.is_err() && restored.is_err());
    assert!(!path(&text, FILE).exists());
}

#[test]
fn an_unclear_database_is_refused_instead_of_guessed() {
    let text = Text::new();
    lose(&text);
    forget_history(&text);
    // The author moved the properties: which one is which is no longer certain.
    change_manifest(&text, |manifest| {
        manifest["properties"].as_array_mut().unwrap().swap(0, 1);
    });
    assert_eq!(blocked(&text).0, "storySchemaUnclear");
    // The order key was deleted.
    change_manifest(&text, |manifest| {
        let properties = manifest["properties"].as_array_mut().unwrap();
        properties.swap(0, 1);
        properties.remove(2);
    });
    assert_eq!(blocked(&text).0, "storySchemaUnclear");
    fs::write(path(&text, "Saga/Истории/Глава 1/Глава 1.json"), b"{").unwrap();
    assert_eq!(blocked(&text).0, "storyDatabaseUnreadable");
}

#[test]
fn levels_that_the_pages_contradict_are_refused() {
    let text = Text::new();
    let book = text.page("Книга", None, 0, "a0");
    text.page("Глава", Some(&book), 2, "a0");
    lose(&text);
    forget_history(&text);
    change_manifest(&text, |manifest| {
        manifest["properties"][0]["config"]["options"]
            .as_array_mut()
            .unwrap()
            .reverse();
    });
    assert_eq!(blocked(&text).0, "storyLevelsUnclear");
    // The two Select properties changed places: nested pages of one format give it away.
    change_manifest(&text, |manifest| {
        let properties = manifest["properties"].as_array_mut().unwrap();
        properties[0]["config"]["options"]
            .as_array_mut()
            .unwrap()
            .reverse();
        properties.swap(0, 3);
    });
    assert_eq!(blocked(&text).0, "storyLevelsUnclear");
}

#[test]
fn a_property_the_author_added_is_listed_and_not_taken() {
    let text = Text::new();
    lose(&text);
    forget_history(&text);
    change_manifest(&text, |manifest| {
        let mut own = manifest["properties"][2].clone();
        own["id"] = json!("01HZZZZZZZZZZZZZZZZZZZZZZZ");
        own["name"] = json!("Моё поле");
        manifest["properties"].as_array_mut().unwrap().push(own);
    });
    let found = look(&text);
    assert!(found.blockers.is_empty());
    assert_eq!(found.other_properties, ["Моё поле"]);
}

#[test]
fn a_change_after_the_preview_and_a_leftover_of_a_crash_are_safe() {
    let text = Text::new();
    lose(&text);
    let stale = look(&text).revision.unwrap();
    // A crash before publication leaves only a staging file; the next try is not disturbed.
    fs::write(
        path(&text, "Saga/Истории/Глава 1/.amby-story.json.amby-tmp-1-1"),
        b"{\"half\"",
    )
    .unwrap();
    change_manifest(&text, |manifest| {
        manifest["properties"][0]["config"]["options"]
            .as_array_mut()
            .unwrap()
            .pop();
    });
    assert!(matches!(
        restore(&text.fixture.env(), &text.connection, &request(&stale)),
        Err(ProjectError::RevisionConflict { .. })
    ));
    assert!(!path(&text, FILE).exists());
    let fresh = look(&text).revision.unwrap();
    // Another program makes the file at the last moment: its bytes stay.
    crate::atomic_fs::create_target_at_publish(b"theirs");
    assert!(matches!(
        restore(&text.fixture.env(), &text.connection, &request(&fresh)),
        Err(ProjectError::PathCollision { .. })
    ));
    assert_eq!(fs::read(path(&text, FILE)).unwrap(), b"theirs");
    fs::remove_file(path(&text, FILE)).unwrap();
    restore(&text.fixture.env(), &text.connection, &request(&fresh)).unwrap();
}

#[test]
fn a_story_with_its_file_and_a_folder_outside_a_workshop_are_not_candidates() {
    let fixture = Fixture::new();
    let created = fixture.create_workshop(&workshop("Saga")).unwrap();
    fixture
        .create_story(&story(&created.workshop_id, "Глава 1"))
        .unwrap();
    let text = Text::new();
    assert_eq!(blocked(&text).0, "storyFileExists");
    fs::create_dir_all(path(&text, "Other")).unwrap();
    let other = preview(&text.fixture.env(), &text.connection, "Other").unwrap();
    assert_eq!(other.blockers[0].code, "storyFolderNotFound");
    assert!(preview(&text.fixture.env(), &text.connection, "../out").is_err());
}
