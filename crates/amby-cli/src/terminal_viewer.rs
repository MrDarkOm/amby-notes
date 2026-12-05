use std::io::{self, Write};
use std::ops::Range;

use crossterm::cursor::{Hide, MoveTo, Show};
use crossterm::event::{
    self, DisableMouseCapture, EnableMouseCapture, Event, KeyCode, KeyEvent, KeyEventKind,
    KeyModifiers, MouseEventKind,
};
use crossterm::style::{Attribute, Print, SetAttribute};
use crossterm::terminal::{self, Clear, ClearType, EnterAlternateScreen, LeaveAlternateScreen};
use crossterm::{execute, queue};
use unicode_width::UnicodeWidthChar;

use crate::terminal_field::{is_format_control, sanitize_terminal_field};

/// Rows one mouse-wheel notch scrolls, as in most terminal pagers.
const WHEEL_ROWS: usize = 3;
const RESET: &str = "\x1b[0m";
const HIGHLIGHT: &str = "\x1b[7m";
const END_HIGHLIGHT: &str = "\x1b[27m";

pub fn open(
    out: &mut impl Write,
    title: &str,
    body: &str,
    ru: bool,
    styled: bool,
    mouse: bool,
) -> io::Result<()> {
    let mut screen = Screen::enter(out, mouse)?;
    let title = sanitize_terminal_field(title);
    let body: Vec<_> = body.lines().collect();
    let mut search = Search::default();
    let mut top = 0usize;
    let mut width = 0;
    let mut layout = Layout::default();
    let mut reveal_match = false;
    let mut previous_page = None;
    let mut previous_footer = String::new();
    loop {
        let (columns, rows) = terminal::size()?;
        let available = usize::from(columns.saturating_sub(1)).max(1);
        let resized = available != width;
        if resized {
            let source_line = layout.source_line(top);
            width = available;
            layout = Layout::new(&body, width);
            top = layout.starts.get(source_line).copied().unwrap_or_default();
        }
        let page = usize::from(rows.saturating_sub(2)).max(1);
        let last = layout.rows.len().saturating_sub(page);
        let current_match = search.current();
        let updated_match = resized || reveal_match;
        if updated_match {
            if let Some(found) = current_match {
                let first = layout.starts[found.line];
                let matched = wrap_line(body[found.line], width, Some(&found.bytes), styled);
                let row = matched.iter().position(|row| row.matched).unwrap_or(0);
                layout.highlight = Some((first, matched));
                if reveal_match || first + row < top || first + row >= top + page {
                    top = first + row;
                }
            } else {
                layout.highlight = None;
            }
            reveal_match = false;
        }
        top = top.min(last);
        let page_state = (top, width, rows);
        let redraw_body = updated_match || previous_page != Some(page_state);
        let footer = search.footer(top, page, layout.rows.len(), ru);
        if redraw_body {
            screen.draw_body(
                &title,
                (top..).map(|row| layout.row(row)),
                width,
                rows,
                styled,
            )?;
        }
        if rows > 1 && (redraw_body || footer != previous_footer) {
            screen.bar(rows - 1, &footer, width, styled)?;
        }
        screen.0.flush()?;
        previous_page = Some(page_state);
        previous_footer = footer;

        match event::read()? {
            Event::Key(key) if key.kind != KeyEventKind::Release => {
                let control = key.modifiers.contains(KeyModifiers::CONTROL);
                if control_quit(key) {
                    break;
                }
                if let Some(input) = &mut search.input {
                    match key.code {
                        KeyCode::Esc => search.input = None,
                        KeyCode::Enter => {
                            search.submit(&body, layout.source_line(top));
                            reveal_match = true;
                        }
                        KeyCode::Backspace => {
                            input.pop();
                        }
                        KeyCode::Char(character)
                            if !control
                                && !character.is_control()
                                && !is_format_control(character) =>
                        {
                            input.push(character);
                        }
                        _ => {}
                    }
                    continue;
                }
                let half_page = (page / 2).max(1);
                match key.code {
                    KeyCode::Esc | KeyCode::Char('q' | 'Q' | 'й' | 'Й') => break,
                    KeyCode::Up | KeyCode::Char('k' | 'л') => top = top.saturating_sub(1),
                    KeyCode::Down | KeyCode::Char('j' | 'о') => top = top.saturating_add(1),
                    KeyCode::PageUp | KeyCode::Char('b' | 'и') => top = top.saturating_sub(page),
                    KeyCode::PageDown | KeyCode::Char(' ') => top = top.saturating_add(page),
                    KeyCode::Char('d' | 'D' | 'в' | 'В') if control => {
                        top = top.saturating_add(half_page);
                    }
                    KeyCode::Char('u' | 'U' | 'г' | 'Г') if control => {
                        top = top.saturating_sub(half_page);
                    }
                    KeyCode::Home | KeyCode::Char('g' | 'п') => top = 0,
                    KeyCode::End | KeyCode::Char('G' | 'П') => top = last,
                    KeyCode::Char('/' | '.') => search.input = Some(String::new()),
                    KeyCode::Char('n' | 'т') => {
                        search.step(1);
                        reveal_match = true;
                    }
                    KeyCode::Char('N' | 'Т') => {
                        search.step(-1);
                        reveal_match = true;
                    }
                    _ => continue,
                }
            }
            Event::Mouse(mouse) if search.input.is_none() => match mouse.kind {
                MouseEventKind::ScrollUp => top = top.saturating_sub(WHEEL_ROWS),
                MouseEventKind::ScrollDown => top = top.saturating_add(WHEEL_ROWS),
                _ => continue,
            },
            Event::Resize(_, _) => {}
            _ => continue,
        }
    }
    Ok(())
}

