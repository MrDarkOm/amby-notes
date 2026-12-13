//! Edits of one heading section of a note: add text at its end, replace its body, or tick and
//! untick checklist items in it. Only the bytes of the change are written; everything else,
//! including the BOM, the header and the line endings, stays as it was read.

#[cfg(test)]
use crate::frontmatter;
use crate::note_outline::locate;

/// What to do with the section found by its heading.
pub enum SectionEdit<'a> {
    /// New lines after the last non-blank line of the section, subsections included.
    Append(&'a str),
    /// The body under the heading (subsections included) becomes this text.
    Replace(&'a str),
    /// Tick or untick checklist items by their 1-based position among the section's items.
    Items {
        check: &'a [usize],
        uncheck: &'a [usize],
    },
}

pub fn apply(
    source: &str,
    heading: &str,
    occurrence: Option<usize>,
    edit: &SectionEdit<'_>,
) -> Result<String, &'static str> {
    let found = locate(source, heading, occurrence)?;
    if found.has_unclosed_block {
        return Err("unsupportedMarkdown");
    }
    let eol = if source.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let lines = &found.lines;
    let mut next = String::with_capacity(source.len());
    let join = |range: std::ops::Range<usize>| lines[range].concat();
    let push_tail = |next: &mut String, trailing: usize, has_text: bool| {
        if has_text && found.end < lines.len() {
            next.push_str(eol);
            next.push_str(&join(found.end..lines.len()));
        } else {
            next.push_str(&join(trailing..lines.len()));
        }
    };
    match edit {
        SectionEdit::Append(text) => {
            let text = text_block(text, eol);
            if text.is_empty() {
                return Ok(source.to_owned());
            }
            let last = (found.start + 1..found.end)
                .rev()
                .find(|&index| !is_blank(lines[index]))
                .unwrap_or(found.start);
            next.push_str(&join(0..last + 1));
            if !has_eol(lines[last]) {
                next.push_str(eol);
            }
            if last == found.start {
                next.push_str(eol);
            }
            next.push_str(&text);
            push_tail(&mut next, last + 1, true);
        }
        SectionEdit::Replace(text) => {
            let text = text_block(text, eol);
            let body = found.start + 1..found.end;
            let first = body.clone().find(|&index| !is_blank(lines[index]));
            next.push_str(&join(0..found.start + 1));
            match first {
                None => {
                    if !has_eol(lines[found.start]) {
                        next.push_str(eol);
                    }
                    let body_start = found.start + 1;
                    let trailing = if body_start < found.end {
                        next.push_str(lines[body_start]);
                        body_start + 1
                    } else {
                        next.push_str(eol);
                        body_start
                    };
                    next.push_str(&text);
                    push_tail(&mut next, trailing, !text.is_empty());
                }
                Some(first) => {
                    let last = body
                        .rev()
                        .find(|&index| !is_blank(lines[index]))
                        .unwrap_or(first);
                    next.push_str(&join(found.start + 1..first));
                    let tail_closed = has_eol(lines[last]) || last + 1 < lines.len();
                    next.push_str(if tail_closed {
                        &text
                    } else {
                        text.trim_end_matches(['\r', '\n'])
                    });
                    push_tail(&mut next, last + 1, !text.is_empty());
                }
            }
        }
        SectionEdit::Items { check, uncheck } => {
            if check
                .iter()
                .chain(uncheck.iter())
                .any(|position| !(1..=found.tasks.len()).contains(position))
            {
                return Err("itemNotFound");
            }
            next.push_str(source);
            for (index, offset) in found.tasks.into_iter().enumerate() {
                let position = index + 1;
                let wanted = match (check.contains(&position), uncheck.contains(&position)) {
                    (true, false) => "x",
                    (false, true) => " ",
                    (true, true) => return Err("invalidArguments"),
                    (false, false) => continue,
                };
                let checked = matches!(source.as_bytes()[offset], b'x' | b'X');
                // An item already in the wanted state keeps its bytes.
                if (wanted == "x") != checked {
                    next.replace_range(offset..offset + 1, wanted);
                }
            }
        }
    }
    Ok(next)
}

fn is_blank(line: &str) -> bool {
    line.trim().is_empty()
}

fn has_eol(line: &str) -> bool {
    line.ends_with('\n')
}

