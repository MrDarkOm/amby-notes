//! Edits that touch the header and the group: the order of the two writes, a crash at every
//! write, the journal and who finishes it (docs/sync-plan.md, appendix З: З9, З28, З29). Red until
//! written.

use super::testkit::*;
use super::*;

const NAME: &str = "Заказчик";

fn with_status() -> (Fx, String) {
    let fx = fx();
    let note = id(1);
    fx.note(&note, "N.md", "");
    create_property(&fx.conn, &fx.vault, &note, design(NAME), "Готово").unwrap();
    (fx, note)
}

fn header_has(fx: &Fx, key: &str) -> bool {
    fx.read("N.md")
        .lines()
        .any(|line| line.starts_with(&format!("{key}:")))
}

/// The order the panel shows (З47): the header's, or `order`.
fn panel_names(fx: &Fx, note: &str) -> Vec<String> {
    panel(&fx.conn, &fx.vault, note)
        .unwrap()
        .active
        .iter()
        .map(|p| p.name.clone())
        .collect()
}

/// The names that have differences in the line: a set, ascending (the order of the line means nothing).
fn names(fx: &Fx, note: &str) -> Vec<String> {
    fx.prop_names(note)
}

fn ops_files(fx: &Fx) -> Vec<String> {
    fx.files_under(".amby/property-ops/")
}

/// Every position of a crash: the n-th write fails before the rename or just after it.
fn every_crash() -> Vec<(u64, bool)> {
    (1..=8).flat_map(|n| [(n, false), (n, true)]).collect()
}

// ----- ordinary edits -----

#[test]
fn only_the_design_is_written_when_only_the_design_changes_and_only_the_note_when_only_the_value() {
    // З9
    let (fx, note) = with_status();
    let before = fx.snapshot();
    set_appearance(&fx.conn, &fx.vault, &note, NAME, "🔥", "x").unwrap();
    assert_eq!(
        changed_paths(&before, &fx.snapshot()),
        vec![fx.group_rel(&note)]
    );
    let before = fx.snapshot();
    set_value(&fx.conn, &fx.vault, &note, NAME, "Идея").unwrap();
    assert_eq!(
        changed_paths(&before, &fx.snapshot()),
        vec!["N.md".to_string()]
    );
    let before = fx.snapshot();
    reorder(&fx.conn, &fx.vault, &note, &[NAME.to_string()]).unwrap();
    assert!(
        changed_paths(&before, &fx.snapshot()).is_empty(),
        "same order: nothing"
    );
}

#[test]
fn a_finished_rename_renames_the_key_and_the_design_and_leaves_no_trace() {
    // З9, З28
    let (fx, note) = with_status();
    rename_property(&fx.conn, &fx.vault, &note, NAME, "Клиент").unwrap();
    assert_eq!(names(&fx, &note), vec!["Клиент"]);
    assert!(fx
        .props(&note)
        .values()
        .all(|d| d.get("previousName").is_none()));
    assert!(header_has(&fx, "Клиент") && !header_has(&fx, "Заказчик"));
    assert!(fx.read("N.md").contains("Клиент: Готово"));
    assert!(ops_files(&fx).is_empty(), "the journal is removed");
}

#[test]
fn creation_puts_the_key_into_the_header_and_the_design_into_the_group() {
    let (fx, note) = with_status();
    create_property(&fx.conn, &fx.vault, &note, design("Автор"), "я").unwrap();
    assert!(fx.read("N.md").contains("Автор: я"));
    assert_eq!(
        panel_names(&fx, &note),
        vec!["Заказчик", "Автор"],
        "appended to the order of the header"
    );
    assert!(ops_files(&fx).is_empty());
}