pub(crate) fn control_quit(key: KeyEvent) -> bool {
    matches!(key.code, KeyCode::Char('\x18' | '\x03'))
        || (key.modifiers.contains(KeyModifiers::CONTROL)
            && matches!(
                key.code,
                KeyCode::Char('x' | 'X' | 'ч' | 'Ч' | 'c' | 'C' | 'с' | 'С')
            ))
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct Match {
    line: usize,
    bytes: Range<usize>,
}

#[derive(Default)]
struct Search {
    input: Option<String>,
    matches: Vec<Match>,
    active: Option<usize>,
    submitted: bool,
}

impl Search {
    fn submit(&mut self, body: &[&str], from: usize) {
        let Some(query) = self.input.take() else {
            return;
        };
        self.matches.clear();
        self.submitted = !query.is_empty();
        if self.submitted {
            for (line, styled) in body.iter().enumerate() {
                let plain = plain_line(styled);
                self.matches
                    .extend(plain.match_indices(&query).map(|(start, hit)| Match {
                        line,
                        bytes: start..start + hit.len(),
                    }));
            }
        }
        self.active = (!self.matches.is_empty()).then(|| {
            let nearby = self.matches.partition_point(|found| found.line < from);
            nearby % self.matches.len()
        });
    }

    fn current(&self) -> Option<&Match> {
        self.active.map(|active| &self.matches[active])
    }

    fn step(&mut self, direction: isize) {
        if let Some(active) = self.active {
            let count = self.matches.len();
            self.active = Some((active + if direction > 0 { 1 } else { count - 1 }) % count);
        }
    }

    fn footer(&self, top: usize, page: usize, total: usize, ru: bool) -> String {
        if let Some(input) = &self.input {
            return format!("/{}", sanitize_terminal_field(input));
        }
        let first = if total == 0 { 0 } else { top + 1 };
        let end = (top + page).min(total);
        let percent = end.saturating_mul(100).checked_div(total).unwrap_or(0);
        let position = if ru { "Строки" } else { "Lines" };
        let keys = if ru {
            "↑↓ Прокрутка  / Поиск  т/Т Совпадения  Й Выход"
        } else {
            "↑↓ Scroll  / Search  n/N Matches  Q Exit"
        };
        let search = match self.active {
            Some(active) => format!(" · {}/{}", active + 1, self.matches.len()),
            None if self.submitted && ru => " · Нет совпадений".to_owned(),
            None if self.submitted => " · No matches".to_owned(),
            None => String::new(),
        };
        format!("{position} {first}–{end} / {total} · {percent}%{search}  {keys}")
    }
}

#[derive(Default)]
struct Layout {
    rows: Vec<WrappedRow>,
    starts: Vec<usize>,
    highlight: Option<(usize, Vec<WrappedRow>)>,
}

impl Layout {
    fn new(body: &[&str], width: usize) -> Self {
        let mut layout = Self::default();
        for line in body {
            layout.starts.push(layout.rows.len());
            layout.rows.extend(wrap_line(line, width, None, false));
        }
        layout
    }

    fn source_line(&self, row: usize) -> usize {
        self.starts
            .partition_point(|start| *start <= row)
            .saturating_sub(1)
    }

    fn row(&self, row: usize) -> &str {
        let highlighted = self
            .highlight
            .as_ref()
            .and_then(|(first, rows)| row.checked_sub(*first).and_then(|index| rows.get(index)));
        highlighted
            .or_else(|| self.rows.get(row))
            .map_or("", |row| row.text.as_str())
    }
}

pub(crate) struct Screen<'a, W: Write>(&'a mut W, bool);

