use std::io::{self, IsTerminal};
use std::sync::OnceLock;

pub fn stdout_field(text: &str) -> String {
    static TERMINAL: OnceLock<bool> = OnceLock::new();
    format_field(text, *TERMINAL.get_or_init(|| io::stdout().is_terminal()))
}

/// The same rules for stderr: readable on a terminal, debug-escaped when redirected.
pub fn stderr_field(text: &str) -> String {
    static TERMINAL: OnceLock<bool> = OnceLock::new();
    format_field(text, *TERMINAL.get_or_init(|| io::stderr().is_terminal()))
}

fn format_field(text: &str, terminal: bool) -> String {
    if terminal {
        sanitize_terminal_field(text)
    } else {
        text.escape_debug().to_string()
    }
}

/// Keep Rust's debug escapes for controls and nonprinting characters while preserving
/// literal punctuation. Consume escaped pairs together so backslashes in the source
/// cannot be mistaken for part of a debug escape.
pub fn sanitize_terminal_field(text: &str) -> String {
    let mut escaped = text.escape_debug();
    let mut result = String::with_capacity(text.len());
    while let Some(character) = escaped.next() {
        if character == '\\' {
            if let Some(next) = escaped.next() {
                if !matches!(next, '\'' | '"' | '\\') {
                    result.push(character);
                }
                result.push(next);
            }
        } else {
            result.push(character);
        }
    }
    result
}

/// Unicode format controls (General_Category=Cf). The Markdown renderer checks
/// them separately from C0/C1 controls so it can retain combining marks and tabs.
pub fn is_format_control(character: char) -> bool {
    matches!(
        character,
        '\u{00ad}'
            | '\u{0600}'..='\u{0605}'
            | '\u{061c}'
            | '\u{06dd}'
            | '\u{070f}'
            | '\u{0890}'..='\u{0891}'
            | '\u{08e2}'
            | '\u{180e}'
            | '\u{200b}'..='\u{200f}'
            | '\u{202a}'..='\u{202e}'
            | '\u{2060}'..='\u{2064}'
            | '\u{2066}'..='\u{206f}'
            | '\u{feff}'
            | '\u{fff9}'..='\u{fffb}'
            | '\u{110bd}'
            | '\u{110cd}'
            | '\u{13430}'..='\u{1343f}'
            | '\u{1bca0}'..='\u{1bca3}'
            | '\u{1d173}'..='\u{1d17a}'
            | '\u{e0001}'
            | '\u{e0020}'..='\u{e007f}'
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terminal_fields_keep_punctuation_and_escape_controls() {
        let text = "a'\\\"b\t\n\x1b\u{009b}\u{202e}\u{200b}";
        assert_eq!(
            format_field(text, true),
            r#"a'\"b\t\n\u{1b}\u{9b}\u{202e}\u{200b}"#
        );
        assert_eq!(format_field(text, false), text.escape_debug().to_string());
    }
}
