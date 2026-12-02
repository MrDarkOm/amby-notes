use std::io::{self, Write};

use crossterm::cursor::{Hide, MoveTo, Show};
use crossterm::event::{self, Event, KeyCode, KeyEventKind, KeyModifiers};
use crossterm::style::Print;
use crossterm::terminal::{self, Clear, ClearType, EnterAlternateScreen, LeaveAlternateScreen};
use crossterm::{execute, queue};
use unicode_width::UnicodeWidthChar;

const RESET: &str = "\x1b[0m";

pub fn open(out: &mut impl Write, title: &str, body: &str, ru: bool) -> io::Result<()> {
    let mut screen = Screen::enter(out)?;
    let title: String = title
        .chars()
        .filter(|character| !character.is_control())
        .collect();
    let keys = if ru {
        "↑↓ Прокрутка  PgUp/PgDn Страница  Ctrl+X Выход"
    } else {
        "↑↓ Scroll  PgUp/PgDn Page  Ctrl+X Exit"
    };
    let mut top = 0usize;
    let mut width = 0;
    let mut lines = Vec::new();
    loop {
        let (columns, rows) = terminal::size()?;
        let available = usize::from(columns.saturating_sub(1)).max(1);
        if available != width {
            width = available;
            lines = body
                .lines()
                .flat_map(|line| wrap_line(line, width))
                .collect();
        }
        let page = usize::from(rows.saturating_sub(2)).max(1);
        let last = lines.len().saturating_sub(page);
        top = top.min(last);
        screen.draw(&title, keys, &lines[top..], width, rows)?;

        match event::read()? {
            Event::Key(key) if key.kind != KeyEventKind::Release => {
                top = match key.code {
                    KeyCode::Esc | KeyCode::Char('q' | 'Q' | '\x18' | '\x03') => break,
                    KeyCode::Char('x' | 'X' | 'c' | 'C')
                        if key.modifiers.contains(KeyModifiers::CONTROL) =>
                    {
                        break
                    }
                    KeyCode::Up => top.saturating_sub(1),
                    KeyCode::Down => top.saturating_add(1),
                    KeyCode::PageUp => top.saturating_sub(page),
                    KeyCode::PageDown => top.saturating_add(page),
                    KeyCode::Home => 0,
                    KeyCode::End => last,
                    _ => continue,
                };
            }
            Event::Resize(_, _) => {}
            _ => continue,
        }
    }
    Ok(())
}

struct Screen<'a, W: Write>(&'a mut W);

impl<'a, W: Write> Screen<'a, W> {
    fn enter(out: &'a mut W) -> io::Result<Self> {
        terminal::enable_raw_mode()?;
        let screen = Self(out);
        execute!(screen.0, EnterAlternateScreen, Hide)?;
        Ok(screen)
    }

    fn draw(
        &mut self,
        title: &str,
        keys: &str,
        lines: &[String],
        width: usize,
        rows: u16,
    ) -> io::Result<()> {
        queue!(
            self.0,
            Clear(ClearType::All),
            MoveTo(0, 0),
            Print(clip(title, width))
        )?;
        for (row, line) in (1..rows.saturating_sub(1)).zip(lines) {
            queue!(self.0, MoveTo(0, row), Print(line))?;
        }
        if rows > 1 {
            queue!(self.0, MoveTo(0, rows - 1), Print(clip(keys, width)))?;
        }
        self.0.flush()
    }
}

impl<W: Write> Drop for Screen<'_, W> {
    fn drop(&mut self) {
        let _ = execute!(self.0, Show, LeaveAlternateScreen);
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

fn wrap_line(line: &str, width: usize) -> Vec<String> {
    let mut rows = Vec::new();
    let mut row = String::new();
    let mut styles = String::new();
    let mut columns = 0;
    let mut remaining = line;
    while let Some(character) = remaining.chars().next() {
        // The Markdown renderer emits only SGR sequences and replaces escape characters in notes.
        if character == '\x1b' {
            if let Some(end) = remaining.find('m') {
                let (style, rest) = remaining.split_at(end + 1);
                row.push_str(style);
                if style == RESET {
                    styles.clear();
                } else {
                    styles.push_str(style);
                }
                remaining = rest;
                continue;
            }
        }
        remaining = &remaining[character.len_utf8()..];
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
                if !styles.is_empty() {
                    row.push_str(RESET);
                }
                rows.push(std::mem::take(&mut row));
                row.push_str(&styles);
                columns = 0;
            }
            row.push_str(characters);
            columns += size;
        }
    }
    rows.push(row);
    rows
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wrapped_rows_keep_their_styles_when_scrolled_into_view() {
        assert_eq!(
            wrap_line("\x1b[1m界ab\x1b[0m", 3),
            ["\x1b[1m界a\x1b[0m", "\x1b[1mb\x1b[0m"]
        );
        assert_eq!(wrap_line("a\tb", 3), ["a  ", " b"]);
    }
}