#[test]
fn a_property_is_not_created_over_a_key_the_header_has_already() {
    // the value belongs to the person whether Amby has a record of its look or not
    for (header, name) in [
        ("mood: calm\n", "mood"),
        ("mood: calm\n", " MOOD "),
        ("mood:\n", "mood"),
        ("mood: [calm, \"loud\"]\n", "mood"),
        ("mood: |\n  calm\n  loud\n", "mood"),
        ("mood: calm\nMood: loud\n", "MOOD"),
        ("cafe\u{301}: x # note\n", "caf\u{e9}"),
        ("id: other-app\n", "id"),
    ] {
        let fx = fx();
        let note = id(1);
        fx.note(&note, "N.md", header);
        let before = fx.snapshot();
        let refused = create_property(&fx.conn, &fx.vault, &note, design(name), "new")
            .expect_err(&format!("{name:?} over {header:?}"));
        assert!(is_name_taken(&refused), "{header:?}: {refused}");
        assert_eq!(
            fx.snapshot(),
            before,
            "{header:?}: no byte, record or journal"
        );
    }
    // other names, and other failures, are not taken for this one
    let fx = fx();
    let note = id(1);
    fx.note(&note, "N.md", "заказчик: x\n");
    create_property(&fx.conn, &fx.vault, &note, design("Заказчик"), "y").unwrap();
    let reserved = create_property(&fx.conn, &fx.vault, &note, design("amby-x"), "").unwrap_err();
    assert!(!is_name_taken(&reserved));
    assert!(!is_name_taken(
        "No such property: A property named x exists already"
    ));
}

#[test]
fn a_name_is_unique_in_a_note_apart_from_the_ascii_case() {
    // З2: «Status» and «STATUS» are one name; «Заказчик» and «статус» are two
    let fx = fx();
    let note = id(1);
    fx.note(&note, "N.md", "");
    create_property(&fx.conn, &fx.vault, &note, design("Status"), "x").unwrap();
    let before = fx.snapshot();
    assert!(create_property(&fx.conn, &fx.vault, &note, design("STATUS"), "").is_err());
    assert_eq!(fx.snapshot(), before);
    create_property(&fx.conn, &fx.vault, &note, design("Заказчик"), "").unwrap();
    create_property(&fx.conn, &fx.vault, &note, design("статус"), "").unwrap();
    assert_eq!(
        panel_names(&fx, &note),
        vec!["Status", "Заказчик", "статус"]
    );
}

// ----- З28: refusal before the first write -----

#[test]
fn a_rename_that_cannot_be_done_without_loss_is_refused_before_anything_is_written() {
    // З28 (а): ambiguous key, no journal, no group write
    let (fx, note) = with_status();
    fx.note(&note, "N.md", "STATUS: a\nstatus: b\n");
    let before = fx.snapshot();
    assert!(rename_property(&fx.conn, &fx.vault, &note, NAME, "Другое").is_err());
    assert_eq!(fx.snapshot(), before);
    assert!(ops_files(&fx).is_empty());
}

#[test]
fn the_journal_is_a_local_file_per_operation_and_lives_only_while_the_operation_does() {
    // З28 (б): `.amby/property-ops/<ULID>.json`
    let (fx, note) = with_status();
    let mut seen = false;
    for (n, after) in every_crash() {
        let (fx, note) = with_status();
        let result = with_failing_write(n, after, || {
            rename_property(&fx.conn, &fx.vault, &note, NAME, "Клиент")
        });
        if result.is_err() {
            let files = ops_files(&fx);
            assert!(files.len() <= 1, "one journal at most: {files:?}");
            if let Some(file) = files.first() {
                seen = true;
                assert!(file.ends_with(".json") && file.starts_with(".amby/property-ops/"));
            }
        }
    }
    assert!(seen, "a crash in the middle of a rename leaves its journal");
    let _ = (fx, note);
}

// ----- З9, З28: a crash at every write -----

