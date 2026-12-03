use std::fmt::Write as _;

use pulldown_cmark::{CodeBlockKind, Event, Options, Parser, Tag, TagEnd};

use crate::terminal_field::is_format_control;

const HEADING: &str = "\x1b[1;36m";
const ACCENT: &str = "\x1b[36m";
const CODE: &str = "\x1b[33m";
const RESET: &str = "\x1b[0m";

pub struct TerminalColor {
    #[cfg(windows)]
    previous_mode: Option<(windows_sys::Win32::Foundation::HANDLE, u32)>,
}

impl TerminalColor {
    #[cfg(not(windows))]
    pub fn enable() -> Option<Self> {
        Some(Self {})
    }

    #[cfg(windows)]
    pub fn enable() -> Option<Self> {
        use windows_sys::Win32::System::Console::{
            GetConsoleMode, GetStdHandle, SetConsoleMode, ENABLE_PROCESSED_OUTPUT,
            ENABLE_VIRTUAL_TERMINAL_PROCESSING, STD_OUTPUT_HANDLE,
        };

        let mut mode = 0;
        // The console owns the standard handle. It remains valid for the duration of the write.
        unsafe {
            let handle = GetStdHandle(STD_OUTPUT_HANDLE);
            if GetConsoleMode(handle, &mut mode) == 0 {
                return None;
            }
            let desired = mode | ENABLE_PROCESSED_OUTPUT | ENABLE_VIRTUAL_TERMINAL_PROCESSING;
            let previous_mode = if desired == mode {
                None
            } else {
                if SetConsoleMode(handle, desired) == 0 {
                    return None;
                }
                Some((handle, mode))
            };
            Some(Self { previous_mode })
        }
    }
}

#[cfg(windows)]
impl Drop for TerminalColor {
    fn drop(&mut self) {
        if let Some((handle, mode)) = self.previous_mode {
            // Restore the mode of the same standard handle after stdout has been flushed.
            unsafe { windows_sys::Win32::System::Console::SetConsoleMode(handle, mode) };
        }
    }
}

pub fn render(source: &str, color: bool, props_title: Option<&str>) -> String {
    let options = Options::ENABLE_TABLES
        | Options::ENABLE_TASKLISTS
        | Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_YAML_STYLE_METADATA_BLOCKS
        | Options::ENABLE_WIKILINKS;
    let source = source.strip_prefix('\u{feff}').unwrap_or(source);
    let mut view = View {
        color,
        output: String::new(),
        styles: Vec::new(),
        lists: Vec::new(),
        quotes: 0,
        code_block: false,
        first_cell: true,
        at_line_start: true,
    };
    let mut events = Parser::new_ext(source, options);
    while let Some(event) = events.next() {
        match event {
            Event::Start(Tag::MetadataBlock(kind)) => {
                if let Some(title) = props_title {
                    view.styles.push(HEADING);
                    view.text(title);
                    view.styles.pop();
                    view.line_break();
                    view.code_block = true;
                }
                for event in events.by_ref() {
                    match event {
                        Event::End(TagEnd::MetadataBlock(end)) if kind == end => break,
                        Event::Text(text) if props_title.is_some() => {
                            for line in text.lines() {
                                view.text(line);
                                view.text("\n");
                            }
                        }
                        _ => {}
                    }
                }
                if props_title.is_some() {
                    view.code_block = false;
                    view.block_break();
                }
            }
            Event::Start(tag) => view.start(tag),
            Event::End(tag) => view.end(tag),
            Event::Text(text) | Event::Html(text) | Event::InlineHtml(text) => view.text(&text),
            Event::Code(text) => {
                view.styles.push(CODE);
                view.text(&text);
                view.styles.pop();
            }
            Event::SoftBreak | Event::HardBreak => view.text("\n"),
            Event::Rule => {
                view.line_break();
                view.text("────────────────────────\n");
                view.block_break();
            }
            Event::TaskListMarker(true) => view.text("[✓] "),
            Event::TaskListMarker(false) => view.text("[ ] "),
            _ => {}
        }
    }
    view.output
        .truncate(view.output.trim_end_matches('\n').len());
    if !view.output.is_empty() {
        view.output.push('\n');
    }
    view.output
}

struct View {
    color: bool,
    output: String,
    styles: Vec<&'static str>,
    lists: Vec<Option<u64>>,
    quotes: usize,
    code_block: bool,
    first_cell: bool,
    at_line_start: bool,
}

