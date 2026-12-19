//! Which note every `[[link]]` resolves to, after a full sync and after incremental batches.
//! Full resolution may change how it writes, never what it leaves in `links`.

use rusqlite::{params, Connection};
use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use ulid::Ulid;

use super::connection::open_connection;
use super::links::{build_note_lookup, resolve_links};
use super::sync::sync_vault;
use super::sync_paths::sync_paths;

const ID_PREFIX: &str = "01ARZ3NDEKTSV4RRFFQ69G5F";

struct TempVault(PathBuf);

impl TempVault {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("amby-link-resolution-{}", Ulid::generate()));
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }

    fn note(&self, path: &str, number: u32, title: Option<&str>, body: &str) {
        let title = title.map_or(String::new(), |title| format!("amby-title: {title}\n"));
        let target = self.0.join(path);
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        fs::write(
            target,
            format!("---\namby-id: {ID_PREFIX}{number:02}\n{title}---\n{body}"),
        )
        .unwrap();
    }

    fn apply(&self, conn: &Connection, paths: &[&str]) {
        let changed: HashSet<PathBuf> = paths.iter().map(|path| self.0.join(path)).collect();
        assert!(
            sync_paths(conn, &self.0, &changed).unwrap().is_some(),
            "the batch must stay on the incremental path"
        );
    }
}

