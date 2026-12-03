use std::env;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::args::Options;

const MAX_CONFIG_BYTES: u64 = 1024 * 1024;

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspaces {
    pub last_opened: Option<PathBuf>,
    #[serde(default)]
    pub recent: Vec<VaultRecord>,
}

#[derive(Deserialize)]
pub struct VaultRecord {
    pub path: PathBuf,
    #[serde(default)]
    pub detached: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Choice {
    schema_version: u32,
    vault: PathBuf,
}

pub fn app_data() -> Result<PathBuf, &'static str> {
    let root = env::var_os("AMBY_APP_DATA_DIR")
        .filter(|path| !path.is_empty())
        .map(PathBuf::from)
        .or_else(|| dirs::data_local_dir().map(|dir| dir.join("Amby").join("notes")));
    root.ok_or("appDataUnavailable")
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    if !fs::symlink_metadata(path).ok()?.is_file() {
        return None;
    }
    let mut data = Vec::new();
    File::open(path)
        .ok()?
        .take(MAX_CONFIG_BYTES + 1)
        .read_to_end(&mut data)
        .ok()?;
    if data.len() as u64 > MAX_CONFIG_BYTES {
        return None;
    }
    serde_json::from_slice(data.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&data)).ok()
}

pub fn desktop_language() -> Option<String> {
    #[derive(Deserialize)]
    struct Settings {
        prefs: Preferences,
    }

    #[derive(Deserialize)]
    struct Preferences {
        language: String,
    }

    let settings: Settings = read_json(&app_data().ok()?.join("settings.json"))?;
    Some(settings.prefs.language)
}

pub fn workspaces() -> Workspaces {
    app_data()
        .ok()
        .and_then(|root| read_json(&root.join("workspaces.json")))
        .unwrap_or_default()
}

pub fn vault_path(path: &Path) -> Result<PathBuf, &'static str> {
    let path = path.canonicalize().map_err(|_| "vaultNotFound")?;
    if path.is_dir() && path.to_str().is_some() {
        Ok(path)
    } else {
        Err("vaultNotFound")
    }
}

/// The vault path as people and shells expect it. `canonicalize` gives Windows
/// verbatim paths (`\\?\C:\…`, `\\?\UNC\server\share\…`) that `cmd` cannot `cd` into;
/// drop the prefix when the plain form names the same folder. Only for output: the
/// canonical path stays in use for every file operation.
pub fn display_path(path: &Path) -> PathBuf {
    match path.to_str().and_then(plain_windows_path) {
        Some(plain) => PathBuf::from(plain),
        None => path.to_path_buf(),
    }
}

fn plain_windows_path(path: &str) -> Option<String> {
    // Beyond MAX_PATH the plain form would not open; keep the verbatim one.
    const MAX_PATH: usize = 260;
    let (plain, rest) = if let Some(rest) = path.strip_prefix(r"\\?\UNC\") {
        (format!(r"\\{rest}"), rest)
    } else {
        let rest = path.strip_prefix(r"\\?\")?;
        let bytes = rest.as_bytes();
        let drive = bytes.len() >= 3
            && bytes[0].is_ascii_alphabetic()
            && bytes[1] == b':'
            && bytes[2] == b'\\';
        if !drive {
            return None;
        }
        (rest.to_owned(), &rest[3..])
    };
    // Plain paths drop trailing dots and spaces and treat `.`, `..`, `/` and device
    // names specially, so such a verbatim path cannot be shortened safely.
    let reserved = |name: &str| {
        let stem = name
            .split('.')
            .next()
            .unwrap_or_default()
            .trim_end()
            .to_ascii_uppercase();
        matches!(
            stem.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        ) || ((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit())
    };
    let safe = plain.len() < MAX_PATH
        && !rest.contains('/')
        && rest.split('\\').all(|name| {
            name != "." && name != ".." && !name.ends_with(['.', ' ']) && !reserved(name)
        });
    safe.then_some(plain)
}

pub fn selected(options: &Options, workspaces: &Workspaces) -> Option<PathBuf> {
    selection(options, workspaces).map(|(path, _)| path)
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum VaultSource {
    Flag,
    Environment,
    CliDefault,
    DesktopLastOpened,
}

pub fn selection(options: &Options, workspaces: &Workspaces) -> Option<(PathBuf, VaultSource)> {
    options
        .vault
        .clone()
        .map(|path| (path, VaultSource::Flag))
        .or_else(|| {
            env::var_os("AMBY_VAULT")
                .filter(|value| !value.is_empty())
                .map(PathBuf::from)
                .map(|path| (path, VaultSource::Environment))
        })
        .or_else(|| {
            let file = app_data().ok()?.join("cli.json");
            let choice: Choice = read_json(&file)?;
            (choice.schema_version == 1).then_some((choice.vault, VaultSource::CliDefault))
        })
        .or_else(|| {
            workspaces
                .last_opened
                .clone()
                .map(|path| (path, VaultSource::DesktopLastOpened))
        })
}

pub fn remember(path: &Path) -> Result<(), &'static str> {
    let root = app_data()?;
    fs::create_dir_all(&root).map_err(|_| "appDataUnavailable")?;
    let bytes = serde_json::to_vec_pretty(&Choice {
        schema_version: 1,
        vault: path.into(),
    })
    .map_err(|_| "appDataUnavailable")?;
    amby_core::atomic_fs::atomic_write_bytes(&root.join("cli.json"), &bytes)
        .map_err(|_| "appDataUnavailable")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn display_path_drops_the_verbatim_prefix_only_when_safe() {
        let plain = |text: &str| display_path(Path::new(text)).to_string_lossy().into_owned();
        assert_eq!(plain(r"\\?\C:\Notes\Vault"), r"C:\Notes\Vault");
        assert_eq!(
            plain(r"\\?\UNC\server\share\Vault"),
            r"\\server\share\Vault"
        );
        assert_eq!(plain(r"C:\Notes"), r"C:\Notes");
        assert_eq!(plain("/home/me/Vault"), "/home/me/Vault");
        for kept in [
            r"\\?\C:\Notes\trailing.",
            r"\\?\C:\Notes\space ",
            r"\\?\C:\Notes\nul.txt",
            r"\\?\C:\Notes\COM1",
            r"\\?\C:\Notes\..\x",
            r"\\?\Volume{0}\Notes",
        ] {
            assert_eq!(plain(kept), kept);
        }
        let long = format!(r"\\?\C:\{}", "a".repeat(300));
        assert_eq!(plain(&long), long);
    }
}