impl<'a, W: Write> Screen<'a, W> {
    /// Mouse capture is opt-in: it takes over the terminal's own text selection.
    pub(crate) fn enter(out: &'a mut W, mouse: bool) -> io::Result<Self> {
        terminal::enable_raw_mode()?;
        let screen = Self(out, mouse);
        execute!(screen.0, EnterAlternateScreen, Hide)?;
        if mouse {
            execute!(screen.0, EnableMouseCapture)?;
        }
        Ok(screen)
    }

    pub(crate) fn draw_body<'row>(
        &mut self,
        title: &str,
        lines: impl Iterator<Item = &'row str>,
        width: usize,
        rows: u16,
        styled: bool,
    ) -> io::Result<()> {
        self.bar(0, title, width, styled)?;
        for (row, line) in (1..rows.saturating_sub(1)).zip(lines) {
            queue!(
                self.0,
                MoveTo(0, row),
                Print(line),
                Clear(ClearType::UntilNewLine)
            )?;
        }
        Ok(())
    }

    pub(crate) fn flush(&mut self) -> io::Result<()> {
        self.0.flush()
    }

    pub(crate) fn bar(
        &mut self,
        row: u16,
        text: &str,
        width: usize,
        styled: bool,
    ) -> io::Result<()> {
        let text = clip(text, width);
        queue!(self.0, MoveTo(0, row))?;
        if styled {
            let used: usize = text.chars().filter_map(UnicodeWidthChar::width).sum();
            queue!(
                self.0,
                SetAttribute(Attribute::Reverse),
                Print(text),
                Print(" ".repeat(width - used)),
                SetAttribute(Attribute::NoReverse),
            )?;
        } else {
            queue!(self.0, Print(text))?;
        }
        queue!(self.0, Clear(ClearType::UntilNewLine))
    }
}

impl<W: Write> Drop for Screen<'_, W> {
    fn drop(&mut self) {
        if self.1 {
            let _ = execute!(self.0, DisableMouseCapture);
        }
        // Some terminals ignore the alternate screen and draw the viewer over the
        // shell. Clearing first leaves them a clean prompt instead of note text that
        // later short lines would only partly overwrite; elsewhere it clears only
        // the alternate screen, which is discarded anyway.
        let _ = execute!(
            self.0,
            SetAttribute(Attribute::Reset),
            Clear(ClearType::All),
            MoveTo(0, 0),
            Show,
            LeaveAlternateScreen
        );
        let _ = terminal::disable_raw_mode();
    }
}

fn clip(text: &str, width: usize) -> &str {
    let mut columns = 0;
    for (offset, character) in text.char_indices() {
        columns += character.width().unwrap_or(0);
        if columns > width {
            return &text[..offset];
        }
    }
    text
}

fn split_style(text: &str) -> Option<(&str, &str)> {
    // The renderer emits only SGR sequences and replaces escape characters in notes.
    text.strip_prefix("\x1b[")?;
    text.find('m').map(|end| text.split_at(end + 1))
}

fn plain_line(mut line: &str) -> String {
    let mut plain = String::new();
    while let Some(escape) = line.find('\x1b') {
        plain.push_str(&line[..escape]);
        let Some((_, rest)) = split_style(&line[escape..]) else {
            break;
        };
        line = rest;
    }
    plain.push_str(line);
    plain
}