impl Drop for TempVault {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// The whole `links` table, ordered, with the common id prefix shortened to `#`.
fn links_table(conn: &Connection) -> Vec<String> {
    let mut statement = conn
        .prepare(
            "SELECT note_id, raw, target, label, target_note_id FROM links
             ORDER BY note_id, raw, target, label, target_note_id",
        )
        .unwrap();
    statement
        .query_map([], |row| {
            Ok([
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, Option<String>>(4)?
                    .unwrap_or_else(|| "-".to_string()),
            ]
            .join(" ; ")
            .replace(ID_PREFIX, "#"))
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// Full resolution as it was first written: clear every row, then set each one that is found.
fn reference_resolution(conn: &Connection) -> Vec<String> {
    let tx = conn.unchecked_transaction().unwrap();
    let lookup = build_note_lookup(&tx).unwrap();
    tx.execute("UPDATE links SET target_note_id = NULL", [])
        .unwrap();
    let links: Vec<(i64, String)> = tx
        .prepare("SELECT rowid, target FROM links")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    for (rowid, target) in links {
        if let Some(id) = lookup.get(&target) {
            tx.execute(
                "UPDATE links SET target_note_id = ?1 WHERE rowid = ?2",
                params![id, rowid],
            )
            .unwrap();
        }
    }
    let table = links_table(&tx);
    tx.rollback().unwrap();
    table
}

fn mixed_vault() -> TempVault {
    let vault = TempVault::new();
    vault.note(
        "Source.md",
        1,
        Some("Source"),
        "[[Alpha Title]] [[ALPHA TITLE|shout]] [[Alpha Title#Head]] [[Alpha Title^block]]\n\
         ![[Alpha Title]] [[alpha]] [[sub/Beta]] [[sub/Beta.md]] [[sub\\Beta|back]] [[Beta]]\n\
         [[Twin]] [[Gamma]] [[Ally]] [[ПРИВЕТ МИР]] [[Éclair#x|cake]] [[Nowhere]] [[Copied]]\n",
    );
    vault.note("alpha.md", 2, Some("Alpha Title"), "[[Source]]\n");
    vault.note("sub/Beta.md", 3, None, "# Sub beta\n\n[[Beta]]\n");
    vault.note("other/Beta.md", 4, None, "# Other beta\n\n[[sub/beta]]\n");
    vault.note("one.md", 5, Some("Twin"), "[[Twin]]\n");
    vault.note("two.md", 6, Some("Twin"), "plain\n");
    vault.note("Gamma.md", 7, Some("Gamma file"), "plain\n");
    vault.note("zeta.md", 8, Some("Gamma"), "plain\n");
    vault.note("aliased.md", 9, Some("Aliased"), "plain\n");
    vault.note("Привет Мир.md", 10, None, "# Заголовок\n");
    vault.note("sweet.md", 11, Some("éclair"), "plain\n");
    vault.note("Copied.md", 12, Some("Copied"), "[[Alpha Title]]\n");
    // The same id in a second file: it is indexed under a path key.
    vault.note("zz-copy.md", 12, Some("Copied"), "[[Source]]\n");
    vault
}

#[test]
fn full_and_incremental_resolution_are_pinned() {
    let vault = mixed_vault();
    let conn = open_connection(&vault.0).unwrap();
    let mut snapshots = Vec::new();
    let mut record = |step: &str, conn: &Connection| {
        snapshots.push(format!("== {step}"));
        snapshots.extend(links_table(conn));
    };

    sync_vault(&conn, &vault.0).unwrap();
    assert_eq!(links_table(&conn), reference_resolution(&conn));
    record("full", &conn);

    // A missing target appears.
    vault.note("Nowhere.md", 13, None, "[[Source]] [[Later]]\n");
    vault.apply(&conn, &["Nowhere.md"]);
    record("added", &conn);

    // A target is renamed.
    fs::rename(vault.0.join("sub/Beta.md"), vault.0.join("sub/Delta.md")).unwrap();
    vault.apply(&conn, &["sub/Beta.md", "sub/Delta.md"]);
    record("renamed", &conn);

    // A target is deleted, and a note with the same name as another appears in a subfolder.
    fs::remove_file(vault.0.join("alpha.md")).unwrap();
    vault.note("sub/Gamma.md", 14, None, "[[Gamma]] [[sub/gamma]]\n");
    vault.apply(&conn, &["alpha.md", "sub/Gamma.md"]);
    record("deleted", &conn);

    // A full pass over an index that already holds resolved links.
    vault.note("Later.md", 15, Some("Twin"), "[[Nowhere]]\n");
    sync_vault(&conn, &vault.0).unwrap();
    assert_eq!(links_table(&conn), reference_resolution(&conn));
    record("full again", &conn);

    let actual = snapshots.join("\n");
    assert_eq!(actual, EXPECTED.trim(), "\n{actual}\n");
}

/// Deterministic pseudo-random numbers (xorshift), so a failure repeats.
fn next(state: &mut u64) -> usize {
    *state ^= *state << 13;
    *state ^= *state >> 7;
    *state ^= *state << 17;
    (*state % 1_000_003) as usize
}

fn generated_vault() -> TempVault {
    const NAMES: [&str; 6] = ["Note", "Ärger", "план", "Index", "ΣΟΦΙΑ", "Daily"];
    const FOLDERS: [&str; 3] = ["", "a/", "b/c/"];
    let vault = TempVault::new();
    let mut state = 0x9E37_79B9_7F4A_7C15_u64;
    for number in 0..90_u32 {
        let name = format!("{} {}", NAMES[next(&mut state) % NAMES.len()], number % 17);
        let folder = FOLDERS[number as usize % FOLDERS.len()];
        let mut path = format!("{folder}{name}.md");
        if vault.0.join(&path).exists() {
            path = format!("{folder}{name} ({number}).md");
        }
        let title = (number % 4 == 0).then(|| format!("Title {}", number % 7));
        let mut body = String::new();
        for _ in 0..8 {
            let word = NAMES[next(&mut state) % NAMES.len()];
            let index = next(&mut state) % 20;
            let base = match next(&mut state) % 5 {
                0 => format!("{word} {index}"),
                1 => format!("{word} {index}").to_uppercase(),
                2 => format!(
                    "{}{word} {index}",
                    FOLDERS[next(&mut state) % FOLDERS.len()]
                ),
                3 => format!("Title {}", index % 9),
                _ => format!("missing {index}"),
            };
            let suffix = ["", "#Head", "^block", "|alias", ".md"][next(&mut state) % 5];
            body.push_str(&format!("[[{base}{suffix}]] "));
        }
        vault.note(&path, number, title.as_deref(), &body);
    }
    vault
}

#[test]
fn full_resolution_replaces_any_previous_targets() {
    let vault = generated_vault();
    let conn = open_connection(&vault.0).unwrap();
    sync_vault(&conn, &vault.0).unwrap();
    let expected = reference_resolution(&conn);
    assert!(expected.iter().any(|row| row.ends_with(" ; -")));
    assert!(expected.iter().any(|row| !row.ends_with(" ; -")));
    assert_eq!(links_table(&conn), expected);

    // Stale state of every kind: a wrong note, no note where there is one, a note where none is.
    conn.execute(
        "UPDATE links SET target_note_id = CASE rowid % 3
             WHEN 0 THEN NULL
             WHEN 1 THEN (SELECT id FROM notes ORDER BY id LIMIT 1)
             ELSE target_note_id END",
        [],
    )
    .unwrap();
    assert_ne!(links_table(&conn), expected);
    resolve_links(&conn).unwrap();
    assert_eq!(links_table(&conn), expected);
}

#[test]
fn resolving_a_resolved_index_writes_nothing() {
    let vault = mixed_vault();
    let conn = open_connection(&vault.0).unwrap();
    sync_vault(&conn, &vault.0).unwrap();
    let before = conn.total_changes();
    resolve_links(&conn).unwrap();
    assert_eq!(conn.total_changes(), before);
}

const EXPECTED: &str = r#"
== full
#01 ; ALPHA TITLE|shout ; alpha title ; shout ; #02
#01 ; Ally ; ally ; Ally ; -
#01 ; Alpha Title ; alpha title ; Alpha Title ; #02
#01 ; Alpha Title ; alpha title ; Alpha Title ; #02
#01 ; Alpha Title#Head ; alpha title ; Alpha Title#Head ; #02
#01 ; Alpha Title^block ; alpha title ; Alpha Title^block ; #02
#01 ; Beta ; beta ; Beta ; #03
#01 ; Copied ; copied ; Copied ; amby-conflict:#12:zz-copy.md
#01 ; Gamma ; gamma ; Gamma ; #08
#01 ; Nowhere ; nowhere ; Nowhere ; -
#01 ; Twin ; twin ; Twin ; #06
#01 ; alpha ; alpha ; alpha ; #02
#01 ; sub/Beta ; sub/beta ; sub/Beta ; #03
#01 ; sub/Beta.md ; sub/beta ; sub/Beta.md ; #03
#01 ; sub\Beta|back ; sub/beta ; back ; #03
#01 ; Éclair#x|cake ; éclair ; cake ; #11
#01 ; ПРИВЕТ МИР ; привет мир ; ПРИВЕТ МИР ; #10
#02 ; Source ; source ; Source ; #01
#03 ; Beta ; beta ; Beta ; #03
#04 ; sub/beta ; sub/beta ; sub/beta ; #03
#05 ; Twin ; twin ; Twin ; #06
#12 ; Alpha Title ; alpha title ; Alpha Title ; #02
amby-conflict:#12:zz-copy.md ; Source ; source ; Source ; #01
== added
#01 ; ALPHA TITLE|shout ; alpha title ; shout ; #02
#01 ; Ally ; ally ; Ally ; -
#01 ; Alpha Title ; alpha title ; Alpha Title ; #02
#01 ; Alpha Title ; alpha title ; Alpha Title ; #02
#01 ; Alpha Title#Head ; alpha title ; Alpha Title#Head ; #02
#01 ; Alpha Title^block ; alpha title ; Alpha Title^block ; #02
#01 ; Beta ; beta ; Beta ; #03
#01 ; Copied ; copied ; Copied ; amby-conflict:#12:zz-copy.md
#01 ; Gamma ; gamma ; Gamma ; #08
#01 ; Nowhere ; nowhere ; Nowhere ; #13
#01 ; Twin ; twin ; Twin ; #06
#01 ; alpha ; alpha ; alpha ; #02
#01 ; sub/Beta ; sub/beta ; sub/Beta ; #03
#01 ; sub/Beta.md ; sub/beta ; sub/Beta.md ; #03
#01 ; sub\Beta|back ; sub/beta ; back ; #03
#01 ; Éclair#x|cake ; éclair ; cake ; #11
#01 ; ПРИВЕТ МИР ; привет мир ; ПРИВЕТ МИР ; #10
#02 ; Source ; source ; Source ; #01
#03 ; Beta ; beta ; Beta ; #03
#04 ; sub/beta ; sub/beta ; sub/beta ; #03
#05 ; Twin ; twin ; Twin ; #06
#12 ; Alpha Title ; alpha title ; Alpha Title ; #02
#13 ; Later ; later ; Later ; -
#13 ; Source ; source ; Source ; #01
amby-conflict:#12:zz-copy.md ; Source ; source ; Source ; #01
== renamed
#01 ; ALPHA TITLE|shout ; alpha title ; shout ; #02
#01 ; Ally ; ally ; Ally ; -
#01 ; Alpha Title ; alpha title ; Alpha Title ; #02
#01 ; Alpha Title ; alpha title ; Alpha Title ; #02
#01 ; Alpha Title#Head ; alpha title ; Alpha Title#Head ; #02
#01 ; Alpha Title^block ; alpha title ; Alpha Title^block ; #02
#01 ; Beta ; beta ; Beta ; -
#01 ; Copied ; copied ; Copied ; amby-conflict:#12:zz-copy.md
#01 ; Gamma ; gamma ; Gamma ; #08
#01 ; Nowhere ; nowhere ; Nowhere ; #13
#01 ; Twin ; twin ; Twin ; #06
#01 ; alpha ; alpha ; alpha ; #02
#01 ; sub/Beta ; sub/beta ; sub/Beta ; -
#01 ; sub/Beta.md ; sub/beta ; sub/Beta.md ; -
#01 ; sub\Beta|back ; sub/beta ; back ; -
#01 ; Éclair#x|cake ; éclair ; cake ; #11
#01 ; ПРИВЕТ МИР ; привет мир ; ПРИВЕТ МИР ; #10
#02 ; Source ; source ; Source ; #01
#03 ; Beta ; beta ; Beta ; #04
#04 ; sub/beta ; sub/beta ; sub/beta ; -
#05 ; Twin ; twin ; Twin ; #06
#12 ; Alpha Title ; alpha title ; Alpha Title ; #02
#13 ; Later ; later ; Later ; -
#13 ; Source ; source ; Source ; #01
amby-conflict:#12:zz-copy.md ; Source ; source ; Source ; #01
== deleted
#01 ; ALPHA TITLE|shout ; alpha title ; shout ; -
#01 ; Ally ; ally ; Ally ; -
#01 ; Alpha Title ; alpha title ; Alpha Title ; -
#01 ; Alpha Title ; alpha title ; Alpha Title ; -
#01 ; Alpha Title#Head ; alpha title ; Alpha Title#Head ; -
#01 ; Alpha Title^block ; alpha title ; Alpha Title^block ; -
#01 ; Beta ; beta ; Beta ; -
#01 ; Copied ; copied ; Copied ; amby-conflict:#12:zz-copy.md
#01 ; Gamma ; gamma ; Gamma ; #14
#01 ; Nowhere ; nowhere ; Nowhere ; #13
#01 ; Twin ; twin ; Twin ; #06
#01 ; alpha ; alpha ; alpha ; -
#01 ; sub/Beta ; sub/beta ; sub/Beta ; -
#01 ; sub/Beta.md ; sub/beta ; sub/Beta.md ; -
#01 ; sub\Beta|back ; sub/beta ; back ; -
#01 ; Éclair#x|cake ; éclair ; cake ; #11
#01 ; ПРИВЕТ МИР ; привет мир ; ПРИВЕТ МИР ; #10
#03 ; Beta ; beta ; Beta ; #04
#04 ; sub/beta ; sub/beta ; sub/beta ; -
#05 ; Twin ; twin ; Twin ; #06
#12 ; Alpha Title ; alpha title ; Alpha Title ; -
#13 ; Later ; later ; Later ; -
#13 ; Source ; source ; Source ; #01
#14 ; Gamma ; gamma ; Gamma ; #14
#14 ; sub/gamma ; sub/gamma ; sub/gamma ; #14
amby-conflict:#12:zz-copy.md ; Source ; source ; Source ; #01
== full again
#01 ; ALPHA TITLE|shout ; alpha title ; shout ; -
#01 ; Ally ; ally ; Ally ; -
#01 ; Alpha Title ; alpha title ; Alpha Title ; -
#01 ; Alpha Title ; alpha title ; Alpha Title ; -
#01 ; Alpha Title#Head ; alpha title ; Alpha Title#Head ; -
#01 ; Alpha Title^block ; alpha title ; Alpha Title^block ; -
#01 ; Beta ; beta ; Beta ; #04
#01 ; Copied ; copied ; Copied ; amby-conflict:#12:zz-copy.md
#01 ; Gamma ; gamma ; Gamma ; #14
#01 ; Nowhere ; nowhere ; Nowhere ; #13
#01 ; Twin ; twin ; Twin ; #15
#01 ; alpha ; alpha ; alpha ; -
#01 ; sub/Beta ; sub/beta ; sub/Beta ; -
#01 ; sub/Beta.md ; sub/beta ; sub/Beta.md ; -
#01 ; sub\Beta|back ; sub/beta ; back ; -
#01 ; Éclair#x|cake ; éclair ; cake ; #11
#01 ; ПРИВЕТ МИР ; привет мир ; ПРИВЕТ МИР ; #10
#03 ; Beta ; beta ; Beta ; #04
#04 ; sub/beta ; sub/beta ; sub/beta ; -
#05 ; Twin ; twin ; Twin ; #15
#12 ; Alpha Title ; alpha title ; Alpha Title ; -
#13 ; Later ; later ; Later ; #15
#13 ; Source ; source ; Source ; #01
#14 ; Gamma ; gamma ; Gamma ; #14
#14 ; sub/gamma ; sub/gamma ; sub/gamma ; #14
#15 ; Nowhere ; nowhere ; Nowhere ; #13
amby-conflict:#12:zz-copy.md ; Source ; source ; Source ; #01
"#;