#[test]
fn a_crash_at_any_write_of_a_rename_loses_nothing_never_makes_a_sleeping_design_and_is_finished_later(
) {
    // З9, З28, З29
    for (n, after) in every_crash() {
        let (fx, note) = with_status();
        let _ = with_failing_write(n, after, || {
            rename_property(&fx.conn, &fx.vault, &note, NAME, "Клиент")
        });
        let label = format!("crash at write {n} (after publish: {after})");
        // the state at the moment of the crash
        let shown = panel(&fx.conn, &fx.vault, &note).unwrap();
        assert!(
            shown.dormant.is_empty(),
            "{label}: a sleeping design appeared"
        );
        assert!(shown.rename_hint.is_none(), "{label}: a hint appeared");
        assert_eq!(shown.active.len(), 1, "{label}");
        assert!(
            ["Заказчик", "Клиент"].contains(&shown.active[0].name.as_str()),
            "{label}"
        );
        assert_eq!(
            shown.active[0].value, "Готово",
            "{label}: the value is lost"
        );
        // the next start finishes it
        recover_operations(&fx.conn, &fx.vault).unwrap();
        let old = header_has(&fx, "Заказчик");
        let new = header_has(&fx, "Клиент");
        assert!(
            old != new,
            "{label}: exactly one key in the header (old {old}, new {new})"
        );
        assert_eq!(
            names(&fx, &note),
            vec![if new {
                "Клиент"
            } else {
                "Заказчик"
            }],
            "{label}"
        );
        assert!(
            fx.props(&note)
                .values()
                .all(|d| d.get("previousName").is_none()),
            "{label}"
        );
        assert!(ops_files(&fx).is_empty(), "{label}: journal left");
        let shown = panel(&fx.conn, &fx.vault, &note).unwrap();
        assert!(
            shown.dormant.is_empty() && shown.active[0].value == "Готово",
            "{label}"
        );
        // a second recovery changes nothing
        let snap = fx.snapshot();
        recover_operations(&fx.conn, &fx.vault).unwrap();
        assert_eq!(fx.snapshot(), snap, "{label}: not idempotent");
    }
}

#[test]
fn a_crash_at_any_write_of_a_creation_leaves_an_ordinary_key_and_never_a_sleeping_design() {
    // З28: the key first, then the record
    for (n, after) in every_crash() {
        let (fx, note) = with_status();
        let _ = with_failing_write(n, after, || {
            create_property(&fx.conn, &fx.vault, &note, design("Автор"), "я")
        });
        let label = format!("crash at write {n} (after publish: {after})");
        recover_operations(&fx.conn, &fx.vault).unwrap();
        let shown = panel(&fx.conn, &fx.vault, &note).unwrap();
        assert!(shown.dormant.is_empty(), "{label}");
        if names(&fx, &note).contains(&"Автор".to_string()) {
            assert!(header_has(&fx, "Автор"), "{label}: a design without a key");
        }
        assert!(ops_files(&fx).is_empty(), "{label}");
    }
}

#[test]
fn a_crash_at_any_write_of_a_deletion_leaves_the_design_visible_never_a_key_without_a_design() {
    // З28: the key leaves the header first, then the record; a crash shows the design grey
    for (n, after) in every_crash() {
        let (fx, note) = with_status();
        let _ = with_failing_write(n, after, || {
            delete_property(&fx.conn, &fx.vault, &note, NAME)
        });
        let label = format!("crash at write {n} (after publish: {after})");
        let key = header_has(&fx, "Заказчик");
        let design_kept = !fx.prop_names(&note).is_empty();
        assert!(
            !(key && !design_kept),
            "{label}: the key stayed, the design is gone"
        );
        recover_operations(&fx.conn, &fx.vault).unwrap();
        let key = header_has(&fx, "Заказчик");
        let design_kept = !fx.prop_names(&note).is_empty();
        assert!(!(key && !design_kept), "{label}: after recovery");
        assert!(ops_files(&fx).is_empty(), "{label}");
    }
}

#[test]
fn a_crash_at_any_write_of_a_type_change_never_loses_the_value() {
    // З26, З28: the group first, then the value
    for (n, after) in every_crash() {
        let (fx, note) = with_status();
        create_property(&fx.conn, &fx.vault, &note, design("Счёт"), "5").unwrap();
        let _ = with_failing_write(n, after, || {
            change_type(&fx.conn, &fx.vault, &note, NAME, "number")
        });
        let label = format!("crash at write {n} (after publish: {after})");
        recover_operations(&fx.conn, &fx.vault).unwrap();
        let shown = panel(&fx.conn, &fx.vault, &note).unwrap();
        let counted = shown
            .active
            .iter()
            .find(|p| p.name == "Счёт")
            .expect(&label);
        assert_eq!(counted.value, "5", "{label}");
        assert!(shown.dormant.is_empty(), "{label}");
    }
}

// ----- З29: who finishes -----

/// A fixture where a rename stopped after the first step: the group holds `previousName`, the
/// header still has the old key.
fn stopped_after_the_group() -> (Fx, String) {
    for (n, after) in every_crash() {
        let (fx, note) = with_status();
        let _ = with_failing_write(n, after, || {
            rename_property(&fx.conn, &fx.vault, &note, NAME, "Клиент")
        });
        let has_previous = fx
            .props(&note)
            .values()
            .any(|d| d.get("previousName").is_some());
        if has_previous && header_has(&fx, "Заказчик") && !header_has(&fx, "Клиент") {
            return (fx, note);
        }
    }
    panic!("no crash left the rename between its first and second step");
}

