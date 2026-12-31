use super::*;
use amby_core::atomic_fs::{clear_atomic_write_failure, inject_nth_atomic_write_failure};
use AppIconPersistenceStatus::{Applied, PermissionDenied};

const FIRST: &str = "amby-notes-icon-writer-dark-1111";
const SECOND: &str = "amby-notes-icon-minimal-dark-2222";

const SYSTEM: &str = "[Desktop Entry]\nName=Amby\nExec=amby\nIcon=amby-notes\nType=Application\n\n[Desktop Action new]\nName=New\nIcon=document-new\n";
const CUSTOMIZED: &str = "[Desktop Entry]\nName=Mine\nIcon=/home/me/star.png\nExec=amby --flag\n\n[Desktop Action new]\nName=New\nIcon=document-new\n";
const NO_ICON: &str =
    "[Desktop Entry]\nName=Amby\nExec=amby\n\n[Desktop Action new]\nName=New\nIcon=document-new\n";

struct Home {
    _root: tempfile::TempDir,
    data: PathBuf,
    system: PathBuf,
}

impl Home {
    fn new(user: Option<&str>, system: Option<&str>) -> Self {
        let root = tempfile::tempdir().unwrap();
        let data = root.path().join("data");
        let system_dir = root.path().join("system");
        fs::create_dir_all(data.join("applications")).unwrap();
        fs::create_dir_all(&system_dir).unwrap();
        let home = Self {
            _root: root,
            data,
            system: system_dir,
        };
        if let Some(text) = user {
            fs::write(home.launcher(), text).unwrap();
        }
        if let Some(text) = system {
            fs::write(home.system.join("amby-notes.desktop"), text).unwrap();
        }
        home
    }

    fn launcher(&self) -> PathBuf {
        self.data.join("applications/amby-notes.desktop")
    }

    fn read(&self) -> String {
        fs::read_to_string(self.launcher()).unwrap()
    }

    fn edit(&self, from: &str, to: &str) {
        let text = self.read();
        assert!(text.contains(from), "{from:?} not in {text:?}");
        fs::write(self.launcher(), text.replacen(from, to, 1)).unwrap();
    }

    fn apply(&self, stem: &str) -> AppIconPersistenceStatus {
        apply(&self.data, std::slice::from_ref(&self.system), stem, b"png")
    }

    fn reset(&self) -> AppIconPersistenceStatus {
        reset(&self.data, std::slice::from_ref(&self.system))
    }

    fn has_icon_file(&self, stem: &str) -> bool {
        icons_dir(&self.data).join(format!("{stem}.png")).is_file()
    }
}

#[test]
fn reset_returns_an_existing_user_launcher_byte_for_byte() {
    for original in [
        CUSTOMIZED.to_string(),
        CUSTOMIZED.replace('\n', "\r\n"),
        "[Desktop Entry]\nName=Amby\nIcon = star".to_string(),
    ] {
        let home = Home::new(Some(&original), Some(SYSTEM));
        assert_eq!(home.apply(FIRST), Applied);
        assert!(home.read().contains(&format!("Icon={FIRST}")));
        assert_eq!(home.reset(), Applied);
        assert_eq!(home.read(), original);
        assert!(!home.has_icon_file(FIRST));
    }
}

#[test]
fn reset_removes_the_override_made_from_a_system_launcher() {
    let home = Home::new(None, Some(SYSTEM));
    assert_eq!(home.apply(FIRST), Applied);
    assert!(home.read().contains("Icon=document-new"));
    assert_eq!(home.reset(), Applied);
    assert!(!home.launcher().exists());
}

#[test]
fn an_override_made_by_us_and_edited_by_the_user_is_kept_with_the_system_icon() {
    let home = Home::new(None, Some(SYSTEM));
    home.apply(FIRST);
    home.edit("Exec=amby", "Exec=amby --mine");
    assert_eq!(home.reset(), Applied);
    assert_eq!(home.read(), SYSTEM.replace("Exec=amby", "Exec=amby --mine"));
}

#[test]
fn a_launcher_without_an_icon_line_gets_none_back_and_actions_keep_theirs() {
    let home = Home::new(Some(NO_ICON), None);
    assert_eq!(home.apply(FIRST), Applied);
    let changed = home.read();
    let main = changed.split("[Desktop Action").next().unwrap();
    assert!(main.contains(&format!("Icon={FIRST}")), "{changed}");
    assert!(changed.ends_with("Icon=document-new\n"), "{changed}");
    assert_eq!(home.reset(), Applied);
    assert_eq!(home.read(), NO_ICON);
}

#[test]
fn changing_twice_keeps_the_first_original() {
    let home = Home::new(Some(CUSTOMIZED), None);
    home.apply(FIRST);
    home.apply(SECOND);
    assert!(home.has_icon_file(SECOND) && !home.has_icon_file(FIRST));
    home.reset();
    assert_eq!(home.read(), CUSTOMIZED);
}

