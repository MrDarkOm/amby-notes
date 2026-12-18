//! The tree lists siblings folders first, then by lowercased name. The oracle below is the
//! comparator written out in full, so a cheaper sort cannot drift from it.

use super::*;
use std::path::PathBuf;

fn temp_vault(name: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let path = std::env::temp_dir().join(format!("amby-tree-order-{name}-{nanos}"));
    fs::create_dir_all(&path).unwrap();
    path
}

fn file(path: PathBuf) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, "body").unwrap();
}

fn oracle(dir: &Path) -> Vec<PathBuf> {
    let mut entries: Vec<_> = fs::read_dir(dir)
        .unwrap()
        .map(Result::unwrap)
        .filter(|entry| !is_hidden_tree_name(&entry.file_name().to_string_lossy()))
        .collect();
    entries.sort_by(|left, right| {
        let key = |entry: &fs::DirEntry| {
            (
                entry.path().is_file(),
                entry.file_name().to_string_lossy().to_lowercase(),
            )
        };
        key(left).cmp(&key(right))
    });
    entries.iter().map(fs::DirEntry::path).collect()
}

fn assert_order_everywhere(dir: &Path) -> usize {
    let listed: Vec<_> = read_visible_entries(dir)
        .unwrap()
        .iter()
        .map(fs::DirEntry::path)
        .collect();
    assert_eq!(listed, oracle(dir), "order in {}", dir.display());
    let mut checked = listed.len();
    for path in listed {
        if path.is_dir() && !path.is_symlink() {
            checked += assert_order_everywhere(&path);
        }
    }
    checked
}

#[test]
fn entry_order_matches_the_full_comparator_on_a_mixed_tree() {
    let vault = temp_vault("mixed");
    let names = [
        "zeta",
        "Alpha",
        "beta",
        "Éclair",
        "éclat",
        "ß",
        "SS2",
        "İstanbul",
        "istanbul2",
        "Ярлык",
        "арбуз",
        "Юг",
        "漢字",
        "10",
        "9",
        "_under",
        " space",
        "emoji 🎈",
    ];
    for (index, name) in names.iter().enumerate() {
        if index % 2 == 0 {
            file(vault.join(format!("{name}.md")));
            file(vault.join(format!("dir-{name}/inner.md")));
        } else {
            file(vault.join(format!("{name}/{name}.md")));
            file(vault.join(format!("{name}/Child.canvas")));
            file(vault.join(format!("{name}/a-child.excalidraw")));
            file(vault.join(format!("{name}/Zed/n.md")));
            file(vault.join(format!("note-{name}.MD")));
        }
    }
    file(vault.join(".hidden/x.md"));
    file(vault.join("assets/x.png"));
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        symlink(vault.join("zeta.md"), vault.join("link-to-file")).unwrap();
        symlink(vault.join("Alpha"), vault.join("Link-to-dir")).unwrap();
        symlink(vault.join("missing"), vault.join("link-dangling")).unwrap();
    }
    assert!(assert_order_everywhere(&vault) > 60);
    fs::remove_dir_all(vault).unwrap();
}
