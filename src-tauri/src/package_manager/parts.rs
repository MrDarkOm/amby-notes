use std::path::Path;

use crate::paths;

use super::*;

/// Why a part of a plugin package was not read. The renderer branches on these codes.
const REFUSED: &str = "partRefused";
const VERSION_CHANGED: &str = "partVersionChanged";
const MISSING: &str = "partMissing";
const UNREADABLE: &str = "partUnreadable";

/// Reads one more file of an installed plugin package: code the plugin loads only when it is
/// needed. The package passes the same checks as when its entry is loaded.
pub fn read_module_part(
    app: &tauri::AppHandle,
    module_id: &str,
    version: &str,
    path: &str,
) -> Result<String, String> {
    let _guard = PACKAGE_GATE.lock().map_err(|_| UNREADABLE.to_string())?;
    let app_root = crate::app_data::app_root(app).map_err(|_| UNREADABLE.to_string())?;
    let root = modules_root(app).map_err(|_| UNREADABLE.to_string())?;
    read_module_part_at(
        &root,
        (module_id, version, path),
        is_third_party_plugins_enabled(&app_root),
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )
}

fn read_module_part_at(
    root: &Path,
    (module_id, version, path): (&str, &str, &str),
    third_party_enabled: bool,
    trusted_key_id: &str,
    trusted_public_key_hex: &str,
) -> Result<String, String> {
    let manifest = if TRUSTED_OFFICIAL_RENDERER_MODULES.contains(&module_id) {
        read_verified_official_module_at(root, module_id, trusted_key_id, trusted_public_key_hex)
            .map_err(|_| REFUSED.to_string())?
            .manifest
    } else {
        read_community_module_at(root, module_id, third_party_enabled)
            .map_err(|_| REFUSED.to_string())?
            .manifest
    };
    // An update replaced the package while the older code still runs: its parts do not fit together.
    if manifest.version != version {
        return Err(VERSION_CHANGED.to_string());
    }
    let hash = manifest.checksums.get(path).ok_or(MISSING)?;
    let active_dir = paths::confine_rel_no_symlinks(root, module_id)
        .and_then(|dir| paths::confine_rel_no_symlinks(&dir, version))
        .map_err(|_| UNREADABLE.to_string())?;
    read_verified_package_text(&active_dir, path, hash).map_err(|_| UNREADABLE.to_string())
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::fs;

    use super::*;

    const EDITOR: &str = "export const editor = 1;";

    #[test]
    fn a_part_is_read_only_from_the_checked_package_that_runs() {
        use ring::signature::{Ed25519KeyPair, KeyPair};
        let random = ring::rand::SystemRandom::new();
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&random).unwrap();
        let pair = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
        let hex = |bytes: &[u8]| bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
        let public_hex = hex(pair.public_key().as_ref());

        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let version = env!("CARGO_PKG_VERSION");
        let files = BTreeMap::from([
            ("index.js".to_string(), "export default {};".to_string()),
            ("editor.js".to_string(), EDITOR.to_string()),
        ]);
        let mut manifest = ModuleManifest {
            format_version: 1,
            id: "amby.creative".into(),
            name: "Test".into(),
            version: version.into(),
            publisher: "Amby".into(),
            kind: "official".into(),
            api_version: Some(PLUGIN_API_VERSION),
            min_app_version: version.into(),
            max_app_version: None,
            entry: "index.js".into(),
            style: None,
            tokens: None,
            permissions: vec!["vault.read".into()],
            checksums: files
                .iter()
                .map(|(path, text)| (path.clone(), compute_sha256(text.as_bytes())))
                .collect(),
            signature: ModuleSignature {
                key_id: "test-key".into(),
                sig: String::new(),
            },
            dependencies: None,
            description: None,
            author_url: None,
        };
        let signed = pair.sign(&canonical_manifest_bytes(&manifest).unwrap());
        manifest.signature.sig = format!("ed25519:{}", hex(signed.as_ref()));
        let staged = stage_module_at_with(
            &root,
            "test".into(),
            manifest,
            files,
            "test-key",
            &public_hex,
        )
        .unwrap();
        publish_module_with_writer_and_trust(
            &root,
            staged.staging_id,
            "amby.creative".into(),
            version.into(),
            "test-key",
            &public_hex,
            atomic_write_versions,
        )
        .unwrap();

        let read = |id: &str, version: &str, path: &str, key: &str| {
            read_module_part_at(&root, (id, version, path), false, "test-key", key)
        };
        let id = "amby.creative";
        assert_eq!(read(id, version, "editor.js", &public_hex).unwrap(), EDITOR);
        let failure = |result: Result<String, String>| result.unwrap_err();
        assert_eq!(
            failure(read(id, "0.0.1", "editor.js", &public_hex)),
            VERSION_CHANGED
        );
        for path in ["other.js", "../editor.js", "manifest.json", ""] {
            assert_eq!(failure(read(id, version, path, &public_hex)), MISSING);
        }
        assert_eq!(
            failure(read(id, version, "editor.js", &"0".repeat(64))),
            REFUSED
        );
        // Community plugins are off.
        assert_eq!(
            failure(read("example.plugin", version, "editor.js", &public_hex)),
            REFUSED
        );
        fs::write(root.join(id).join(version).join("editor.js"), "evil()").unwrap();
        assert_eq!(
            failure(read(id, version, "editor.js", &public_hex)),
            REFUSED
        );
    }
}