#[test]
fn other_edits_made_in_between_survive_the_reset() {
    let home = Home::new(Some(CUSTOMIZED), None);
    home.apply(FIRST);
    home.edit("Name=Mine", "Name=Renamed");
    home.reset();
    assert_eq!(home.read(), CUSTOMIZED.replace("Name=Mine", "Name=Renamed"));
}

#[test]
fn an_icon_edited_by_hand_is_left_alone() {
    let home = Home::new(Some(CUSTOMIZED), None);
    home.apply(FIRST);
    home.edit(&format!("Icon={FIRST}"), "Icon=by-hand");
    home.reset();
    assert_eq!(
        home.read(),
        CUSTOMIZED.replace("Icon=/home/me/star.png", "Icon=by-hand")
    );
}

#[test]
fn an_icon_edited_by_hand_becomes_the_original_of_the_next_change() {
    let home = Home::new(Some(CUSTOMIZED), None);
    home.apply(FIRST);
    home.edit(&format!("Icon={FIRST}"), "Icon=by-hand");
    home.apply(SECOND);
    home.reset();
    assert_eq!(
        home.read(),
        CUSTOMIZED.replace("Icon=/home/me/star.png", "Icon=by-hand")
    );
}

/// What a version that recorded no original left behind.
fn legacy(source: &str) -> String {
    source.replacen("Icon=amby-notes\n", &format!("Icon={FIRST}\n"), 1)
}

#[test]
fn a_legacy_copy_of_the_system_launcher_is_removed() {
    for changed_again in [false, true] {
        let home = Home::new(Some(&legacy(SYSTEM)), Some(SYSTEM));
        if changed_again {
            home.apply(SECOND);
        }
        assert_eq!(home.reset(), Applied);
        assert!(!home.launcher().exists());
    }
}

#[test]
fn a_legacy_override_takes_the_system_icon_or_the_packaged_name() {
    let user = legacy(SYSTEM).replace("Exec=amby", "Exec=amby --mine");
    let system = SYSTEM.replace("Icon=amby-notes\n", "Icon=packaged\n");
    for (system, expected) in [(Some(system.as_str()), "packaged"), (None, "amby-notes")] {
        let home = Home::new(Some(&user), system);
        home.reset();
        assert_eq!(
            home.read(),
            user.replace(&format!("Icon={FIRST}"), &format!("Icon={expected}"))
        );
    }
}

#[test]
fn a_legacy_line_added_to_an_action_is_removed() {
    let original = "[Desktop Entry]\nName=Amby\n\n[Desktop Action new]\nName=New\n";
    let home = Home::new(Some(&format!("{original}Icon={FIRST}\n")), None);
    home.reset();
    assert_eq!(home.read(), original);
}

#[test]
fn a_failed_write_keeps_the_original_and_the_icon_in_use() {
    for after_publish in [false, true] {
        let home = Home::new(Some(CUSTOMIZED), None);
        home.apply(FIRST);
        let changed = home.read();

        // The icon file is the first write, the launcher the second.
        inject_nth_atomic_write_failure(2, after_publish);
        let status = home.apply(SECOND);
        clear_atomic_write_failure();
        assert_eq!(status, PermissionDenied);
        assert!(home.has_icon_file(FIRST));
        if !after_publish {
            assert_eq!(home.read(), changed);
        }

        let before_reset = home.read();
        inject_nth_atomic_write_failure(1, after_publish);
        let status = home.reset();
        clear_atomic_write_failure();
        assert_eq!(status, PermissionDenied);
        assert!(home.has_icon_file(FIRST));
        if !after_publish {
            assert_eq!(home.read(), before_reset);
        }

        assert_eq!(home.reset(), Applied);
        assert_eq!(home.read(), CUSTOMIZED);
    }
}

#[test]
fn a_launcher_that_was_never_changed_is_not_touched() {
    let home = Home::new(Some(CUSTOMIZED), Some(SYSTEM));
    assert_eq!(home.reset(), Applied);
    assert_eq!(home.read(), CUSTOMIZED);
}

#[test]
fn reset_reports_whether_launcher_or_icon_changed() {
    let home = Home::new(Some(CUSTOMIZED), None);
    let noop = reset_with_changes(&home.data, std::slice::from_ref(&home.system));
    assert_eq!(noop.status, Applied);
    assert!(!noop.desktop_changed && !noop.icons_changed);

    assert_eq!(home.apply(FIRST), Applied);
    let changed = reset_with_changes(&home.data, std::slice::from_ref(&home.system));
    assert_eq!(changed.status, Applied);
    assert!(changed.desktop_changed && changed.icons_changed);

    let second = reset_with_changes(&home.data, std::slice::from_ref(&home.system));
    assert_eq!(second.status, Applied);
    assert!(!second.desktop_changed && !second.icons_changed);
}