/// The text with the note's line endings and exactly one at its end; nothing for an empty text.
fn text_block(text: &str, eol: &str) -> String {
    let text = text
        .strip_prefix('\u{feff}')
        .unwrap_or(text)
        .replace("\r\n", "\n");
    let Some(last_text) = text.rfind(|ch: char| !ch.is_whitespace()) else {
        return String::new();
    };
    let end = text[last_text..]
        .find('\n')
        .map_or(text.len(), |offset| last_text + offset);
    format!("{}{eol}", text[..end].replace('\n', eol))
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOTE: &str = "---\ntitle: x\n---\n# Task\nintro\n\n## Acceptance criteria\n\n- [ ] one\n- [x] two\n- [ ] three\n\n## Notes\n\nold\n";

    fn run(note: &str, heading: &str, edit: SectionEdit<'_>) -> Result<String, &'static str> {
        apply(note, heading, None, &edit)
    }

    #[test]
    fn append_goes_after_the_last_line_and_keeps_the_blank_line_before_the_next_heading() {
        let next = run(
            NOTE,
            "Acceptance criteria",
            SectionEdit::Append("- [ ] four"),
        )
        .unwrap();
        assert_eq!(
            next,
            NOTE.replace("- [ ] three\n", "- [ ] three\n- [ ] four\n")
        );
        let last = run(NOTE, "Notes", SectionEdit::Append("more\n")).unwrap();
        assert_eq!(last, format!("{NOTE}more\n"));
    }

    #[test]
    fn append_to_an_empty_section_leaves_a_blank_line_after_the_heading() {
        let next = run("## A\n## B\nx\n", "A", SectionEdit::Append("text")).unwrap();
        assert_eq!(next, "## A\n\ntext\n\n## B\nx\n");
        let eof = run("## A", "A", SectionEdit::Append("text")).unwrap();
        assert_eq!(eof, "## A\n\ntext\n");
    }

    #[test]
    fn text_edits_leave_one_blank_line_before_the_next_heading() {
        for eol in ["\n", "\r\n"] {
            for tail in ["", "\n", "\n\n\n"] {
                let note = format!("## A\nold\n{tail}## B\nnext\n").replace('\n', eol);
                for payload in ["new", "new\n", "new\n\n", "new\r\n\r\n"] {
                    for (edit, expected) in [
                        (SectionEdit::Replace(payload), "## A\nnew\n\n## B\nnext\n"),
                        (
                            SectionEdit::Append(payload),
                            "## A\nold\nnew\n\n## B\nnext\n",
                        ),
                    ] {
                        assert_eq!(run(&note, "A", edit).unwrap(), expected.replace('\n', eol));
                    }
                }
            }
        }
        let last = "## A\nold\n";
        assert_eq!(
            run(last, "A", SectionEdit::Replace("new\n\n")).unwrap(),
            "## A\nnew\n"
        );
        assert_eq!(
            run(last, "A", SectionEdit::Append("new\n\n")).unwrap(),
            "## A\nold\nnew\n"
        );
    }

    #[test]
    fn checking_an_item_that_is_already_checked_keeps_its_bytes() {
        let note = "## A\n- [X] done\n- [ ] open\n";
        let next = run(
            note,
            "A",
            SectionEdit::Items {
                check: &[1, 2],
                uncheck: &[],
            },
        )
        .unwrap();
        assert_eq!(next, "## A\n- [X] done\n- [x] open\n");
    }

    #[test]
    fn append_after_a_final_line_without_a_terminator_starts_a_new_line() {
        let next = run("## A\nx", "A", SectionEdit::Append("y")).unwrap();
        assert_eq!(next, "## A\nx\ny\n");
    }

    #[test]
    fn replace_keeps_the_heading_and_the_blank_lines_around_the_body() {
        let next = run(NOTE, "Notes", SectionEdit::Replace("new text")).unwrap();
        assert_eq!(next, NOTE.replace("old\n", "new text\n"));
        let mid = run(
            NOTE,
            "Acceptance criteria",
            SectionEdit::Replace("- [ ] a\n- [ ] b\n"),
        )
        .unwrap();
        assert!(
            mid.contains("## Acceptance criteria\n\n- [ ] a\n- [ ] b\n\n## Notes\n"),
            "{mid}"
        );
        assert!(mid.starts_with("---\ntitle: x\n---\n# Task\nintro\n"));
    }

    #[test]
    fn replace_fills_an_empty_section() {
        let next = run("## A\n## B\nx\n", "A", SectionEdit::Replace("text")).unwrap();
        assert_eq!(next, "## A\n\ntext\n\n## B\nx\n");
        let spaced = run("## A\n\n## B\n", "A", SectionEdit::Replace("text")).unwrap();
        assert_eq!(spaced, "## A\n\ntext\n\n## B\n");
    }

    #[test]
    fn a_section_edit_keeps_the_bom_and_the_crlf_line_endings() {
        let note = "\u{feff}---\r\ntitle: x\r\n---\r\n## A\r\n\r\n- [ ] one\r\n\r\n## B\r\nb\r\n";
        let appended = run(note, "A", SectionEdit::Append("- [ ] two\n")).unwrap();
        assert_eq!(
            appended,
            "\u{feff}---\r\ntitle: x\r\n---\r\n## A\r\n\r\n- [ ] one\r\n- [ ] two\r\n\r\n## B\r\nb\r\n"
        );
        let replaced = run(note, "B", SectionEdit::Replace("x\ny")).unwrap();
        assert!(replaced.ends_with("## B\r\nx\r\ny\r\n"), "{replaced:?}");
        let ticked = run(
            note,
            "A",
            SectionEdit::Items {
                check: &[1],
                uncheck: &[],
            },
        )
        .unwrap();
        assert_eq!(ticked, note.replace("[ ] one", "[x] one"));
    }

    #[test]
    fn replacement_respects_html_comments_and_setext_boundaries() {
        let note = "# Plan\nold\n<!--\n# Hidden\n-->\nvisible content\n\nNext\n====\nkeep\n";
        assert_eq!(
            run(note, "Plan", SectionEdit::Replace("new")).unwrap(),
            "# Plan\nnew\n\nNext\n====\nkeep\n",
        );
    }

    #[test]
    fn checklist_uses_markdown_items_and_skips_indented_code() {
        let note = "# Checklist\r\n\r\n    - [ ] code\r\n\r\n- [ ] éditer\r\n  - [ ] nested\r\n";
        assert_eq!(
            run(
                note,
                "Checklist",
                SectionEdit::Items {
                    check: &[1, 2],
                    uncheck: &[]
                }
            )
            .unwrap(),
            note.replace("[ ] éditer", "[x] éditer")
                .replace("[ ] nested", "[x] nested"),
        );
    }

    #[test]
    fn append_refuses_an_unterminated_block_in_the_section() {
        for note in ["# Plan\n<!--\nhidden\n", "# Plan\n```text\ncode\n"] {
            assert!(run(note, "Plan", SectionEdit::Append("new")).is_err());
        }
    }

    #[test]
    fn items_are_counted_in_the_section_only_and_outside_code() {
        let note = "- [ ] outside\n## A\n```\n- [ ] code\n```\n- [ ] one\n  - [x] nested\n1. [ ] numbered\n* [X] star\n- [ ]no space\n## B\n- [ ] other\n";
        let ticked = run(
            note,
            "A",
            SectionEdit::Items {
                check: &[1, 3],
                uncheck: &[2],
            },
        )
        .unwrap();
        assert_eq!(
            ticked,
            "- [ ] outside\n## A\n```\n- [ ] code\n```\n- [x] one\n  - [ ] nested\n1. [x] numbered\n* [X] star\n- [ ]no space\n## B\n- [ ] other\n"
        );
        assert_eq!(
            run(
                note,
                "A",
                SectionEdit::Items {
                    check: &[5],
                    uncheck: &[]
                }
            ),
            Err("itemNotFound")
        );
        assert_eq!(
            run(
                note,
                "A",
                SectionEdit::Items {
                    check: &[],
                    uncheck: &[0]
                }
            ),
            Err("itemNotFound")
        );
        // An item already in the wanted state changes nothing.
        let same = run(
            note,
            "A",
            SectionEdit::Items {
                check: &[2],
                uncheck: &[],
            },
        )
        .unwrap();
        assert_eq!(same, note);
    }

    #[test]
    fn a_missing_or_repeated_heading_is_refused() {
        assert_eq!(
            run(NOTE, "Nope", SectionEdit::Append("x")),
            Err("headingNotFound")
        );
        let twice = "## A\n1\n## A\n2\n";
        assert_eq!(
            run(twice, "A", SectionEdit::Append("x")),
            Err("headingNotUnique")
        );
        assert_eq!(
            apply(twice, "A", Some(2), &SectionEdit::Append("x")).unwrap(),
            "## A\n1\n## A\n2\nx\n"
        );
    }

    #[test]
    fn the_header_is_never_the_target() {
        let note = "---\n# not heading: 1\n---\n## A\nx\n";
        assert_eq!(
            run(note, "not heading: 1", SectionEdit::Append("y")),
            Err("headingNotFound")
        );
        assert!(
            frontmatter::parse_markdown(&run(note, "A", SectionEdit::Append("y")).unwrap())
                .has_frontmatter
        );
    }
}