#[test]
fn the_group_between_the_steps_names_both_names() {
    // З9: `name` is the new one, `previousName` the old one
    let (fx, note) = stopped_after_the_group();
    let props = fx.props(&note);
    assert_eq!(props["Клиент"]["previousName"], "Заказчик");
    assert!(!props.contains_key("Заказчик"));
}

#[test]
fn recovery_rolls_back_when_only_the_old_key_is_in_the_header() {
    // З29: step 2 was not done: `name := previousName`
    let (fx, note) = stopped_after_the_group();
    let report = recover_operations(&fx.conn, &fx.vault).unwrap();
    assert_eq!(report.rolled_back, vec![note.clone()]);
    assert_eq!(names(&fx, &note), vec!["Заказчик"]);
    assert!(fx
        .props(&note)
        .values()
        .all(|d| d.get("previousName").is_none()));
    assert!(ops_files(&fx).is_empty());
}

#[test]
fn recovery_completes_when_the_new_key_is_in_the_header() {
    // З29: the key `name` is there: remove `previousName`
    let (fx, note) = stopped_after_the_group();
    fx.note(&note, "N.md", "Клиент: Готово\n");
    let report = recover_operations(&fx.conn, &fx.vault).unwrap();
    assert_eq!(report.completed, vec![note.clone()]);
    assert_eq!(names(&fx, &note), vec!["Клиент"]);
    assert!(fx
        .props(&note)
        .values()
        .all(|d| d.get("previousName").is_none()));
}

#[test]
fn recovery_leaves_a_header_that_changed_in_another_way_and_shows_it_in_the_inspection() {
    // З29, З10
    let (fx, note) = stopped_after_the_group();
    fx.note(&note, "N.md", "Совсем другое: x\n");
    let before = fx.snapshot();
    let report = recover_operations(&fx.conn, &fx.vault).unwrap();
    assert_eq!(report.left_for_inspection, vec![note.clone()]);
    assert_eq!(
        changed_paths(&before, &fx.snapshot())
            .iter()
            .filter(|p| p.starts_with(".amby/properties/"))
            .count(),
        0
    );
    assert!(inspect(&fx.conn, &fx.vault)
        .unwrap()
        .unfinished_operations
        .contains(&note));
}

#[test]
fn another_device_with_a_previous_name_in_a_synchronised_group_only_reads() {
    // З29: the header may not have arrived yet
    let (fx, note) = stopped_after_the_group();
    let second = fx.copy_to_second_device(&[".amby/property-ops/"]);
    let before = second.snapshot();
    let report = recover_operations(&second.conn, &second.vault).unwrap();
    assert_eq!(report, RecoverReport::default());
    assert_eq!(
        second.snapshot(),
        before,
        "nothing is finished by a device that did not begin"
    );
    let shown = panel(&second.conn, &second.vault, &note).unwrap();
    assert!(shown.dormant.is_empty());
    assert_eq!(
        shown.active[0].key, "Заказчик",
        "read by `previousName` because `name` is not in the header"
    );
    assert_eq!(shown.active[0].value, "Готово");
}

#[test]
fn with_both_keys_in_the_header_the_name_key_is_read() {
    // З29: «Чтение по previousName — только если ключа name в шапке нет»
    let (fx, note) = stopped_after_the_group();
    fx.note(&note, "N.md", "Заказчик: старое\nКлиент: новое\n");
    let shown = panel(&fx.conn, &fx.vault, &note).unwrap();
    assert_eq!(shown.active[0].key, "Клиент");
    assert_eq!(shown.active[0].value, "новое");
}

#[test]
fn opening_a_vault_never_walks_all_the_groups() {
    // З29: the recovery reads its own journal; with none it reads no group
    let (fx, note) = with_status();
    // a broken group of another note must not matter to a recovery that has no journal
    let mut broken = fx.group_rel(&id(900));
    if broken == fx.group_rel(&note) {
        broken = fx.group_rel(&id(901));
    }
    fx.write(&broken, "not-json");
    assert!(recover_operations(&fx.conn, &fx.vault).is_ok());
}

