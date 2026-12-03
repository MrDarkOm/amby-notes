#![allow(
    clippy::unwrap_used,
    reason = "a fixture that cannot be set up fails the test"
)]

use super::*;
use serde_json::json;

fn mutation(value: Value) -> Mutation {
    serde_json::from_value(value).unwrap()
}

#[test]
fn only_a_guarded_value_and_a_unique_row_may_be_sent_again() {
    let set = |extra: Value| {
        let mut request = json!({"kind": "setDatabaseValue", "databaseId": "d", "noteId": "n",
            "propertyId": "p", "value": "x"});
        for (key, value) in extra.as_object().unwrap() {
            request[key] = value.clone();
        }
        mutation(request)
    };
    // The guard is checked under the lease against the cell, so a second run after a publication
    // ends in `valueChanged` or `revisionConflict`.
    assert!(set(json!({"expectedValue": "To Do"})).repeatable_after_unread());
    assert!(set(json!({"expectedValue": null})).repeatable_after_unread());
    assert!(set(json!({"expectedRevision": "r"})).repeatable_after_unread());
    assert!(!set(json!({})).repeatable_after_unread());
    // One new row is refused as `rowExists` the second time, unless duplicates are allowed.
    let row = |unique: bool| {
        mutation(
            json!({"kind": "createDatabaseRowWith", "databaseId": "d", "title": "t",
            "unique": unique}),
        )
    };
    assert!(row(true).repeatable_after_unread());
    assert!(!row(false).repeatable_after_unread());
    // Everything else keeps the answer final.
    for other in [
        json!({"kind": "rename", "path": "a.md", "name": "b"}),
        json!({"kind": "move", "path": "a.md", "folder": "f"}),
        json!({"kind": "archive", "path": "a.md"}),
        json!({"kind": "restore", "path": "a.md"}),
        json!({"kind": "createDatabase", "parent": ".", "name": "d"}),
        json!({"kind": "createDatabaseRow", "databaseId": "d", "title": "t"}),
        json!({"kind": "addDatabaseProperty", "databaseId": "d", "name": "n",
            "propertyType": "text", "expectedRevision": "r"}),
        json!({"kind": "renameDatabase", "databaseId": "d", "name": "n", "expectedRevision": "r"}),
        json!({"kind": "setDatabaseRelation", "databaseId": "d", "noteId": "n", "propertyId": "p",
            "targetNoteIds": [], "expectedRevision": "r", "operationId": "o"}),
        json!({"kind": "setProperty", "path": "a.md", "name": "n", "value": "v"}),
        json!({"kind": "delete", "path": "a.md"}),
        json!({"kind": "deleteDatabaseRow", "databaseId": "d", "noteId": "n"}),
    ] {
        assert!(
            !mutation(other.clone()).repeatable_after_unread(),
            "{other}"
        );
    }
}

#[test]
fn the_new_kind_is_never_read_as_an_old_one_and_is_sent_again_only_when_guarded() {
    // A desktop that does not know `setDatabaseCells` cannot parse it, and none of the old kinds
    // takes its fields, so an old desktop can never write it without the guard.
    let cells = json!({"kind": "setDatabaseCells", "databaseId": "d", "noteId": "n",
        "propertyId": "p", "value": "x", "expectedValue": "To Do",
        "also": [{"property": "Session", "value": "a"}],
        "onlyIf": [{"property": "Session", "value": "a"}]});
    let request = mutation(cells.clone());
    // Guarded on the primary cell: a repeat after a publication is refused by that guard, and a
    // repeat that would only repeat a no-op is refused by `execute_offline_as`.
    assert!(request.repeatable_after_unread());
    let mut unguarded = cells.clone();
    unguarded.as_object_mut().unwrap().remove("expectedValue");
    assert!(!mutation(unguarded).repeatable_after_unread());
    for old in [
        "rename",
        "move",
        "archive",
        "restore",
        "createDatabase",
        "createDatabaseRow",
        "createDatabaseView",
        "createDatabaseRowWith",
        "addDatabaseProperty",
        "renameDatabase",
        "renameDatabaseProperty",
        "setDatabaseValue",
        "createDatabaseRelation",
        "setDatabaseRelation",
        "createWorkshop",
        "createStory",
        "updateWorkshop",
        "createTextPage",
        "createWorkshopSection",
        "setProperty",
        "setPropertyAppearance",
        "renameProperty",
        "deleteProperty",
        "reorderProperties",
        "delete",
        "deleteDatabaseRow",
    ] {
        let mut as_old = cells.clone();
        as_old["kind"] = json!(old);
        assert!(
            serde_json::from_value::<Mutation>(as_old).is_err(),
            "{old} must not accept the new fields"
        );
    }
    // The plain kind keeps its bytes: a request without the new fields serialises as it did.
    let plain = mutation(
        json!({"kind": "setDatabaseValue", "databaseId": "d", "noteId": "n",
        "propertyId": "p", "value": "x", "expectedValue": "To Do"}),
    );
    assert_eq!(
        serde_json::to_value(&plain).unwrap(),
        json!({"kind": "setDatabaseValue", "databaseId": "d", "noteId": "n",
            "propertyId": "p", "value": "x", "expectedValue": "To Do"})
    );
}
