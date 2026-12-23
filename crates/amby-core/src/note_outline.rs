//! The headings of a note and the text under one of them, so that an agent reads a long note by parts.
//!
//! ATX headings (`#` to `######`) count; lines inside fenced code blocks and the YAML header do not.
//! Line numbers are 1-based and count the whole file, header included.

use std::path::Path;

use pulldown_cmark::{CodeBlockKind, Event, Options, Parser, Tag, TagEnd};
use serde_json::{json, Value};

use crate::frontmatter;
use crate::index::read_only::visible_note;

pub const MAX_HEADINGS: usize = 500;
pub const MAX_SECTION_BYTES: usize = 256 * 1024;

#[derive(Debug, PartialEq, Eq)]
struct Heading {
    level: usize,
    text: Option<String>,
    /// 0-based index of the heading line.
    line: usize,
}

fn heading(line: &str) -> Option<(usize, String)> {
    let trimmed = line.trim_end_matches(['\r', '\n']);
    let indent = trimmed.len() - trimmed.trim_start_matches(' ').len();
    if indent > 3 {
        return None;
    }
    let rest = &trimmed[indent..];
    let level = rest.len() - rest.trim_start_matches('#').len();
    if !(1..=6).contains(&level) {
        return None;
    }
    let after = &rest[level..];
    if !after.is_empty() && !after.starts_with([' ', '\t']) {
        return None;
    }
    // A closing run of `#` after a space is not part of the text.
    let text = after.trim();
    let text = match text.trim_end_matches('#') {
        stripped
            if stripped.len() < text.len()
                && (stripped.is_empty() || stripped.ends_with([' ', '\t'])) =>
        {
            stripped.trim_end()
        }
        _ => text,
    };
    Some((level, text.to_owned()))
}

fn fence(line: &str) -> Option<(char, usize)> {
    let trimmed = line.trim_start_matches(' ');
    if line.len() - trimmed.len() > 3 {
        return None;
    }
    let mark = trimmed.chars().next().filter(|c| *c == '`' || *c == '~')?;
    let run = trimmed.len() - trimmed.trim_start_matches(mark).len();
    (run >= 3).then_some((mark, run))
}

struct Scan<'a> {
    lines: Vec<&'a str>,
    offsets: Vec<usize>,
    headings: Vec<Heading>,
    tasks: Vec<usize>,
    unclosed_block: Option<usize>,
}

fn has_closing_fence(block: &str) -> bool {
    let mut lines = block.lines();
    let Some((mark, width)) = lines.next().and_then(fence) else {
        return false;
    };
    lines.last().is_some_and(|line| {
        fence(line).is_some_and(|closing| closing.0 == mark && closing.1 >= width)
            && line.trim().trim_start_matches(mark).is_empty()
    })
}

fn scan(source: &str) -> Scan<'_> {
    let lines: Vec<_> = source.split_inclusive('\n').collect();
    let mut offsets = Vec::with_capacity(lines.len() + 1);
    offsets.push(0);
    for line in &lines {
        offsets.push(offsets.last().copied().unwrap_or_default() + line.len());
    }
    let bom_len = if source.starts_with('\u{feff}') {
        '\u{feff}'.len_utf8()
    } else {
        0
    };
    let body_start =
        frontmatter::split_frontmatter_envelope(source).map_or(bom_len, |(header, _)| header.len());
    let body = &source[body_start..];
    let mut headings = Vec::new();
    let mut tasks = Vec::new();
    let mut unclosed_block = None;
    let mut depth = 0;
    let mut quotes = 0;

    for (event, range) in Parser::new_ext(body, Options::ENABLE_TASKLISTS).into_offset_iter() {
        let start = body_start + range.start;
        match event {
            Event::Start(tag) => {
                match tag {
                    Tag::Heading { level, .. } if depth == 0 => {
                        let line = offsets.partition_point(|offset| *offset <= start) - 1;
                        let heading_line = if line == 0 {
                            &lines[line][bom_len..]
                        } else {
                            lines[line]
                        };
                        headings.push(Heading {
                            level: level as usize,
                            text: heading(heading_line).map(|(_, text)| text),
                            line,
                        });
                    }
                    Tag::BlockQuote(_) => quotes += 1,
                    Tag::CodeBlock(CodeBlockKind::Fenced(_)) if depth == 0 => {
                        if !has_closing_fence(&body[range]) {
                            unclosed_block = Some(start);
                        }
                    }
                    Tag::HtmlBlock if depth == 0 => {
                        let block = body[range].trim_start();
                        if block.starts_with("<!--") && !block.contains("-->") {
                            unclosed_block = Some(start);
                        }
                    }
                    _ => {}
                }
                depth += 1;
            }
            Event::End(tag) => {
                depth -= 1;
                if matches!(tag, TagEnd::BlockQuote(_)) {
                    quotes -= 1;
                }
            }
            Event::TaskListMarker(_) if quotes == 0 => tasks.push(start + 1),
            _ => {}
        }
    }

    Scan {
        lines,
        offsets,
        headings,
        tasks,
        unclosed_block,
    }
}

