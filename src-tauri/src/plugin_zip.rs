//! Strict, bounded ZIP reader for Obsidian-format community plugins.
//!
//! Accepts only `manifest.json`, `main.js`, and optional `styles.css` at the archive root or
//! inside a single top-level directory. Enforces compressed/uncompressed size caps (zip-bomb
//! protection), entry-count cap, CRC-32 verification, UTF-8 validity, and rejects path traversal,
//! symlinks, encryption, ZIP64/multi-disk archives, extra files, and duplicate entries.

use std::collections::BTreeMap;
use std::io::Read;

use flate2::read::DeflateDecoder;

pub const MAX_PLUGIN_ZIP_BYTES: usize = 50 * 1024 * 1024;
pub const MAX_PLUGIN_ZIP_UNCOMPRESSED_BYTES: usize = 50 * 1024 * 1024;
pub const MAX_PLUGIN_ZIP_ENTRIES: usize = 32;

const EOCD_SIG: u32 = 0x0605_4b50;
const CD_HEADER_SIG: u32 = 0x0201_4b50;
const LOCAL_HEADER_SIG: u32 = 0x0403_4b50;
const METHOD_STORED: u16 = 0;
const METHOD_DEFLATE: u16 = 8;

const ALLOWED_PLUGIN_FILES: &[&str] = &["manifest.json", "main.js", "styles.css"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExtractedPluginZip {
    pub manifest_json: String,
    pub main_js: String,
    pub styles_css: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ZipParseError {
    pub code: &'static str,
    pub detail: String,
}

impl ZipParseError {
    fn invalid_archive(detail: impl Into<String>) -> Self {
        Self {
            code: "INVALID_ARCHIVE",
            detail: detail.into(),
        }
    }

    fn path_traversal(detail: impl Into<String>) -> Self {
        Self {
            code: "PATH_TRAVERSAL",
            detail: detail.into(),
        }
    }
}

fn read_u16_le(bytes: &[u8], offset: usize) -> Result<u16, ZipParseError> {
    let slice = bytes
        .get(offset..offset + 2)
        .ok_or_else(|| ZipParseError::invalid_archive("Truncated ZIP archive"))?;
    Ok(u16::from_le_bytes([slice[0], slice[1]]))
}

fn read_u32_le(bytes: &[u8], offset: usize) -> Result<u32, ZipParseError> {
    let slice = bytes
        .get(offset..offset + 4)
        .ok_or_else(|| ZipParseError::invalid_archive("Truncated ZIP archive"))?;
    Ok(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

fn find_eocd(bytes: &[u8]) -> Result<usize, ZipParseError> {
    if bytes.len() < 22 {
        return Err(ZipParseError::invalid_archive(
            "File is too small to be a ZIP archive",
        ));
    }
    let min_pos = bytes.len().saturating_sub(22 + 65_535);
    let mut pos = bytes.len() - 22;
    loop {
        if read_u32_le(bytes, pos)? == EOCD_SIG {
            let comment_len = usize::from(read_u16_le(bytes, pos + 20)?);
            if pos + 22 + comment_len == bytes.len() {
                return Ok(pos);
            }
        }
        if pos == min_pos {
            break;
        }
        pos -= 1;
    }
    Err(ZipParseError::invalid_archive(
        "Missing ZIP end-of-central-directory record",
    ))
}

fn validate_raw_zip_name(raw_name: &str) -> Result<(), ZipParseError> {
    if raw_name.is_empty()
        || raw_name.starts_with('/')
        || raw_name.contains('\\')
        || raw_name.contains('\0')
        || raw_name.contains(':')
    {
        return Err(ZipParseError::path_traversal(format!(
            "Unsafe ZIP entry path: {raw_name}"
        )));
    }
    let trimmed = raw_name.strip_suffix('/').unwrap_or(raw_name);
    if trimmed.is_empty() {
        return Err(ZipParseError::path_traversal("Empty ZIP entry path"));
    }
    for segment in trimmed.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err(ZipParseError::path_traversal(format!(
                "Path traversal in ZIP entry: {raw_name}"
            )));
        }
    }
    Ok(())
}

pub fn parse_community_plugin_zip(bytes: &[u8]) -> Result<ExtractedPluginZip, ZipParseError> {
    parse_community_plugin_zip_with_limits(
        bytes,
        MAX_PLUGIN_ZIP_BYTES,
        MAX_PLUGIN_ZIP_UNCOMPRESSED_BYTES,
        MAX_PLUGIN_ZIP_ENTRIES,
    )
}

pub fn parse_community_plugin_zip_with_limits(
    bytes: &[u8],
    max_archive_bytes: usize,
    max_uncompressed_bytes: usize,
    max_entries: usize,
) -> Result<ExtractedPluginZip, ZipParseError> {
    if bytes.len() > max_archive_bytes {
        return Err(ZipParseError::invalid_archive(format!(
            "ZIP archive exceeds maximum size ({max_archive_bytes} bytes)"
        )));
    }

    let eocd_offset = find_eocd(bytes)?;
    let disk_number = read_u16_le(bytes, eocd_offset + 4)?;
    let cd_disk = read_u16_le(bytes, eocd_offset + 6)?;
    let entries_on_disk = read_u16_le(bytes, eocd_offset + 8)?;
    let total_entries = read_u16_le(bytes, eocd_offset + 10)?;
    let cd_size = read_u32_le(bytes, eocd_offset + 12)?;
    let cd_offset = read_u32_le(bytes, eocd_offset + 16)?;

    if disk_number != 0
        || cd_disk != 0
        || entries_on_disk != total_entries
        || total_entries == u16::MAX
        || cd_size == u32::MAX
        || cd_offset == u32::MAX
    {
        return Err(ZipParseError::invalid_archive(
            "Multi-disk and ZIP64 archives are not supported",
        ));
    }

    let entry_count = usize::from(total_entries);
    if entry_count == 0 {
        return Err(ZipParseError::invalid_archive("ZIP archive is empty"));
    }
    if entry_count > max_entries {
        return Err(ZipParseError::invalid_archive(format!(
            "ZIP archive contains too many entries ({entry_count} > {max_entries})"
        )));
    }

    let cd_start = usize::try_from(cd_offset)
        .map_err(|_| ZipParseError::invalid_archive("Invalid ZIP central directory offset"))?;
    let cd_len = usize::try_from(cd_size)
        .map_err(|_| ZipParseError::invalid_archive("Invalid ZIP central directory size"))?;
    let cd_end = cd_start
        .checked_add(cd_len)
        .ok_or_else(|| ZipParseError::invalid_archive("ZIP central directory overflow"))?;
    if cd_end > eocd_offset {
        return Err(ZipParseError::invalid_archive(
            "ZIP central directory extends past EOCD",
        ));
    }

    let mut cursor = cd_start;
    let mut total_uncompressed: usize = 0;
    let mut raw_files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut raw_dirs: Vec<String> = Vec::new();

    for _ in 0..entry_count {
        if cursor + 46 > cd_end || read_u32_le(bytes, cursor)? != CD_HEADER_SIG {
            return Err(ZipParseError::invalid_archive(
                "Corrupt ZIP central directory header",
            ));
        }

        let version_made_by = read_u16_le(bytes, cursor + 4)?;
        let flags = read_u16_le(bytes, cursor + 8)?;
        let method = read_u16_le(bytes, cursor + 10)?;
        let expected_crc = read_u32_le(bytes, cursor + 16)?;
        let compressed_size = read_u32_le(bytes, cursor + 20)?;
        let uncompressed_size = read_u32_le(bytes, cursor + 24)?;
        let name_len = usize::from(read_u16_le(bytes, cursor + 28)?);
        let extra_len = usize::from(read_u16_le(bytes, cursor + 30)?);
        let comment_len = usize::from(read_u16_le(bytes, cursor + 32)?);
        let external_attr = read_u32_le(bytes, cursor + 38)?;
        let local_offset = read_u32_le(bytes, cursor + 42)?;

        let name_start = cursor + 46;
        let name_end = name_start
            .checked_add(name_len)
            .ok_or_else(|| ZipParseError::invalid_archive("ZIP entry name overflow"))?;
        let next_cursor = name_end
            .checked_add(extra_len)
            .and_then(|v| v.checked_add(comment_len))
            .ok_or_else(|| ZipParseError::invalid_archive("ZIP entry header overflow"))?;
        if next_cursor > cd_end {
            return Err(ZipParseError::invalid_archive(
                "ZIP central directory entry truncated",
            ));
        }

        let name_bytes = &bytes[name_start..name_end];
        let raw_name = std::str::from_utf8(name_bytes)
            .map_err(|_| ZipParseError::invalid_archive("ZIP entry name is not valid UTF-8"))?;
        validate_raw_zip_name(raw_name)?;

        if (flags & 1) != 0 {
            return Err(ZipParseError::invalid_archive(
                "Encrypted ZIP archives are not supported",
            ));
        }

        // Reject Unix symlinks (mode 0o120000 in upper 16 bits of external attributes).
        let unix_mode = (external_attr >> 16) & 0o170_000;
        if unix_mode == 0o120_000 {
            return Err(ZipParseError::path_traversal(format!(
                "Symbolic links are not allowed in plugin ZIP: {raw_name}"
            )));
        }
        // Also reject Unix special files (FIFO, char/block devices, sockets) when Unix attrs exist.
        if (version_made_by >> 8) == 3
            && unix_mode != 0
            && unix_mode != 0o100_000
            && unix_mode != 0o040_000
        {
            return Err(ZipParseError::invalid_archive(format!(
                "Unsupported file type in plugin ZIP: {raw_name}"
            )));
        }

        cursor = next_cursor;

        if raw_name.ends_with('/') {
            let trimmed = raw_name.trim_end_matches('/');
            if trimmed.contains('/') {
                return Err(ZipParseError::invalid_archive(format!(
                    "Nested folders are not allowed in plugin ZIP: {raw_name}"
                )));
            }
            raw_dirs.push(trimmed.to_string());
            continue;
        }

        if compressed_size == u32::MAX || uncompressed_size == u32::MAX || local_offset == u32::MAX
        {
            return Err(ZipParseError::invalid_archive(
                "ZIP64 entry sizes are not supported",
            ));
        }

        let local_start = usize::try_from(local_offset)
            .map_err(|_| ZipParseError::invalid_archive("Invalid ZIP local header offset"))?;
        if local_start + 30 > cd_start || read_u32_le(bytes, local_start)? != LOCAL_HEADER_SIG {
            return Err(ZipParseError::invalid_archive(
                "Corrupt ZIP local file header",
            ));
        }
        let local_name_len = usize::from(read_u16_le(bytes, local_start + 26)?);
        let local_extra_len = usize::from(read_u16_le(bytes, local_start + 28)?);
        let data_start = local_start
            .checked_add(30)
            .and_then(|v| v.checked_add(local_name_len))
            .and_then(|v| v.checked_add(local_extra_len))
            .ok_or_else(|| ZipParseError::invalid_archive("ZIP local header overflow"))?;
        let comp_len = usize::try_from(compressed_size)
            .map_err(|_| ZipParseError::invalid_archive("Invalid compressed entry size"))?;
        let uncomp_len = usize::try_from(uncompressed_size)
            .map_err(|_| ZipParseError::invalid_archive("Invalid uncompressed entry size"))?;
        let data_end = data_start
            .checked_add(comp_len)
            .ok_or_else(|| ZipParseError::invalid_archive("ZIP entry data overflow"))?;
        if data_end > cd_start {
            return Err(ZipParseError::invalid_archive(
                "ZIP entry data extends past central directory",
            ));
        }

        let remaining_budget = max_uncompressed_bytes.saturating_sub(total_uncompressed);
        if uncomp_len > remaining_budget {
            return Err(ZipParseError::invalid_archive(format!(
                "Uncompressed ZIP contents exceed maximum size ({max_uncompressed_bytes} bytes)"
            )));
        }

        let compressed_slice = &bytes[data_start..data_end];
        let decompressed = match method {
            METHOD_STORED => {
                if comp_len != uncomp_len {
                    return Err(ZipParseError::invalid_archive(
                        "Stored ZIP entry has mismatched compressed and uncompressed sizes",
                    ));
                }
                compressed_slice.to_vec()
            }
            METHOD_DEFLATE => {
                let mut decoder = DeflateDecoder::new(compressed_slice)
                    .take((remaining_budget as u64).saturating_add(1));
                let mut out = Vec::with_capacity(uncomp_len.min(64 * 1024));
                decoder.read_to_end(&mut out).map_err(|e| {
                    ZipParseError::invalid_archive(format!("Failed to inflate ZIP entry: {e}"))
                })?;
                if out.len() > remaining_budget {
                    return Err(ZipParseError::invalid_archive(format!(
                        "Uncompressed ZIP contents exceed maximum size ({max_uncompressed_bytes} bytes)"
                    )));
                }
                out
            }
            other => {
                return Err(ZipParseError::invalid_archive(format!(
                    "Unsupported ZIP compression method: {other}"
                )));
            }
        };

        if decompressed.len() != uncomp_len {
            return Err(ZipParseError::invalid_archive(format!(
                "ZIP entry size mismatch for {raw_name}"
            )));
        }

        let mut hasher = crc32fast::Hasher::new();
        hasher.update(&decompressed);
        if hasher.finalize() != expected_crc {
            return Err(ZipParseError::invalid_archive(format!(
                "ZIP CRC-32 checksum mismatch for {raw_name}"
            )));
        }

        total_uncompressed = total_uncompressed.saturating_add(decompressed.len());
        raw_files.push((raw_name.to_string(), decompressed));
    }

    if raw_files.is_empty() {
        return Err(ZipParseError::invalid_archive(
            "ZIP archive contains no files",
        ));
    }

    // Determine whether files live at the root or inside a single top-level folder.
    let mut top_folder: Option<String> = None;
    let mut has_root_file = false;
    for (name, _) in &raw_files {
        let parts: Vec<&str> = name.split('/').collect();
        match parts.as_slice() {
            [_file] => {
                has_root_file = true;
            }
            [folder, _file] => match &top_folder {
                None => top_folder = Some((*folder).to_string()),
                Some(existing) if existing == folder => {}
                Some(_) => {
                    return Err(ZipParseError::invalid_archive(
                        "Plugin ZIP must place files at the root or inside one top-level folder",
                    ));
                }
            },
            _ => {
                return Err(ZipParseError::invalid_archive(format!(
                    "Nested folders are not allowed in plugin ZIP: {name}"
                )));
            }
        }
    }

    if has_root_file && top_folder.is_some() {
        return Err(ZipParseError::invalid_archive(
            "Plugin ZIP cannot mix root files with a top-level folder",
        ));
    }
    if has_root_file && !raw_dirs.is_empty() {
        return Err(ZipParseError::invalid_archive(
            "Unexpected directory in root-level plugin ZIP",
        ));
    }
    if let Some(folder) = &top_folder {
        if raw_dirs.iter().any(|dir| dir != folder) {
            return Err(ZipParseError::invalid_archive(
                "Plugin ZIP contains multiple top-level folders",
            ));
        }
    }

    let mut files: BTreeMap<String, String> = BTreeMap::new();
    for (raw_name, data) in raw_files {
        let normalized = match &top_folder {
            Some(folder) => raw_name
                .strip_prefix(&format!("{folder}/"))
                .unwrap_or(&raw_name)
                .to_string(),
            None => raw_name,
        };
        if !ALLOWED_PLUGIN_FILES.contains(&normalized.as_str()) {
            return Err(ZipParseError::invalid_archive(format!(
                "Unexpected file in plugin ZIP: {normalized}"
            )));
        }
        if files.contains_key(&normalized) {
            return Err(ZipParseError::invalid_archive(format!(
                "Duplicate file in plugin ZIP: {normalized}"
            )));
        }
        let text = String::from_utf8(data).map_err(|_| {
            ZipParseError::invalid_archive(format!("Plugin file {normalized} is not valid UTF-8"))
        })?;
        files.insert(normalized, text);
    }

    let manifest_json = files.remove("manifest.json").ok_or_else(|| {
        ZipParseError::invalid_archive("Plugin ZIP is missing required manifest.json")
    })?;
    let main_js = files
        .remove("main.js")
        .ok_or_else(|| ZipParseError::invalid_archive("Plugin ZIP is missing required main.js"))?;
    let styles_css = files.remove("styles.css");

    Ok(ExtractedPluginZip {
        manifest_json,
        main_js,
        styles_css,
    })
}

#[cfg(test)]
pub(crate) mod test_zip_builder {
    use flate2::write::DeflateEncoder;
    use flate2::Compression;
    use std::io::Write;

    pub struct ZipEntrySpec<'a> {
        pub name: &'a str,
        pub data: &'a [u8],
        pub deflate: bool,
        pub external_attr: u32,
        pub flags: u16,
        pub corrupt_crc: bool,
    }

    impl<'a> ZipEntrySpec<'a> {
        pub fn stored(name: &'a str, data: &'a [u8]) -> Self {
            Self {
                name,
                data,
                deflate: false,
                external_attr: 0o100_644 << 16,
                flags: 0,
                corrupt_crc: false,
            }
        }

        pub fn deflated(name: &'a str, data: &'a [u8]) -> Self {
            Self {
                name,
                data,
                deflate: true,
                external_attr: 0o100_644 << 16,
                flags: 0,
                corrupt_crc: false,
            }
        }
    }

    pub fn build_zip(entries: &[ZipEntrySpec<'_>]) -> Vec<u8> {
        let mut out = Vec::new();
        let mut cd = Vec::new();

        for entry in entries {
            let local_offset = out.len() as u32;
            let mut hasher = crc32fast::Hasher::new();
            hasher.update(entry.data);
            let mut crc = hasher.finalize();
            if entry.corrupt_crc {
                crc ^= 0xFFFF_FFFF;
            }
            let (method, compressed) = if entry.deflate {
                let mut enc = DeflateEncoder::new(Vec::new(), Compression::default());
                enc.write_all(entry.data).unwrap();
                (8u16, enc.finish().unwrap())
            } else {
                (0u16, entry.data.to_vec())
            };

            let name_bytes = entry.name.as_bytes();
            let comp_size = compressed.len() as u32;
            let uncomp_size = entry.data.len() as u32;

            // Local file header
            out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
            out.extend_from_slice(&20u16.to_le_bytes());
            out.extend_from_slice(&entry.flags.to_le_bytes());
            out.extend_from_slice(&method.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&crc.to_le_bytes());
            out.extend_from_slice(&comp_size.to_le_bytes());
            out.extend_from_slice(&uncomp_size.to_le_bytes());
            out.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(name_bytes);
            out.extend_from_slice(&compressed);

            // Central directory header
            cd.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
            cd.extend_from_slice(&((3u16 << 8) | 20u16).to_le_bytes());
            cd.extend_from_slice(&20u16.to_le_bytes());
            cd.extend_from_slice(&entry.flags.to_le_bytes());
            cd.extend_from_slice(&method.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&crc.to_le_bytes());
            cd.extend_from_slice(&comp_size.to_le_bytes());
            cd.extend_from_slice(&uncomp_size.to_le_bytes());
            cd.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&entry.external_attr.to_le_bytes());
            cd.extend_from_slice(&local_offset.to_le_bytes());
            cd.extend_from_slice(name_bytes);
        }

        let cd_offset = out.len() as u32;
        let cd_size = cd.len() as u32;
        out.extend_from_slice(&cd);

        // EOCD
        let count = entries.len() as u16;
        out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&count.to_le_bytes());
        out.extend_from_slice(&count.to_le_bytes());
        out.extend_from_slice(&cd_size.to_le_bytes());
        out.extend_from_slice(&cd_offset.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out
    }
}

#[cfg(test)]
mod tests {
    use super::test_zip_builder::{build_zip, ZipEntrySpec};
    use super::*;

    #[test]
    fn parses_valid_root_and_single_folder_zips_with_optional_styles() {
        let root_zip = build_zip(&[
            ZipEntrySpec::deflated("manifest.json", br#"{"id":"demo"}"#),
            ZipEntrySpec::deflated("main.js", b"export default {}"),
            ZipEntrySpec::stored("styles.css", b".demo { color: inherit; }"),
        ]);
        let extracted = parse_community_plugin_zip(&root_zip).unwrap();
        assert_eq!(extracted.manifest_json, r#"{"id":"demo"}"#);
        assert_eq!(extracted.main_js, "export default {}");
        assert_eq!(
            extracted.styles_css.as_deref(),
            Some(".demo { color: inherit; }")
        );

        let folder_zip = build_zip(&[
            ZipEntrySpec {
                name: "my-plugin/",
                data: b"",
                deflate: false,
                external_attr: 0o040_755 << 16,
                flags: 0,
                corrupt_crc: false,
            },
            ZipEntrySpec::deflated("my-plugin/manifest.json", br#"{"id":"demo"}"#),
            ZipEntrySpec::stored("my-plugin/main.js", b"export default {}"),
        ]);
        let extracted_folder = parse_community_plugin_zip(&folder_zip).unwrap();
        assert_eq!(extracted_folder.manifest_json, r#"{"id":"demo"}"#);
        assert_eq!(extracted_folder.main_js, "export default {}");
        assert!(extracted_folder.styles_css.is_none());
    }

    #[test]
    fn rejects_path_traversal_symlinks_extra_files_and_missing_files() {
        for bad_name in [
            "../manifest.json",
            "/manifest.json",
            "top/../../main.js",
            "top\\main.js",
            "C:main.js",
        ] {
            let zip = build_zip(&[
                ZipEntrySpec::stored(bad_name, b"{}"),
                ZipEntrySpec::stored("main.js", b"export default {}"),
            ]);
            assert_eq!(
                parse_community_plugin_zip(&zip).unwrap_err().code,
                "PATH_TRAVERSAL",
                "{bad_name}"
            );
        }

        // Symlink entry refused
        let symlink_zip = build_zip(&[
            ZipEntrySpec::stored("manifest.json", b"{}"),
            ZipEntrySpec {
                name: "main.js",
                data: b"/etc/passwd",
                deflate: false,
                external_attr: 0o120_777 << 16,
                flags: 0,
                corrupt_crc: false,
            },
        ]);
        assert_eq!(
            parse_community_plugin_zip(&symlink_zip).unwrap_err().code,
            "PATH_TRAVERSAL"
        );

        // Extra file refused
        let extra_zip = build_zip(&[
            ZipEntrySpec::stored("manifest.json", b"{}"),
            ZipEntrySpec::stored("main.js", b"export default {}"),
            ZipEntrySpec::stored("evil.sh", b"rm -rf /"),
        ]);
        assert_eq!(
            parse_community_plugin_zip(&extra_zip).unwrap_err().code,
            "INVALID_ARCHIVE"
        );

        // Missing main.js or manifest.json refused
        let no_main = build_zip(&[ZipEntrySpec::stored("manifest.json", b"{}")]);
        assert_eq!(
            parse_community_plugin_zip(&no_main).unwrap_err().code,
            "INVALID_ARCHIVE"
        );
        let no_manifest = build_zip(&[ZipEntrySpec::stored("main.js", b"export default {}")]);
        assert_eq!(
            parse_community_plugin_zip(&no_manifest).unwrap_err().code,
            "INVALID_ARCHIVE"
        );

        // Duplicate entry refused
        let dup_zip = build_zip(&[
            ZipEntrySpec::stored("manifest.json", b"{}"),
            ZipEntrySpec::stored("main.js", b"1"),
            ZipEntrySpec::stored("main.js", b"2"),
        ]);
        assert_eq!(
            parse_community_plugin_zip(&dup_zip).unwrap_err().code,
            "INVALID_ARCHIVE"
        );

        // Mixed root + folder refused
        let mixed_zip = build_zip(&[
            ZipEntrySpec::stored("manifest.json", b"{}"),
            ZipEntrySpec::stored("sub/main.js", b"export default {}"),
        ]);
        assert_eq!(
            parse_community_plugin_zip(&mixed_zip).unwrap_err().code,
            "INVALID_ARCHIVE"
        );
    }

    #[test]
    fn enforces_size_entry_count_crc_and_utf8_caps() {
        // Oversize uncompressed (zip bomb protection)
        let big_payload = vec![b'a'; 4096];
        let bomb_zip = build_zip(&[
            ZipEntrySpec::deflated("manifest.json", b"{}"),
            ZipEntrySpec::deflated("main.js", &big_payload),
        ]);
        assert_eq!(
            parse_community_plugin_zip_with_limits(&bomb_zip, 1024 * 1024, 1024, 32)
                .unwrap_err()
                .code,
            "INVALID_ARCHIVE"
        );

        // Oversize archive
        assert_eq!(
            parse_community_plugin_zip_with_limits(&bomb_zip, 10, 1024 * 1024, 32)
                .unwrap_err()
                .code,
            "INVALID_ARCHIVE"
        );

        // Too many entries
        let many_entries: Vec<ZipEntrySpec<'_>> = (0..5)
            .map(|_| ZipEntrySpec::stored("manifest.json", b"{}"))
            .collect();
        let many_zip = build_zip(&many_entries);
        assert_eq!(
            parse_community_plugin_zip_with_limits(&many_zip, 1024 * 1024, 1024 * 1024, 3)
                .unwrap_err()
                .code,
            "INVALID_ARCHIVE"
        );

        // Corrupt CRC
        let bad_crc = build_zip(&[
            ZipEntrySpec::stored("manifest.json", b"{}"),
            ZipEntrySpec {
                name: "main.js",
                data: b"export default {}",
                deflate: false,
                external_attr: 0o100_644 << 16,
                flags: 0,
                corrupt_crc: true,
            },
        ]);
        assert_eq!(
            parse_community_plugin_zip(&bad_crc).unwrap_err().code,
            "INVALID_ARCHIVE"
        );

        // Non-UTF-8 manifest
        let bad_utf8 = build_zip(&[
            ZipEntrySpec::stored("manifest.json", &[0xFF, 0xFE, 0x00]),
            ZipEntrySpec::stored("main.js", b"export default {}"),
        ]);
        assert_eq!(
            parse_community_plugin_zip(&bad_utf8).unwrap_err().code,
            "INVALID_ARCHIVE"
        );
    }
}