// ----- З55: a property with no record -----

#[test]
fn renaming_a_property_with_no_differences_changes_the_key_and_leaves_no_line_behind() {
    // З55: not from the template and no record: only the key of the header changes
    let fx = fx();
    let note = id(1);
    fx.note(&note, "N.md", "Метка: x\n");
    let before = fx.snapshot();
    rename_property(&fx.conn, &fx.vault, &note, "Метка", "Тег2").unwrap();
    assert_eq!(
        changed_paths(&before, &fx.snapshot()),
        vec!["N.md".to_string()]
    );
    assert!(fx.read("N.md").contains("Тег2: x") && !fx.read("N.md").contains("Метка"));
    assert!(fx.line(&note).is_none() && ops_files(&fx).is_empty());
}

#[test]
fn a_crash_at_any_write_of_such_a_rename_never_shows_a_sleeping_property_and_leaves_no_line() {
    // З55, З29: the line exists for the time of the operation only
    for (n, after) in every_crash() {
        let fx = fx();
        let note = id(1);
        fx.note(&note, "N.md", "Метка: x\n");
        let _ = with_failing_write(n, after, || {
            rename_property(&fx.conn, &fx.vault, &note, "Метка", "Тег2")
        });
        let label = format!("crash at write {n} (after publish: {after})");
        let shown = panel(&fx.conn, &fx.vault, &note).unwrap();
        assert!(
            shown.dormant.is_empty() && shown.rename_hint.is_none(),
            "{label}"
        );
        assert_eq!(shown.active.len(), 1, "{label}");
        assert_eq!(shown.active[0].value, "x", "{label}");
        recover_operations(&fx.conn, &fx.vault).unwrap();
        assert!(fx.line(&note).is_none(), "{label}: a line stayed");
        assert!(ops_files(&fx).is_empty(), "{label}");
        let (old, new) = (header_has(&fx, "Метка"), header_has(&fx, "Тег2"));
        assert!(old != new, "{label}: exactly one key");
    }
}

#[test]
fn renaming_a_basic_property_moves_its_differences_and_keeps_the_template_out_of_the_line() {
    // З55: «Статус» is in the template; after the rename it is an ordinary property with the look
    // it had
    let fx = fx();
    let note = id(1);
    fx.note(&note, "N.md", "Статус: Готово\n");
    rename_property(&fx.conn, &fx.vault, &note, "Статус", "Стадия").unwrap();
    let shown = panel(&fx.conn, &fx.vault, &note).unwrap();
    assert_eq!(shown.active[0].name, "Стадия");
    let template = crate::property_template::lookup("Статус").unwrap();
    assert_eq!(shown.active[0].icon, template.icon, "the look it had");
    assert_eq!(shown.active[0].property_type, template.property_type);
    assert!(fx.read("N.md").contains("Стадия: Готово"));
    assert!(fx
        .props(&note)
        .values()
        .all(|d| d.get("previousName").is_none()));
}

// ----- З60: the commands of the new format work by name, one after another -----

#[test]
fn an_icon_then_a_rename_then_an_icon_again_ends_with_the_new_name_and_the_last_icon() {
    // З60: the sequence that failed by hand — every command by the name the panel shows now
    let (fx, note) = with_status();
    set_appearance(&fx.conn, &fx.vault, &note, NAME, "🔥", "").unwrap();
    rename_property(&fx.conn, &fx.vault, &note, NAME, "Клиент").unwrap();
    set_appearance(&fx.conn, &fx.vault, &note, "Клиент", "⭐", "").unwrap();
    assert_eq!(fx.prop_names(&note), vec!["Клиент"], "the old name is gone");
    assert_eq!(fx.props(&note)["Клиент"]["icon"], "⭐");
    assert!(fx.read("N.md").contains("Клиент: Готово") && !fx.read("N.md").contains("Заказчик"));
    let shown = panel(&fx.conn, &fx.vault, &note).unwrap();
    assert_eq!(
        (shown.active[0].name.as_str(), shown.active[0].icon.as_str()),
        ("Клиент", "⭐")
    );
    assert!(fx
        .props(&note)
        .values()
        .all(|d| d.get("previousName").is_none()));
    assert!(ops_files(&fx).is_empty());
}