struct WrappedRow {
    text: String,
    matched: bool,
}

fn wrap_line(
    line: &str,
    width: usize,
    selected: Option<&Range<usize>>,
    styled: bool,
) -> Vec<WrappedRow> {
    let mut rows = Vec::new();
    let mut row = String::new();
    let mut styles = String::new();
    let mut columns = 0;
    let mut offset = 0;
    let mut matched = false;
    let mut highlighted = false;
    let mut remaining = line;
    while let Some(character) = remaining.chars().next() {
        if let Some((style, rest)) = split_style(remaining) {
            row.push_str(style);
            if style == RESET {
                styles.clear();
                if highlighted {
                    row.push_str(HIGHLIGHT);
                }
            } else {
                styles.push_str(style);
            }
            remaining = rest;
            continue;
        }
        remaining = &remaining[character.len_utf8()..];
        let in_match = selected.is_some_and(|range| range.contains(&offset));
        offset += character.len_utf8();
        let character = if character.width().unwrap_or(0) > width {
            '�'
        } else {
            character
        };
        let spaces = if character == '\t' {
            4 - columns % 4
        } else {
            0
        };
        let mut encoded = [0; 4];
        let characters = if spaces > 0 {
            " "
        } else {
            character.encode_utf8(&mut encoded)
        };
        for _ in 0..spaces.max(1) {
            let size = if spaces > 0 {
                1
            } else {
                character.width().unwrap_or(0)
            };
            if columns + size > width {
                if !styles.is_empty() || highlighted {
                    row.push_str(RESET);
                }
                rows.push(WrappedRow {
                    text: std::mem::take(&mut row),
                    matched,
                });
                matched = false;
                highlighted = false;
                row.push_str(&styles);
                columns = 0;
            }
            if highlighted != (in_match && styled) {
                highlighted = in_match && styled;
                row.push_str(if highlighted {
                    HIGHLIGHT
                } else {
                    END_HIGHLIGHT
                });
            }
            matched |= in_match;
            row.push_str(characters);
            columns += size;
        }
    }
    if highlighted {
        row.push_str(END_HIGHLIGHT);
    }
    rows.push(WrappedRow { text: row, matched });
    rows
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wrapped_rows_keep_their_styles_when_scrolled_into_view() {
        assert_eq!(
            wrap_line("\x1b[1m界ab\x1b[0m", 3, None, false)
                .into_iter()
                .map(|row| row.text)
                .collect::<Vec<_>>(),
            ["\x1b[1m界a\x1b[0m", "\x1b[1mb\x1b[0m"]
        );
        assert_eq!(
            wrap_line("a\tb", 3, None, false)
                .into_iter()
                .map(|row| row.text)
                .collect::<Vec<_>>(),
            ["a  ", " b"]
        );
    }

    #[test]
    fn search_matches_styled_text_across_wrapped_rows_and_wraps_navigation() {
        let body = ["первая", "a\x1b[1mтес\x1b[0mт тест"];
        let mut search = Search {
            input: Some("тест".to_owned()),
            ..Search::default()
        };
        search.submit(&body, 0);
        let first = search.current().expect("first match").clone();
        assert_eq!(
            first,
            Match {
                line: 1,
                bytes: 1..9
            }
        );
        let rows = wrap_line(body[1], 3, Some(&first.bytes), true);
        assert!(rows[0].matched && rows[1].matched && !rows[2].matched);
        assert!(rows[0].text.contains("\x1b[7mте"));
        assert!(rows[1].text.contains("\x1b[0m\x1b[7mт"));
        search.step(-1);
        assert_eq!(search.current().expect("last match").bytes, 10..18);
        search.step(1);
        assert_eq!(search.current(), Some(&first));
    }

    #[test]
    fn cyrillic_control_quit_and_spoofed_titles() {
        assert!(control_quit(KeyEvent::new(
            KeyCode::Char('Ч'),
            KeyModifiers::CONTROL
        )));
        assert!(!control_quit(KeyEvent::new(
            KeyCode::Char('ч'),
            KeyModifiers::NONE
        )));
        assert_eq!(sanitize_terminal_field("a\u{202e}b\n"), r"a\u{202e}b\n");
    }
}
