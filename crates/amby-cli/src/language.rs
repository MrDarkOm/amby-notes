use std::env;

use crate::config;

pub enum Language {
    English,
    Russian,
}

impl Language {
    pub fn from_flag(value: &str) -> Option<Self> {
        match value {
            "en" => Some(Self::English),
            "ru" => Some(Self::Russian),
            _ => None,
        }
    }

    fn from_locale(value: &str) -> Option<Self> {
        match value.split(['_', '-', '.', '@']).next()? {
            code if code.eq_ignore_ascii_case("en") => Some(Self::English),
            code if code.eq_ignore_ascii_case("ru") => Some(Self::Russian),
            _ => None,
        }
    }

    pub fn is_russian(&self) -> bool {
        matches!(self, Self::Russian)
    }
}

pub fn resolve(flag: Option<&str>) -> Language {
    flag.and_then(Language::from_flag)
        .or_else(|| {
            env::var("AMBY_LANG")
                .ok()
                .as_deref()
                .and_then(Language::from_flag)
        })
        .or_else(|| locale_env("LC_ALL"))
        .or_else(|| locale_env("LC_MESSAGES"))
        .or_else(|| {
            config::desktop_language()
                .as_deref()
                .and_then(Language::from_flag)
        })
        .or_else(|| locale_env("LANG"))
        .or_else(system_language)
        .unwrap_or(Language::English)
}

fn locale_env(key: &str) -> Option<Language> {
    let value = env::var(key).ok()?;
    // Keep an explicit POSIX locale such as C or de_DE as an English override.
    (!value.is_empty()).then(|| Language::from_locale(&value).unwrap_or(Language::English))
}

#[cfg(windows)]
fn system_language() -> Option<Language> {
    use windows_sys::Win32::Globalization::{GetUserDefaultLocaleName, GetUserDefaultUILanguage};
    use windows_sys::Win32::System::SystemServices::{
        LANG_ENGLISH, LANG_RUSSIAN, LOCALE_NAME_MAX_LENGTH,
    };

    const PRIMARY_LANG_MASK: u32 = 0x03ff;

    // SAFETY: This Windows API takes no arguments.
    match u32::from(unsafe { GetUserDefaultUILanguage() }) & PRIMARY_LANG_MASK {
        LANG_ENGLISH => return Some(Language::English),
        LANG_RUSSIAN => return Some(Language::Russian),
        _ => {}
    }

    let mut buffer = [0; LOCALE_NAME_MAX_LENGTH as usize];
    // SAFETY: The buffer is writable and its length is passed in UTF-16 code units.
    let written = unsafe { GetUserDefaultLocaleName(buffer.as_mut_ptr(), buffer.len() as i32) };
    let length = usize::try_from(written).ok()?.checked_sub(1)?;
    let locale = String::from_utf16(buffer.get(..length)?).ok()?;
    Language::from_locale(&locale)
}

#[cfg(not(windows))]
fn system_language() -> Option<Language> {
    None
}