fn source(root: &Path, relative: &str) -> Result<(String, String), &'static str> {
    let relative = relative.replace('\\', "/");
    let path = visible_note(root, &relative)?;
    let text = std::fs::read_to_string(path).map_err(|error| match error.kind() {
        std::io::ErrorKind::InvalidData => "invalidEncoding",
        _ => "unavailable",
    })?;
    Ok((relative, text))
}

pub fn outline(root: &Path, relative: &str) -> Result<Value, &'static str> {
    let (relative, text) = source(root, relative)?;
    let scanned = scan(&text);
    let headings = scanned.headings.iter().filter(|h| h.text.is_some());
    let total = headings.clone().count();
    let items: Vec<Value> = headings
        .take(MAX_HEADINGS)
        .map(|h| json!({ "level": h.level, "text": h.text, "line": h.line + 1 }))
        .collect();
    Ok(json!({ "path": relative, "headings": items, "total": total, "lines": scanned.lines.len() }))
}

/// A heading section found in a source text.
pub(crate) struct Located<'a> {
    /// The lines of the whole source, each with its line break.
    pub lines: Vec<&'a str>,
    /// Byte offsets of the check-state characters in this section.
    pub tasks: Vec<usize>,
    pub has_unclosed_block: bool,
    /// 0-based index of the heading line.
    pub start: usize,
    /// 0-based index after the last line of the section.
    pub end: usize,
    pub level: usize,
    pub text: String,
}

/// Finds the first visible heading accepted by the caller, in document order.
pub(crate) fn first_matching_heading(
    source: &str,
    matches: impl Fn(&str) -> bool,
) -> Option<String> {
    scan(source)
        .headings
        .into_iter()
        .filter_map(|heading| heading.text)
        .find(|heading| matches(heading))
}

/// Finds the section of a heading: the heading text is compared without case, `occurrence`
/// (1-based) picks one of several equal headings, which are otherwise `headingNotUnique`.
pub(crate) fn locate<'a>(
    source: &'a str,
    wanted: &str,
    occurrence: Option<usize>,
) -> Result<Located<'a>, &'static str> {
    let Scan {
        lines,
        offsets,
        headings: found,
        tasks,
        unclosed_block,
    } = scan(source);
    let wanted = wanted.trim().trim_start_matches('#').trim().to_lowercase();
    let matches: Vec<usize> = found
        .iter()
        .enumerate()
        .filter(|(_, h)| {
            h.text
                .as_ref()
                .is_some_and(|text| text.to_lowercase() == wanted)
        })
        .map(|(index, _)| index)
        .collect();
    let index = match (matches.len(), occurrence) {
        (0, _) => return Err("headingNotFound"),
        (_, Some(n)) => *matches
            .get(n.checked_sub(1).ok_or("invalidArguments")?)
            .ok_or("headingNotFound")?,
        (1, None) => matches[0],
        (_, None) => return Err("headingNotUnique"),
    };
    let start = &found[index];
    let end = found[index + 1..]
        .iter()
        .find(|h| h.level <= start.level)
        .map_or(lines.len(), |h| h.line);
    let body = offsets[start.line + 1]..offsets[end];
    let tasks = tasks
        .into_iter()
        .filter(|offset| body.contains(offset))
        .collect();
    let has_unclosed_block = unclosed_block.is_some_and(|offset| body.contains(&offset));
    let (level, text, start) = (
        start.level,
        start.text.clone().ok_or("headingNotFound")?,
        start.line,
    );
    Ok(Located {
        lines,
        tasks,
        has_unclosed_block,
        start,
        end,
        level,
        text,
    })
}