#[test]
fn many_quick_edits_of_one_property_lose_none() {
    // З60: icon, type, value, settings, in turn and many times; the last of each is in the result
    let (fx, note) = with_status();
    for n in 0..20 {
        set_appearance(
            &fx.conn,
            &fx.vault,
            &note,
            NAME,
            &format!("i{n}"),
            &format!("s{n}"),
        )
        .unwrap();
        set_value(&fx.conn, &fx.vault, &note, NAME, &format!("v{n}")).unwrap();
    }
    change_type(&fx.conn, &fx.vault, &note, NAME, "select").unwrap();
    set_appearance(&fx.conn, &fx.vault, &note, NAME, "последняя", "А,Б").unwrap();
    set_value(&fx.conn, &fx.vault, &note, NAME, "А").unwrap();
    let diff = fx.props(&note)[NAME].clone();
    assert_eq!(diff["icon"], "последняя");
    assert_eq!(diff["settings"], "А,Б");
    assert_eq!(diff["propertyType"], "select");
    assert!(
        fx.read("N.md").contains("Заказчик: А\n"),
        "{}",
        fx.read("N.md")
    );
    assert_eq!(fx.lines(&note).len(), 1, "still one line for the note");
}

// ----- a journal nobody can read is evidence, never deleted (card 11) -----

#[test]
fn an_unreadable_or_newer_journal_is_kept_byte_for_byte_across_two_openings() {
    let (fx, note) = with_status();
    let ops = fx.vault.join(".amby/property-ops");
    let quarantine = ops.join("quarantine");
    std::fs::create_dir_all(&ops).unwrap();
    let kept: [(&str, &[u8]); 4] = [
        ("01AAAAAAAAAAAAAAAAAAAAAAAA.json", b"{ not json"),
        (
            "01BBBBBBBBBBBBBBBBBBBBBBBB.json",
            br#"{"version": 2, "op": "rename", "noteId": "n", "name": "a", "newName": "b"}"#,
        ),
        ("01CCCCCCCCCCCCCCCCCCCCCCCC.json", b"[1, 2]"),
        (
            "01DDDDDDDDDDDDDDDDDDDDDDDD.json",
            br#"{"version": "2", "op": "rename", "noteId": "n", "name": "a", "newName": "b"}"#,
        ),
    ];
    for (name, bytes) in kept {
        std::fs::write(ops.join(name), bytes).unwrap();
    }

    // First opening: all four are moved, none is read as a journal or deleted.
    let report = recover_operations(&fx.conn, &fx.vault).unwrap();
    assert_eq!(report.quarantined.len(), 4, "{report:?}");
    for (name, bytes) in kept {
        assert!(!ops.join(name).exists(), "{name} is still a live journal");
        assert_eq!(std::fs::read(quarantine.join(name)).unwrap(), bytes);
    }

    // Second opening: nothing to do, and the quarantine is not read as journals.
    let again = recover_operations(&fx.conn, &fx.vault).unwrap();
    assert_eq!(again, RecoverReport::default());
    for (name, bytes) in kept {
        assert_eq!(std::fs::read(quarantine.join(name)).unwrap(), bytes);
    }

    // A second damaged file with a name already taken gets the next free name.
    std::fs::write(ops.join(kept[0].0), b"{ damaged again").unwrap();
    let third = recover_operations(&fx.conn, &fx.vault).unwrap();
    assert_eq!(third.quarantined, vec!["01AAAAAAAAAAAAAAAAAAAAAAAA-2.json"]);
    assert!(third.failed.is_empty(), "{third:?}");
    assert_eq!(
        std::fs::read(quarantine.join(kept[0].0)).unwrap(),
        kept[0].1
    );
    assert_eq!(
        std::fs::read(quarantine.join("01AAAAAAAAAAAAAAAAAAAAAAAA-2.json")).unwrap(),
        b"{ damaged again"
    );

    // Other property operations still work and finish their own journals.
    rename_property(&fx.conn, &fx.vault, &note, NAME, "Клиент").unwrap();
    assert_eq!(names(&fx, &note), vec!["Клиент"]);
    assert!(std::fs::read_dir(&ops)
        .unwrap()
        .flatten()
        .all(|entry| entry.path() == quarantine));
}

