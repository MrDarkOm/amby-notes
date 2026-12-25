use std::path::Path;

use amby_sync_core::crypto::primitives::blake3_hash;
use base64::{engine::general_purpose::STANDARD, Engine};

use super::{read_optional, IconsError};
use crate::{atomic_fs, paths};

const PREFIX: &str = "amby-image:";

struct Format {
    mime: &'static str,
    ext: &'static str,
    matches: fn(&[u8]) -> bool,
}

const FORMATS: [Format; 4] = [
    Format {
        mime: "png",
        ext: "png",
        matches: |b| b.starts_with(b"\x89PNG\r\n\x1a\n"),
    },
    Format {
        mime: "jpeg",
        ext: "jpeg",
        matches: |b| b.starts_with(b"\xff\xd8\xff"),
    },
    Format {
        mime: "webp",
        ext: "webp",
        matches: |b| b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP"),
    },
    Format {
        mime: "gif",
        ext: "gif",
        matches: |b| b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a"),
    },
];

fn hash(bytes: &[u8]) -> String {
    blake3_hash(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn image_path(root: &Path, name: &str) -> Result<std::path::PathBuf, IconsError> {
    Ok(paths::confine_rel_no_symlinks(
        root,
        &format!(".amby/icon-images/{name}"),
    )?)
}

pub(super) fn store(root: &Path, value: &str) -> Result<String, IconsError> {
    let Some(payload) = value.strip_prefix("data:") else {
        if value.starts_with(PREFIX) {
            resolve(root, value)?.ok_or_else(|| IconsError::damaged("Icon image is missing"))?;
        }
        return Ok(value.into());
    };
    let (mime, encoded) = payload
        .split_once(";base64,")
        .ok_or_else(|| IconsError::refused("Unsupported icon data URL"))?;
    let format = FORMATS
        .iter()
        .find(|format| mime.strip_prefix("image/") == Some(format.mime))
        .ok_or_else(|| IconsError::refused("Unsupported icon image MIME type"))?;
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|error| IconsError::Refused(error.to_string()))?;
    if !(format.matches)(&bytes) {
        return Err(IconsError::refused(
            "Icon image bytes do not match their MIME type",
        ));
    }
    let name = format!("{}.{}", hash(&bytes), format.ext);
    let path = image_path(root, &name)?;
    match read_optional(&path)? {
        None => atomic_fs::atomic_write_bytes_new(&path, &bytes)?,
        Some(existing) if existing == bytes => {}
        Some(_) => {
            return Err(IconsError::damaged(
                "Icon image already exists with different bytes",
            ))
        }
    }
    Ok(format!("{PREFIX}{name}"))
}

pub(super) fn resolve(root: &Path, value: &str) -> Result<Option<String>, IconsError> {
    let Some(name) = value.strip_prefix(PREFIX) else {
        // Only content-addressed, validated binary files become renderable data URLs.
        return Ok((!value.starts_with("data:")).then(|| value.to_owned()));
    };
    let (digest, ext) = name
        .split_once('.')
        .ok_or_else(|| IconsError::damaged("Invalid icon image reference"))?;
    if digest.len() != 64
        || !digest
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return Err(IconsError::damaged("Invalid icon image hash"));
    }
    let format = FORMATS
        .iter()
        .find(|format| format.ext == ext)
        .ok_or_else(|| IconsError::refused("Unsupported icon image extension"))?;
    let Some(bytes) = read_optional(&image_path(root, name)?)? else {
        return Ok(None);
    };
    if !(format.matches)(&bytes) || hash(&bytes) != digest {
        return Err(IconsError::damaged(
            "Icon image does not match its reference",
        ));
    }
    Ok(Some(format!(
        "data:image/{};base64,{}",
        format.mime,
        STANDARD.encode(bytes)
    )))
}