impl View {
    fn start(&mut self, tag: Tag<'_>) {
        match tag {
            Tag::Heading { level, .. } => {
                self.line_break();
                self.styles.push(HEADING);
                self.text(if level as u8 <= 2 { "▸ " } else { "· " });
            }
            Tag::BlockQuote(_) => {
                self.line_break();
                self.quotes += 1;
            }
            Tag::List(first) => {
                self.line_break();
                self.lists.push(first);
            }
            Tag::Item => {
                let mut marker = "  ".repeat(self.lists.len().saturating_sub(1));
                if let Some(Some(number)) = self.lists.last_mut() {
                    let _ = write!(marker, "{number}. ");
                    *number = number.saturating_add(1);
                } else {
                    marker.push_str("• ");
                }
                self.text(&marker);
            }
            Tag::CodeBlock(kind) => {
                self.line_break();
                self.styles.push(CODE);
                self.code_block = true;
                if let CodeBlockKind::Fenced(language) = kind {
                    if !language.is_empty() {
                        self.text(&language);
                        self.line_break();
                    }
                }
            }
            Tag::Emphasis => self.styles.push("\x1b[3m"),
            Tag::Strong => self.styles.push("\x1b[1m"),
            Tag::Strikethrough => self.styles.push("\x1b[9m"),
            Tag::Link { .. } | Tag::Image { .. } => self.styles.push(ACCENT),
            Tag::TableHead => {
                self.first_cell = true;
                self.styles.push(HEADING);
            }
            Tag::TableRow => self.first_cell = true,
            Tag::TableCell => {
                if !self.first_cell {
                    self.text(" │ ");
                }
                self.first_cell = false;
            }
            _ => {}
        }
    }

    fn end(&mut self, tag: TagEnd) {
        match tag {
            TagEnd::Emphasis
            | TagEnd::Strong
            | TagEnd::Strikethrough
            | TagEnd::Link
            | TagEnd::Image => {
                self.styles.pop();
            }
            TagEnd::Heading(_) | TagEnd::CodeBlock => {
                self.styles.pop();
                self.code_block = false;
                self.block_break();
            }
            TagEnd::List(_) => {
                self.lists.pop();
                if self.lists.is_empty() {
                    self.block_break();
                }
            }
            TagEnd::BlockQuote(_) => {
                self.quotes -= 1;
                self.block_break();
            }
            TagEnd::TableHead => {
                self.styles.pop();
                self.line_break();
            }
            TagEnd::Item | TagEnd::TableRow => self.line_break(),
            TagEnd::Paragraph | TagEnd::Table => self.block_break(),
            _ => {}
        }
    }

    fn text(&mut self, text: &str) {
        for line in text.split_inclusive('\n') {
            let content = line.strip_suffix('\n').unwrap_or(line);
            if !content.is_empty() {
                if self.at_line_start {
                    self.output.push_str(&"│ ".repeat(self.quotes));
                    if self.code_block {
                        self.output.push_str("    ");
                    }
                }
                self.at_line_start = false;
                if self.color {
                    for style in &self.styles {
                        self.output.push_str(style);
                    }
                }
                // Markdown may contain terminal control characters, including decoded entities.
                self.output.extend(content.chars().map(|character| {
                    if (character.is_control() && character != '\t') || is_format_control(character)
                    {
                        '�'
                    } else {
                        character
                    }
                }));
                if self.color && !self.styles.is_empty() {
                    self.output.push_str(RESET);
                }
            }
            if line.ends_with('\n') {
                self.output.push('\n');
                self.at_line_start = true;
            }
        }
    }

    fn line_break(&mut self) {
        if !self.at_line_start {
            self.text("\n");
        }
    }

    fn block_break(&mut self) {
        self.line_break();
        if !self.output.is_empty() && !self.output.ends_with("\n\n") {
            self.text("\n");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_nested_styles_and_keeps_note_controls_out_of_the_terminal() {
        let output = render("# A **bold** title\n\n`&#27;` &#27;\n", true, None);
        assert!(output.contains(&format!("{HEADING}\x1b[1mbold{RESET}")));
        assert!(output.contains(&format!("{HEADING} title{RESET}")));
        assert!(output.ends_with("&#27;\x1b[0m �\n"));
    }
}