#[test]
fn a_readable_journal_of_this_version_is_still_finished_and_removed() {
    let (fx, note) = stopped_after_the_group();
    let report = recover_operations(&fx.conn, &fx.vault).unwrap();
    assert!(report.quarantined.is_empty());
    assert_eq!(report.rolled_back, vec![note]);
    assert!(ops_files(&fx).is_empty());
}

#[test]
fn activation_reports_a_quarantined_property_journal_with_the_existing_recovery_notice() {
    let (fx, _note) = with_status();
    let ops = fx.vault.join(".amby/property-ops");
    std::fs::create_dir_all(&ops).unwrap();
    std::fs::write(ops.join("01AAAAAAAAAAAAAAAAAAAAAAAA.json"), b"{ damaged").unwrap();
    let (_connection, notices) = crate::vault_context::recover_before_load(&fx.vault).unwrap();
    assert!(
        notices
            .iter()
            .any(|notice| notice == "recovery:property-ops:01AAAAAAAAAAAAAAAAAAAAAAAA.json"),
        "{notices:?}"
    );
    assert_eq!(
        std::fs::read(ops.join("quarantine/01AAAAAAAAAAAAAAAAAAAAAAAA.json")).unwrap(),
        b"{ damaged"
    );
}

#[test]
fn non_regular_json_entries_in_property_ops_are_left_untouched_and_reported() {
    let (fx, _note) = with_status();
    let ops = fx.vault.join(".amby/property-ops");
    let dir_entry = ops.join("01DIRDIRDIRDIRDIRDIRDIRDIR.json");
    std::fs::create_dir_all(&dir_entry).unwrap();
    std::fs::write(dir_entry.join("keep.txt"), b"keep").unwrap();
    #[cfg(unix)]
    {
        let target = fx.vault.join("outside.json");
        std::fs::write(&target, b"{ not a journal").unwrap();
        std::os::unix::fs::symlink(&target, ops.join("01LINKLINKLINKLINKLINKLINK.json")).unwrap();
    }

    let (_connection, notices) = crate::vault_context::recover_before_load(&fx.vault).unwrap();
    // Directory is never moved into quarantine or deleted.
    assert!(dir_entry.is_dir());
    assert_eq!(std::fs::read(dir_entry.join("keep.txt")).unwrap(), b"keep");
    assert!(!ops.join("quarantine").exists());
    assert!(
        notices
            .iter()
            .any(|notice| notice
                .starts_with("recovery:property-ops:01DIRDIRDIRDIRDIRDIRDIRDIR.json")),
        "{notices:?}"
    );
    #[cfg(unix)]
    {
        assert!(
            std::fs::symlink_metadata(ops.join("01LINKLINKLINKLINKLINKLINK.json")).is_ok(),
            "symlink should remain untouched"
        );
        assert!(
            notices.iter().any(|notice| notice
                .starts_with("recovery:property-ops:01LINKLINKLINKLINKLINKLINK.json")),
            "{notices:?}"
        );
    }
}

#[test]
fn a_failed_property_ops_quarantine_leaves_evidence_and_emits_a_recovery_notice() {
    let (fx, _note) = with_status();
    let ops = fx.vault.join(".amby/property-ops");
    std::fs::create_dir_all(&ops).unwrap();
    // Place a regular file where `quarantine/` directory needs to be created so move fails.
    std::fs::write(ops.join("quarantine"), b"blocker").unwrap();
    let bad = ops.join("01AAAAAAAAAAAAAAAAAAAAAAAA.json");
    std::fs::write(&bad, b"{ damaged").unwrap();

    let (_connection, notices) = crate::vault_context::recover_before_load(&fx.vault).unwrap();
    assert_eq!(std::fs::read(&bad).unwrap(), b"{ damaged");
    assert_eq!(std::fs::read(ops.join("quarantine")).unwrap(), b"blocker");
    assert!(
        notices.iter().any(|notice| notice.starts_with(
            "recovery:property-ops:01AAAAAAAAAAAAAAAAAAAAAAAA.json: quarantine failed"
        )),
        "{notices:?}"
    );
}