/// The heading line and everything under it up to the next heading of the same or a higher level.
/// The heading text is compared without case; `occurrence` (1-based) picks one of several equal
/// headings, which are otherwise refused as ambiguous.
pub fn section(
    root: &Path,
    relative: &str,
    wanted: &str,
    occurrence: Option<usize>,
) -> Result<Value, &'static str> {
    let (relative, text) = source(root, relative)?;
    let found = locate(&text, wanted, occurrence)?;
    let content: String = found.lines[found.start..found.end].concat();
    if content.len() > MAX_SECTION_BYTES {
        return Err("resultTooLarge");
    }
    Ok(json!({
        "path": relative,
        "heading": found.text,
        "level": found.level,
        "startLine": found.start + 1,
        "endLine": found.end,
        "content": content,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const NOTE: &str = "---\ntitle: x\n---\n# Plan\nintro\n## Steps #\none\n```\n# not a heading\n```\n## Risks\nthree\n# Next\nlast\n";

    fn vault(text: &str) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!("amby-outline-{}", ulid::Ulid::generate()));
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("Note.md"), text).unwrap();
        root.canonicalize().unwrap()
    }

    #[test]
    fn the_outline_skips_the_header_and_code_blocks() {
        let root = vault(NOTE);
        let result = outline(&root, "Note.md").unwrap();
        let texts: Vec<_> = result["headings"]
            .as_array()
            .unwrap()
            .iter()
            .map(|h| {
                (
                    h["level"].as_u64().unwrap(),
                    h["text"].as_str().unwrap().to_owned(),
                    h["line"].as_u64().unwrap(),
                )
            })
            .collect();
        assert_eq!(
            texts,
            vec![
                (1, "Plan".to_owned(), 4),
                (2, "Steps".to_owned(), 6),
                (2, "Risks".to_owned(), 11),
                (1, "Next".to_owned(), 13)
            ]
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_section_runs_to_the_next_heading_of_its_level() {
        let root = vault(NOTE);
        let steps = section(&root, "Note.md", "steps", None).unwrap();
        assert_eq!(
            steps["content"],
            "## Steps #\none\n```\n# not a heading\n```\n"
        );
        let plan = section(&root, "Note.md", "# Plan", None).unwrap();
        assert_eq!(plan["endLine"], 12);
        assert!(plan["content"].as_str().unwrap().ends_with("three\n"));
        assert_eq!(
            section(&root, "Note.md", "Missing", None),
            Err("headingNotFound")
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn equal_headings_need_an_occurrence() {
        let root = vault("## A\n1\n## A\n2\n");
        assert_eq!(
            section(&root, "Note.md", "A", None),
            Err("headingNotUnique")
        );
        assert_eq!(
            section(&root, "Note.md", "A", Some(2)).unwrap()["content"],
            "## A\n2\n"
        );
        assert_eq!(
            section(&root, "Note.md", "A", Some(3)),
            Err("headingNotFound")
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn outline_and_section_skip_headings_inside_html_comments() {
        let root = vault("# Plan\nold\n<!--\n# Hidden\n-->\nvisible content\n# Next\nkeep\n");
        let result = outline(&root, "Note.md").unwrap();
        assert_eq!(result["total"], 2);
        assert_eq!(result["headings"][1]["text"], "Next");
        assert_eq!(
            section(&root, "Note.md", "Plan", None).unwrap()["content"],
            "# Plan\nold\n<!--\n# Hidden\n-->\nvisible content\n",
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn first_heading_after_bom_is_visible_and_editable_without_frontmatter() {
        use crate::note_section_edit::{apply, SectionEdit};

        let original = "\u{feff}# First\r\nKeep\r\n\r\n# Second\r\nAlso keep\r\n";
        let root = vault(original);
        let result = outline(&root, "Note.md").unwrap();
        let first = section(&root, "Note.md", "First", None);
        fs::remove_dir_all(root).unwrap();
        assert_eq!(
            result["headings"][0],
            json!({"level": 1, "line": 1, "text": "First"})
        );
        assert_eq!(first.unwrap()["content"], "\u{feff}# First\r\nKeep\r\n\r\n");
        assert_eq!(
            apply(original, "First", None, &SectionEdit::Append("more")).unwrap(),
            "\u{feff}# First\r\nKeep\r\nmore\r\n\r\n# Second\r\nAlso keep\r\n",
        );
        assert_eq!(
            apply(original, "First", None, &SectionEdit::Replace("new")).unwrap(),
            "\u{feff}# First\r\nnew\r\n\r\n# Second\r\nAlso keep\r\n",
        );
    }

    #[test]
    fn heading_lines_follow_commonmark_basics() {
        assert_eq!(heading("#Tag"), None);
        assert_eq!(heading("    # code"), None);
        assert_eq!(heading("####### seven"), None);
        assert_eq!(heading("### C# notes"), Some((3, "C# notes".to_owned())));
        assert_eq!(heading("## Title ##\r\n"), Some((2, "Title".to_owned())));
        assert_eq!(heading("#"), Some((1, String::new())));
    }
}
