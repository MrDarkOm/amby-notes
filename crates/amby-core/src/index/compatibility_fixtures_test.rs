#[cfg(test)]
mod tests {
    use crate::frontmatter::parse_markdown;
    use crate::index::links::{extract_links, protected_markdown_ranges};
    use crate::index::tags::extract_tags;
    use crate::index::{db_path, load_vault, open_connection, read_note, write_note_filesystem};
    use serde::Deserialize;
    use std::fs;
    use std::path::{Path, PathBuf};
    use ulid::Ulid;

    #[derive(Debug, Deserialize, PartialEq, Eq)]
    #[serde(rename_all = "camelCase")]
    struct ExpectedLink {
        raw: String,
        target: String,
        label: String,
    }

    #[derive(Debug, Deserialize, PartialEq, Eq)]
    struct ExcludedRegion {
        from: usize,
        to: usize,
    }

    #[derive(Debug, Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct CompatibilityFixture {
        name: String,
        markdown: String,
        expected_tags: Vec<String>,
        expected_links: Vec<ExpectedLink>,
        excluded_regions: Vec<ExcludedRegion>,
    }

    fn copy_tree(source: &Path, target: &Path) {
        fs::create_dir_all(target).unwrap();
        for entry in fs::read_dir(source).unwrap() {
            let entry = entry.unwrap();
            let destination = target.join(entry.file_name());
            if entry.file_type().unwrap().is_dir() {
                copy_tree(&entry.path(), &destination);
            } else {
                fs::copy(entry.path(), destination).unwrap();
            }
        }
    }

    #[test]
    fn test_shared_markdown_compatibility_fixtures() {
        let json_str = include_str!("../../../../tests/fixtures/markdown-compatibility.json");
        let fixtures: Vec<CompatibilityFixture> = serde_json::from_str(json_str)
            .expect("failed to parse shared markdown compatibility fixtures");

        for fixture in fixtures {
            // 1. Excluded regions
            let protected = protected_markdown_ranges(&fixture.markdown);
            let expected_regions: Vec<(usize, usize)> = fixture
                .excluded_regions
                .iter()
                .map(|r| (r.from, r.to))
                .collect();
            assert_eq!(
                protected, expected_regions,
                "failed excluded regions for fixture '{}'",
                fixture.name
            );

            // 2. Tags
            let parsed = parse_markdown(&fixture.markdown);
            let mut actual_tags = extract_tags(&parsed.body, &parsed.frontmatter_tags);
            actual_tags.sort();
            let mut expected_tags = fixture.expected_tags.clone();
            expected_tags.sort();
            assert_eq!(
                actual_tags, expected_tags,
                "failed tags for fixture '{}'",
                fixture.name
            );

            // 3. Wiki links
            let links = extract_links(&fixture.markdown);
            let actual_links: Vec<ExpectedLink> = links
                .into_iter()
                .map(|(raw, target, label)| ExpectedLink { raw, target, label })
                .collect();
            assert_eq!(
                actual_links, fixture.expected_links,
                "failed wiki links for fixture '{}'",
                fixture.name
            );
        }
    }

    #[test]
    fn compatibility_byte_fixtures_have_real_crlf_and_bom() {
        let source = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../tests/fixtures/compatibility-vault");
        let crlf = fs::read(source.join("CRLF.md")).unwrap();
        assert!(crlf.windows(2).any(|pair| pair == b"\r\n"));
        assert!(!String::from_utf8(crlf)
            .unwrap()
            .replace("\r\n", "")
            .contains('\n'));
        assert!(fs::read(source.join("BOM.md"))
            .unwrap()
            .starts_with(&[0xef, 0xbb, 0xbf]));
    }

    #[test]
    fn generated_markdown_keeps_link_and_range_offsets_across_protected_spans() {
        for (envelope, newline) in [
            ("", "\n"),
            ("---\nkey: '[[metadata]]'\n---\n", "\n"),
            ("\u{feff}", "\r\n"),
        ] {
            for terminal in [
                "~~~\n[[unclosed]]",
                "````\n[[unclosed]]\n```\n",
                "%%[[unclosed]]",
            ] {
                let mut note = envelope.to_owned();
                let mut ranges = Vec::new();
                if envelope.starts_with("---") {
                    ranges.push((0, envelope.len()));
                }
                let mut links = Vec::new();
                let append_range = |note: &mut String, ranges: &mut Vec<_>, text: &str| {
                    let start = note.len();
                    note.push_str(&text.replace('\n', newline));
                    ranges.push((start, note.len()));
                };
                for i in 0..48 {
                    note.push_str("é漢🙂 ");
                    append_range(&mut note, &mut ranges, "``[[inline]]`still code``");
                    note.push_str(&format!(" ![[Путь {i}.md#part|alias]]{newline}"));
                    links.push((
                        format!("Путь {i}.md#part|alias"),
                        format!("путь {i}"),
                        "alias".to_owned(),
                    ));
                    append_range(&mut note, &mut ranges, "````rust\n```\n[[nested]]\n`````\n");
                    append_range(&mut note, &mut ranges, "~~~~\n~~~\n![[fenced]]\n~~~~\n");
                    note.push_str("<!-- [[html]] --> ");
                    // The index currently sees wiki links in raw HTML comments.
                    links.push(("html".to_owned(), "html".to_owned(), "html".to_owned()));
                    append_range(&mut note, &mut ranges, "%% [[comment]] %%");
                    note.push_str(newline);
                }
                let comment_start = note.len();
                note.push_str(&format!("%% begin{newline}"));
                let fence_start = note.len();
                note.push_str(&format!("~~~{newline}%% [[still fenced]]{newline}"));
                ranges.push((comment_start, fence_start + 3 + newline.len() + 2));
                note.push_str(&format!("~~~{newline}"));
                ranges.push((fence_start, note.len()));
                append_range(&mut note, &mut ranges, terminal);

                assert_eq!(protected_markdown_ranges(&note), ranges);
                assert_eq!(extract_links(&note), links);
            }
        }
    }

    #[test]
    fn compatibility_vault_rebuild_does_not_mutate_sources_and_safe_body_save_preserves_envelope() {
        let source = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../tests/fixtures/compatibility-vault");
        let vault = std::env::temp_dir().join(format!("amby-compatibility-{}", Ulid::generate()));
        copy_tree(&source, &vault);
        let snapshots = fs::read_dir(&vault)
            .unwrap()
            .filter_map(Result::ok)
            .filter(|entry| {
                entry
                    .path()
                    .extension()
                    .is_some_and(|extension| extension == "md")
            })
            .map(|entry| (entry.path(), fs::read(entry.path()).unwrap()))
            .collect::<Vec<_>>();

        let conn = open_connection(&vault).unwrap();
        let first = load_vault(&conn, &vault).unwrap();
        assert_eq!(first.notes.len(), snapshots.len());
        drop(conn);
        fs::remove_file(db_path(&vault)).unwrap();

        let rebuilt = open_connection(&vault).unwrap();
        let second = load_vault(&rebuilt, &vault).unwrap();
        assert_eq!(second.notes.len(), snapshots.len());
        for (path, original) in snapshots {
            let current = fs::read(&path).unwrap();
            if path.ends_with("External canonical ULID.md") {
                // A generic `id` is foreign data: kept byte for byte, while the note gets its own
                // fresh `amby-id` as the first line (CORE-05).
                let text = String::from_utf8(current).unwrap();
                let newline = if original.starts_with(b"---\r\n") {
                    "\r\n"
                } else {
                    "\n"
                };
                let rest = text
                    .strip_prefix(&format!("---{newline}amby-id: "))
                    .unwrap();
                let (assigned, rest) = rest.split_once(newline).unwrap();
                assert!(crate::frontmatter::is_amby_id(assigned));
                assert_ne!(assigned, "01ARZ3NDEKTSV4RRFFQ69G5FAV");
                assert_eq!(format!("---{newline}{rest}").into_bytes(), original);
            } else {
                assert_eq!(current, original);
            }
        }

        let safe = second
            .notes
            .iter()
            .find(|note| note.path.ends_with("Plain Markdown.md"))
            .unwrap();
        let current = read_note(&rebuilt, &vault, &safe.id).unwrap();
        write_note_filesystem(
            &rebuilt,
            &vault,
            &safe.id,
            "# Plain Markdown\n\nEdited known body.\n",
            &current.revision,
        )
        .unwrap();
        let saved = fs::read_to_string(vault.join("Plain Markdown.md")).unwrap();
        let original = fs::read_to_string(source.join("Plain Markdown.md")).unwrap();
        let (envelope, _) = crate::frontmatter::split_frontmatter_envelope(&original).unwrap();
        assert!(saved.starts_with(envelope));
        assert!(saved
            .replace("\r\n", "\n")
            .ends_with("Edited known body.\n"));

        drop(rebuilt);
        assert!(db_path(&vault).exists());
        fs::remove_dir_all(vault).unwrap();
    }
}