#[test]
fn a_failed_rename_recovery_keeps_its_journal_and_preserves_prior_quarantined_notices() {
    let (fx, note) = with_status();
    let ops = fx.vault.join(".amby/property-ops");
    std::fs::create_dir_all(&ops).unwrap();
    // 01A sorts first: unreadable -> quarantined.
    std::fs::write(ops.join("01AAAAAAAAAAAAAAAAAAAAAAAA.json"), b"{ damaged").unwrap();
    // 01B sorts second: valid rename whose group file is corrupt so `finish_rename` fails.
    let rename_journal = ops.join("01BBBBBBBBBBBBBBBBBBBBBBBB.json");
    let rename_bytes = serde_json::to_vec(&serde_json::json!({
        "version": 1,
        "op": "rename",
        "noteId": note,
        "name": NAME,
        "newName": "Клиент",
    }))
    .unwrap();
    std::fs::write(&rename_journal, &rename_bytes).unwrap();
    let group_file = crate::property_groups::files::group_path(&fx.vault, &note);
    std::fs::write(&group_file, [0xff, 0xfe]).unwrap();

    let report = recover_operations(&fx.conn, &fx.vault).unwrap();
    // Earlier quarantined journal is preserved in the report and on disk.
    assert_eq!(report.quarantined, vec!["01AAAAAAAAAAAAAAAAAAAAAAAA.json"]);
    assert_eq!(
        std::fs::read(ops.join("quarantine/01AAAAAAAAAAAAAAAAAAAAAAAA.json")).unwrap(),
        b"{ damaged"
    );
    // Failing rename journal is kept on disk and recorded in `report.failed`.
    assert_eq!(std::fs::read(&rename_journal).unwrap(), rename_bytes);
    assert!(
        report
            .failed
            .iter()
            .any(|detail| detail.starts_with("01BBBBBBBBBBBBBBBBBBBBBBBB.json:")),
        "{report:?}"
    );
}

#[test]
fn unknown_op_and_malformed_rename_journals_are_quarantined_never_deleted() {
    let (fx, _note) = with_status();
    let ops = fx.vault.join(".amby/property-ops");
    let quarantine = ops.join("quarantine");
    std::fs::create_dir_all(&ops).unwrap();

    let preserved: [(&str, &[u8]); 5] = [
        (
            "01OPUNKNOWN000000000000001.json",
            br#"{"version": 1, "op": "split", "noteId": "n"}"#,
        ),
        (
            "01OPMISSING000000000000002.json",
            br#"{"version": 1, "noteId": "n"}"#,
        ),
        (
            "01RENAMEMIS000000000000003.json",
            br#"{"version": 1, "op": "rename", "noteId": "n", "name": "a"}"#,
        ),
        (
            "01RENAMETYP000000000000004.json",
            br#"{"version": 1, "op": "rename", "noteId": 123, "name": "a", "newName": "b"}"#,
        ),
        (
            "01RENAMEEMP000000000000005.json",
            br#"{"version": 1, "op": "rename", "noteId": "", "name": "a", "newName": "b"}"#,
        ),
    ];
    for (name, bytes) in preserved {
        std::fs::write(ops.join(name), bytes).unwrap();
    }
    // Known local ops with no extra recovery step still finish and are removed.
    for (name, op) in [
        ("01CREATE000000000000000006.json", "create"),
        ("01TYPE00000000000000000007.json", "type"),
        ("01DELETE000000000000000008.json", "delete"),
    ] {
        std::fs::write(
            ops.join(name),
            format!(r#"{{"version": 1, "op": "{op}", "noteId": "n", "name": "a"}}"#),
        )
        .unwrap();
    }

    let report = recover_operations(&fx.conn, &fx.vault).unwrap();
    assert!(report.failed.is_empty(), "{report:?}");
    assert_eq!(report.quarantined.len(), preserved.len(), "{report:?}");
    for (name, bytes) in preserved {
        assert!(!ops.join(name).exists(), "{name} still live");
        assert_eq!(std::fs::read(quarantine.join(name)).unwrap(), bytes);
        assert!(
            report.quarantined.iter().any(|entry| entry == name),
            "{name} missing from {report:?}"
        );
    }
    for name in [
        "01CREATE000000000000000006.json",
        "01TYPE00000000000000000007.json",
        "01DELETE000000000000000008.json",
    ] {
        assert!(!ops.join(name).exists(), "{name} not cleaned up");
        assert!(
            !quarantine.join(name).exists(),
            "{name} wrongly quarantined"
        );
    }
}
