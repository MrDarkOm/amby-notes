#[test]
fn store_details_urls_are_built_only_for_valid_github_repos() {
    assert_eq!(
        plugin_readme_url("alice/amby-kanban").unwrap().as_str(),
        "https://api.github.com/repos/alice/amby-kanban/readme"
    );
    assert_eq!(
        plugin_latest_release_url("alice/amby-kanban")
            .unwrap()
            .as_str(),
        "https://api.github.com/repos/alice/amby-kanban/releases/latest"
    );
    assert!(plugin_readme_url("alice/../x").is_err());
    assert!(plugin_latest_release_url("https://evil.example/x").is_err());
}

#[test]
fn readme_images_are_fetched_only_from_github_image_hosts() {
    for ok in [
        "https://camo.githubusercontent.com/abc/def",
        "https://raw.githubusercontent.com/a/b/HEAD/shot.png",
        "https://user-images.githubusercontent.com/1/x.gif",
        "https://private-user-images.githubusercontent.com/1/x.png?jwt=t",
        "https://github.com/a/b/raw/HEAD/shot.png",
        "https://github.com/user-attachments/assets/0f1e",
    ] {
        assert!(validate_readme_image_url(ok).is_ok(), "{ok}");
    }
    for bad in [
        "http://camo.githubusercontent.com/abc",
        "https://evil.example/x.png",
        "https://githubusercontent.com.evil.example/x.png",
        "https://github.com/a/b/blob/HEAD/x.png",
        "https://user:pw@raw.githubusercontent.com/a/b/HEAD/x.png",
        "https://raw.githubusercontent.com:8443/a/b/HEAD/x.png",
    ] {
        assert!(validate_readme_image_url(bad).is_err(), "{bad}");
    }
}

#[test]
fn readme_images_become_data_urls_only_for_image_types() {
    assert_eq!(
        readme_image_data_url(Some("image/png"), b"abc").as_deref(),
        Some("data:image/png;base64,YWJj")
    );
    assert_eq!(
        readme_image_data_url(Some("image/svg+xml; charset=utf-8"), b"<svg/>").as_deref(),
        Some("data:image/svg+xml;base64,PHN2Zy8+")
    );
    assert_eq!(readme_image_data_url(Some("text/html"), b"<p>"), None);
    assert_eq!(readme_image_data_url(None, b"abc"), None);
}

#[test]
fn store_details_read_the_package_size_from_release_assets() {
    let packaged = br#"{"assets":[{"name":"notes.txt","size":5},{"name":"amby.creative-0.1.0.amby-pkg","size":120000}]}"#;
    assert_eq!(parse_release_package_size(packaged), Some(120000));
    let loose = br#"{"assets":[{"name":"manifest.json","size":300},{"name":"main.js","size":50000},{"name":"styles.css","size":700},{"name":"README.md","size":9}]}"#;
    assert_eq!(parse_release_package_size(loose), Some(51000));
    assert_eq!(parse_release_package_size(br#"{"assets":[]}"#), None);
    assert_eq!(parse_release_package_size(b"nope"), None);
}

#[test]
fn store_details_parse_readme_and_release_date_defensively() {
    assert_eq!(
        decode_plugin_readme(b"\xEF\xBB\xBF<h1>Title</h1>").as_deref(),
        Some("<h1>Title</h1>")
    );
    assert_eq!(decode_plugin_readme(&[0xff, 0xfe, 0x00]), None);
    assert_eq!(
        parse_release_published_at(br#"{"published_at":"2026-12-08T10:00:00Z"}"#).as_deref(),
        Some("2026-12-08T10:00:00Z")
    );
    assert_eq!(
        parse_release_published_at(br#"{"published_at":null}"#),
        None
    );
    assert_eq!(
        parse_release_published_at(br#"{"published_at":"<script>"}"#),
        None
    );
    assert_eq!(parse_release_published_at(b"not json"), None);
}

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use super::*;

fn injected(what: &str) -> PackageError {
    PackageError::Io(std::io::Error::other(what.to_string()))
}

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let root =
            std::env::temp_dir().join(format!("amby-package-test-{}", ulid::Ulid::generate()));
        fs::create_dir(&root).unwrap();
        Self(root.canonicalize().unwrap())
    }
    fn stage(&self, version: &str) -> StagedPackageInfo {
        let (manifest, files) = payload(version);
        stage_module_at(&self.0, "client-hint".into(), manifest, files).unwrap()
    }
    fn publish(&self, version: &str) {
        let stage = self.stage(version);
        publish_module_at(
            &self.0,
            stage.staging_id,
            "example.plugin".into(),
            version.into(),
        )
        .unwrap();
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn payload(version: &str) -> (ModuleManifest, BTreeMap<String, String>) {
    let files: BTreeMap<String, String> = BTreeMap::from([(
        "lib/index.js".into(),
        format!("export const version = '{version}';"),
    )]);
    let manifest = ModuleManifest {
        format_version: 1,
        id: "example.plugin".into(),
        name: "Example".into(),
        version: version.into(),
        publisher: "Example".into(),
        kind: "community".into(),
        api_version: Some(PLUGIN_API_VERSION),
        min_app_version: "0.1.5".into(),
        max_app_version: None,
        entry: "lib/index.js".into(),
        style: None,
        tokens: None,
        permissions: vec![],
        checksums: files
            .iter()
            .map(|(path, content)| (path.clone(), compute_sha256(content.as_bytes())))
            .collect(),
        signature: ModuleSignature {
            key_id: "".into(),
            sig: "".into(),
        },
        dependencies: None,
        description: None,
        author_url: None,
    };
    (manifest, files)
}

#[test]
fn install_retry_of_a_retained_version_does_not_leave_staging() {
    let root = Fixture::new();
    root.publish("1.0.0");
    root.publish("2.0.0");
    rollback_module_at(&root.0, "example.plugin".into()).unwrap();
    let module = root.0.join("example.plugin");
    let before = fs::read(module.join("versions.json")).unwrap();

    for _ in 0..2 {
        let (manifest, files) = payload("2.0.0");
        let refusal = publish_prepared_package_at(
            &root.0,
            PreparedPluginPackage {
                manifest,
                files,
                trust: "community".into(),
                source: "zip".into(),
            },
            OFFICIAL_ED25519_KEY_ID,
            OFFICIAL_ED25519_PUBLIC_KEY_HEX,
        )
        .unwrap_err();
        assert_eq!(refusal.code, "VERSION_NOT_NEWER");
        assert_eq!(fs::read(module.join("versions.json")).unwrap(), before);
        assert!(module.join("2.0.0/lib/index.js").is_file());
        assert_eq!(fs::read_dir(root.0.join(".staging")).unwrap().count(), 0);
    }
}

#[test]
fn install_discards_a_stage_when_publish_fails_before_the_journal() {
    let root = Fixture::new();
    let (mut manifest, files) = payload("1.0.0");
    manifest.dependencies = Some(BTreeMap::from([("missing.plugin".into(), "1.0.0".into())]));
    let refusal = publish_prepared_package_at(
        &root.0,
        PreparedPluginPackage {
            manifest,
            files,
            trust: "community".into(),
            source: "zip".into(),
        },
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )
    .unwrap_err();

    assert_eq!(refusal.code, "UNSATISFIED_DEPENDENCIES");
    assert!(!root.0.join("example.plugin/pending-publish.json").exists());
    assert_eq!(fs::read_dir(root.0.join(".staging")).unwrap().count(), 0);
}

#[test]
fn package_lifecycle_preserves_versions_and_resolves_verified_entry() {
    let root = Fixture::new();
    let first = root.stage("1.0.0");
    let second = root.stage("1.0.0");
    assert_ne!(first.staging_id, "client-hint");
    assert_ne!(first.staging_id, second.staging_id);
    publish_module_at(
        &root.0,
        first.staging_id,
        "example.plugin".into(),
        "1.0.0".into(),
    )
    .unwrap();
    let original =
        fs::read(get_module_entry_path_at(&root.0, "example.plugin".into()).unwrap()).unwrap();
    assert!(publish_module_at(
        &root.0,
        second.staging_id,
        "example.plugin".into(),
        "1.0.0".into()
    )
    .is_err());
    assert_eq!(
        fs::read(get_module_entry_path_at(&root.0, "example.plugin".into()).unwrap()).unwrap(),
        original
    );
    root.publish("1.1.0-beta.1+build");
    let info = list_installed_modules_at(&root.0).unwrap().remove(0);
    assert_eq!(info.installed_versions, ["1.0.0", "1.1.0-beta.1+build"]);
    assert_eq!(info.active_version, "1.1.0-beta.1+build");
    rollback_module_at(&root.0, "example.plugin".into()).unwrap();
    assert_eq!(
        fs::read(get_module_entry_path_at(&root.0, "example.plugin".into()).unwrap()).unwrap(),
        original
    );
    uninstall_module_at(&root.0, "example.plugin".into()).unwrap();
    assert!(list_installed_modules_at(&root.0).unwrap().is_empty());
}

#[test]
fn community_packages_are_rejected_while_third_party_modules_are_disabled() {
    let root = Fixture::new();
    // A package staged while the gate was open must not be publishable once closed.
    let staged = root.stage("1.0.0");
    TEST_THIRD_PARTY_ALLOWED.with(|value| value.set(false));
    let (manifest, files) = payload("1.0.0");
    assert_eq!(manifest.kind, "community");
    let rejected = stage_module_at(&root.0, "hint".into(), manifest, files);
    assert!(rejected.is_err());
    assert!(publish_module_at(
        &root.0,
        staged.staging_id,
        "example.plugin".into(),
        "1.0.0".into()
    )
    .is_err());
    assert!(list_installed_modules_at(&root.0).unwrap().is_empty());
    // Official packages are not affected by the gate.
    let (mut official, _) = payload("1.0.0");
    official.kind = "official".into();
    assert!(ensure_package_kind_allowed(&official).is_ok());
}

struct CountingChunks {
    remaining: usize,
    pulled: usize,
}
impl ChunkSource for CountingChunks {
    async fn next_chunk(&mut self) -> Result<Option<Vec<u8>>, PackageError> {
        if self.remaining == 0 {
            return Ok(None);
        }
        self.remaining -= 1;
        self.pulled += 1;
        Ok(Some(vec![0; 10]))
    }
}

#[test]
fn oversized_body_is_refused_before_it_is_read_in_full() {
    let mut source = CountingChunks {
        remaining: 1000,
        pulled: 0,
    };
    let result = tauri::async_runtime::block_on(read_body_limited(&mut source, 95));
    assert!(matches!(
        result,
        Err(PackageError::TooLarge(PACKAGE_TOO_LARGE))
    ));
    assert!(source.pulled <= 10, "pulled {} chunks", source.pulled);

    let mut fits = CountingChunks {
        remaining: 9,
        pulled: 0,
    };
    let body = tauri::async_runtime::block_on(read_body_limited(&mut fits, 95)).unwrap();
    assert_eq!(body.len(), 90);
}

#[test]
fn publishing_an_older_version_than_the_active_one_is_refused() {
    let root = Fixture::new();
    root.publish("2.0.0");
    let history = root.0.join("example.plugin/versions.json");
    let original = fs::read(&history).unwrap();
    let older = root.stage("1.5.0");
    let result = publish_module_at(
        &root.0,
        older.staging_id,
        "example.plugin".into(),
        "1.5.0".into(),
    );
    assert!(result.is_err(), "downgrade was published");
    assert_eq!(fs::read(&history).unwrap(), original);
    let info = list_installed_modules_at(&root.0).unwrap().remove(0);
    assert_eq!(info.active_version, "2.0.0");
    assert_eq!(info.installed_versions, ["2.0.0"]);
}

#[test]
fn invalid_identifiers_and_aliased_package_paths_are_rejected() {
    let root = Fixture::new();
    for bad in [
        "",
        "..",
        "../escape",
        "/absolute",
        "C:\\escape",
        "x/y",
        ".staging",
    ] {
        assert!(uninstall_module_at(&root.0, bad.into()).is_err(), "{bad}");
        assert!(rollback_module_at(&root.0, bad.into()).is_err(), "{bad}");
        assert!(
            get_module_entry_path_at(&root.0, bad.into()).is_err(),
            "{bad}"
        );
    }
    for bad in ["", "1", "1.2", "01.2.3", "../1.0.0", "1.0.0/child"] {
        assert!(validate_module_version(bad).is_err(), "{bad}");
    }
    for bad in [
        "a//b", "a/./b", "a/../b", "a/", "C:stream", "a\\b", "a/NUL.js", "a/file.", "a/file ",
    ] {
        assert!(validate_relative_package_path(bad).is_err(), "{bad}");
    }
    for invalid in ["éé", "0é0", "💥", "0g"] {
        assert!(hex_decode(invalid).is_err());
    }
}

#[test]
fn staging_requires_exact_file_set_and_a_declared_entry() {
    let root = Fixture::new();
    let (manifest, mut files) = payload("1.0.0");
    files.insert("extra.js".into(), "extra".into());
    assert!(stage_module_at(&root.0, "hint".into(), manifest.clone(), files).is_err());
    let (_, files) = payload("1.0.0");
    let mut bad = manifest;
    bad.entry = "missing.js".into();
    assert!(stage_module_at(&root.0, "hint".into(), bad, files).is_err());
    assert!(fs::read_dir(&root.0).unwrap().next().is_none());
}

#[test]
fn publish_revalidates_identity_and_staged_bytes_before_switching_version() {
    let root = Fixture::new();
    root.publish("1.0.0");
    let history = root.0.join("example.plugin/versions.json");
    let original = fs::read(&history).unwrap();
    let staged = root.stage("2.0.0");
    assert!(publish_module_at(
        &root.0,
        staged.staging_id.clone(),
        "different.plugin".into(),
        "2.0.0".into()
    )
    .is_err());
    fs::write(
        Path::new(&staged.staging_path).join("lib/index.js"),
        "changed",
    )
    .unwrap();
    assert!(publish_module_at(
        &root.0,
        staged.staging_id,
        "example.plugin".into(),
        "2.0.0".into()
    )
    .is_err());
    assert_eq!(fs::read(&history).unwrap(), original);
    assert!(!root.0.join("example.plugin/2.0.0").exists());
}

#[test]
fn corrupted_history_and_entry_are_never_exposed_as_executable_paths() {
    let root = Fixture::new();
    root.publish("1.0.0");
    let entry = get_module_entry_path_at(&root.0, "example.plugin".into()).unwrap();
    fs::write(&entry, "tampered").unwrap();
    assert!(get_module_entry_path_at(&root.0, "example.plugin".into()).is_err());
    assert!(list_installed_modules_at(&root.0).is_err());
    let history = root.0.join("example.plugin/versions.json");
    let corrupt = br#"{"activeVersion":"../../outside","installedVersions":["../../outside"]}"#;
    fs::write(&history, corrupt).unwrap();
    assert!(get_module_entry_path_at(&root.0, "example.plugin".into()).is_err());
    assert!(rollback_module_at(&root.0, "example.plugin".into()).is_err());
    let stage = root.stage("2.0.0");
    assert!(publish_module_at(
        &root.0,
        stage.staging_id,
        "example.plugin".into(),
        "2.0.0".into()
    )
    .is_err());
    assert_eq!(fs::read(&history).unwrap(), corrupt);
}

#[test]
fn first_install_can_retry_the_consumed_staging_handle_after_metadata_failure() {
    let root = Fixture::new();
    let stage = root.stage("1.0.0");
    assert!(publish_module_with_writer(
        &root.0,
        stage.staging_id.clone(),
        "example.plugin".into(),
        "1.0.0".into(),
        |_, _| Err(injected("write failure"))
    )
    .is_err());
    assert!(!Path::new(&stage.staging_path).exists());
    publish_module_at(
        &root.0,
        stage.staging_id,
        "example.plugin".into(),
        "1.0.0".into(),
    )
    .unwrap();
    let info = list_installed_modules_at(&root.0).unwrap().remove(0);
    assert_eq!(info.active_version, "1.0.0");
    assert!(!root.0.join("example.plugin/pending-publish.json").exists());
}

#[test]
fn recovery_rejects_a_tampered_publication_journal_without_rewriting_history() {
    let root = Fixture::new();
    root.publish("1.0.0");
    let history = root.0.join("example.plugin/versions.json");
    let before = fs::read(&history).unwrap();
    let stage = root.stage("2.0.0");
    assert!(publish_module_with_writer(
        &root.0,
        stage.staging_id,
        "example.plugin".into(),
        "2.0.0".into(),
        |_, _| Err(injected("write failure"))
    )
    .is_err());
    let journal_path = root.0.join("example.plugin/pending-publish.json");
    let mut journal: PendingModulePublish =
        serde_json::from_slice(&fs::read(&journal_path).unwrap()).unwrap();
    journal.manifest.version = "../../outside".into();
    fs::write(&journal_path, serde_json::to_vec(&journal).unwrap()).unwrap();
    assert!(get_module_entry_path_at(&root.0, "example.plugin".into()).is_err());
    assert_eq!(fs::read(&history).unwrap(), before);
}

#[test]
fn recovery_validates_previous_history_even_after_next_metadata_was_published() {
    let root = Fixture::new();
    root.publish("1.0.0");
    let stage = root.stage("2.0.0");
    assert!(publish_module_with_writer(
        &root.0,
        stage.staging_id,
        "example.plugin".into(),
        "2.0.0".into(),
        |path, meta| {
            atomic_write_versions(path, meta)?;
            Err(injected("failure after metadata publication"))
        }
    )
    .is_err());
    let history = root.0.join("example.plugin/versions.json");
    let before = fs::read(&history).unwrap();
    let path = root.0.join("example.plugin/pending-publish.json");
    let mut journal: PendingModulePublish =
        serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    journal.previous_meta.as_mut().unwrap().active_version = "../../outside".into();
    fs::write(&path, serde_json::to_vec(&journal).unwrap()).unwrap();
    let before_journal = fs::read(&path).unwrap();
    assert!(get_module_entry_path_at(&root.0, "example.plugin".into()).is_err());
    assert_eq!(fs::read(&history).unwrap(), before);
    assert_eq!(fs::read(&path).unwrap(), before_journal);
}

#[test]
fn failed_metadata_publication_retains_old_and_new_version_files() {
    for published in [false, true] {
        let root = Fixture::new();
        root.publish("1.0.0");
        let stage = root.stage("2.0.0");
        let result = publish_module_with_writer(
            &root.0,
            stage.staging_id,
            "example.plugin".into(),
            "2.0.0".into(),
            |path, meta| {
                if published {
                    atomic_write_versions(path, meta)?;
                }
                Err(injected("metadata write/sync failure"))
            },
        );
        assert!(result.unwrap_err().to_string().contains("retained"));
        assert!(root.0.join("example.plugin/1.0.0/lib/index.js").is_file());
        assert!(root.0.join("example.plugin/2.0.0/lib/index.js").is_file());
        let entry = get_module_entry_path_at(&root.0, "example.plugin".into()).unwrap();
        assert!(entry.contains("2.0.0"));
        assert!(!root.0.join("example.plugin/pending-publish.json").exists());
    }
}

#[cfg(unix)]
#[test]
fn symlink_aliases_cannot_publish_read_rollback_or_delete_another_package() {
    use std::os::unix::fs::symlink;
    let root = Fixture::new();
    root.publish("1.0.0");
    let target = root.0.join("example.plugin");
    symlink(&target, root.0.join("alias.plugin")).unwrap();
    assert!(uninstall_module_at(&root.0, "alias.plugin".into()).is_err());
    assert!(get_module_entry_path_at(&root.0, "alias.plugin".into()).is_err());
    assert!(rollback_module_at(&root.0, "alias.plugin".into()).is_err());
    assert!(list_installed_modules_at(&root.0).is_err());
    assert!(target.join("1.0.0/lib/index.js").is_file());
    let stage = root.stage("2.0.0");
    let staging = root.0.join(".staging");
    symlink(&stage.staging_path, staging.join("alias")).unwrap();
    assert!(publish_module_at(
        &root.0,
        "alias".into(),
        "example.plugin".into(),
        "2.0.0".into()
    )
    .is_err());
    let entry = Path::new(&stage.staging_path).join("lib/index.js");
    fs::remove_file(&entry).unwrap();
    symlink(target.join("1.0.0/lib/index.js"), &entry).unwrap();
    assert!(publish_module_at(
        &root.0,
        stage.staging_id,
        "example.plugin".into(),
        "2.0.0".into()
    )
    .is_err());
}

/// Public half of the leaked key `amby-official-2026` (revoked, MOD-01).
/// Only the public half is kept, to prove it is no longer trusted.
const REVOKED_PUBLIC_KEY_HEX: &str =
    "540caa0bdc9a519b774ad2ee4fb3e2278d149ee0ecfaa0d54ba75e6ad66c9dda";
const REVOKED_KEY_ID: &str = "amby-official-2026";
const PLACEHOLDER_PUBLIC_KEY_HEX: &str =
    "0000000000000000000000000000000000000000000000000000000000000000";

/// Test-only ephemeral signing key; never trusted in production builds.
struct TestSigner {
    pair: ring::signature::Ed25519KeyPair,
    public_hex: String,
}

impl TestSigner {
    fn new() -> Self {
        use ring::signature::KeyPair;
        let rng = ring::rand::SystemRandom::new();
        let pkcs8 = ring::signature::Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
        let pair = ring::signature::Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
        let public_hex = pair
            .public_key()
            .as_ref()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        Self { pair, public_hex }
    }

    fn sign(&self, message: &[u8]) -> String {
        let sig: String = self
            .pair
            .sign(message)
            .as_ref()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        format!("ed25519:{sig}")
    }

    fn official_manifest(&self, key_id: &str) -> ModuleManifest {
        let (mut manifest, _) = payload("1.0.0");
        manifest.kind = "official".into();
        manifest.signature.key_id = key_id.into();
        let bytes = canonical_manifest_bytes(&manifest).unwrap();
        manifest.signature.sig = self.sign(&bytes);
        manifest
    }
}

#[test]
fn test_ed25519_verification_rejects_fake_signature() {
    let signer = TestSigner::new();
    let msg = b"amby-package-manifest-test-payload";
    let res = verify_ed25519(&signer.public_hex, msg, "ed25519:anything");
    assert!(res.is_err() || !res.unwrap());

    let random_hex_sig = format!("ed25519:{}", "00112233".repeat(16));
    assert!(!verify_ed25519(&signer.public_hex, msg, &random_hex_sig).unwrap());
}

#[test]
fn test_ed25519_verification_accepts_valid_signature() {
    let signer = TestSigner::new();
    let msg = b"amby-package-manifest-test-payload";
    let sig = signer.sign(msg);
    assert!(verify_ed25519(&signer.public_hex, msg, &sig).unwrap());
    assert!(!verify_ed25519(&signer.public_hex, b"other", &sig).unwrap());
}

#[test]
fn all_zero_public_key_never_verifies() {
    let signer = TestSigner::new();
    let msg = b"amby-package-manifest-test-payload";
    let sig = signer.sign(msg);
    assert!(!verify_ed25519(PLACEHOLDER_PUBLIC_KEY_HEX, msg, &sig).unwrap());
    assert!(!verify_ed25519(PLACEHOLDER_PUBLIC_KEY_HEX, msg, &"0".repeat(128)).unwrap());
}

#[test]
fn signed_official_manifest_verifies_only_against_its_own_trust_anchor() {
    let signer = TestSigner::new();
    let other = TestSigner::new();
    let manifest = signer.official_manifest("test-key");
    assert!(verify_manifest_signature_with(&manifest, "test-key", &signer.public_hex).unwrap());
    assert!(!verify_manifest_signature_with(&manifest, "test-key", &other.public_hex).unwrap());
    assert!(!verify_manifest_signature_with(&manifest, "other-id", &signer.public_hex).unwrap());
}

#[test]
fn production_trust_rejects_test_signed_and_revoked_key_packages() {
    let signer = TestSigner::new();
    // A package signed with a test key never passes the production trust.
    assert_ne!(OFFICIAL_ED25519_PUBLIC_KEY_HEX, signer.public_hex);
    let manifest = signer.official_manifest(OFFICIAL_ED25519_KEY_ID);
    assert!(!verify_manifest_signature(&manifest).unwrap());
    // The revoked key id is refused even with a signature that is valid for it.
    let revoked = signer.official_manifest(REVOKED_KEY_ID);
    assert!(!verify_manifest_signature(&revoked).unwrap());
    assert!(
        !verify_manifest_signature_with(&revoked, OFFICIAL_ED25519_KEY_ID, &signer.public_hex)
            .unwrap()
    );
}

#[test]
fn revoked_public_key_is_not_trusted_anywhere() {
    assert_ne!(OFFICIAL_ED25519_PUBLIC_KEY_HEX, REVOKED_PUBLIC_KEY_HEX);
    assert_ne!(OFFICIAL_ED25519_KEY_ID, REVOKED_KEY_ID);
    // Production code now spans several files; none of them may contain the revoked key.
    for production in [
        include_str!("mod.rs"),
        include_str!("community.rs"),
        include_str!("community_install.rs"),
        include_str!("development.rs"),
        include_str!("github.rs"),
        include_str!("installation.rs"),
        include_str!("manifest.rs"),
        include_str!("official.rs"),
        include_str!("plugin_tokens.rs"),
        include_str!("publication.rs"),
        include_str!("verification.rs"),
        include_str!("versions.rs"),
    ] {
        assert!(!production
            .replace("\r\n", "\n")
            .contains(REVOKED_PUBLIC_KEY_HEX));
    }
    let frontend = include_str!("../../../src/lib/modules/package-manager/validator.ts");
    assert!(!frontend.contains(REVOKED_PUBLIC_KEY_HEX));
    assert!(!frontend.contains("amby-official-2026\""));
}

#[test]
fn untrusted_official_key_keeps_third_party_and_execution_disabled() {
    let provisioned = OFFICIAL_ED25519_PUBLIC_KEY_HEX != PLACEHOLDER_PUBLIC_KEY_HEX
        && OFFICIAL_ED25519_PUBLIC_KEY_HEX != REVOKED_PUBLIC_KEY_HEX;
    let execution_enabled = include_str!("../../../src/lib/modules/host/execution-policy.ts")
        .contains("INSTALLED_MODULE_EXECUTION_ENABLED = true");
    if !provisioned {
        assert!(
            !std::hint::black_box(THIRD_PARTY_PACKAGES_ENABLED),
            "third-party packages enabled while the official key is not provisioned (MOD-01)"
        );
        assert!(
            !execution_enabled,
            "installed-module execution enabled while the official key is not provisioned (MOD-01)"
        );
    }
}

#[test]
fn test_path_confinement_rejects_traversals() {
    assert!(validate_path_confinement(&["../outside.js".to_string()]).is_err());
    assert!(validate_path_confinement(&["/root.js".to_string()]).is_err());
    assert!(validate_path_confinement(&["sub/../../escape.js".to_string()]).is_err());
    assert!(validate_path_confinement(&["clean/nested/file.js".to_string()]).is_ok());
}

#[test]
fn test_compute_sha256() {
    let data = b"hello world";
    let hash = compute_sha256(data);
    assert_eq!(
        hash,
        "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9"
    );
}

#[derive(serde::Deserialize)]
struct VersionCorpus {
    #[serde(rename = "validVersions")]
    valid_versions: Vec<String>,
    #[serde(rename = "invalidVersions")]
    invalid_versions: Vec<String>,
    comparisons: Vec<VersionComparison>,
    #[serde(rename = "minimumRequirements")]
    minimum_requirements: Vec<VersionRequirementCase>,
    ranges: Vec<VersionRequirementCase>,
    #[serde(rename = "invalidRequirements")]
    invalid_requirements: Vec<String>,
    #[serde(rename = "validModuleIds")]
    valid_module_ids: Vec<String>,
    #[serde(rename = "invalidModuleIds")]
    invalid_module_ids: Vec<String>,
}

#[derive(serde::Deserialize)]
struct VersionComparison {
    left: String,
    right: String,
    order: i8,
}

#[derive(serde::Deserialize)]
struct VersionRequirementCase {
    requirement: String,
    #[serde(rename = "satisfiedBy")]
    satisfied_by: Vec<String>,
    #[serde(rename = "rejectedBy")]
    rejected_by: Vec<String>,
}

#[test]
fn semver_matches_shared_version_corpus() {
    let corpus: VersionCorpus = serde_json::from_str(include_str!(
        "../../../tests/fixtures/package-versions.json"
    ))
    .unwrap();
    for id in corpus.valid_module_ids {
        assert!(validate_module_id(&id).is_ok(), "{id}");
    }
    for id in corpus.invalid_module_ids {
        assert!(validate_module_id(&id).is_err(), "{id}");
    }
    for version in corpus.valid_versions {
        assert!(parse_strict_version(&version).is_ok(), "{version}");
    }
    for version in corpus.invalid_versions {
        assert!(parse_strict_version(&version).is_err(), "{version}");
    }
    for comparison in corpus.comparisons {
        let left = semver::Version::parse(&comparison.left).unwrap();
        let right = semver::Version::parse(&comparison.right).unwrap();
        assert_eq!(left.cmp_precedence(&right) as i8, comparison.order);
    }
    for requirement_case in corpus.minimum_requirements.into_iter().chain(corpus.ranges) {
        let requirement = parse_dependency_requirement(&requirement_case.requirement).unwrap();
        for version in requirement_case.satisfied_by {
            assert!(requirement.matches(&semver::Version::parse(&version).unwrap()));
        }
        for version in requirement_case.rejected_by {
            assert!(!requirement.matches(&semver::Version::parse(&version).unwrap()));
        }
    }
    for requirement in corpus.invalid_requirements {
        assert!(
            parse_dependency_requirement(&requirement).is_err(),
            "{requirement}"
        );
    }
}

#[test]
fn manifest_requirements_are_checked_at_the_backend_boundary() {
    let mut manifest = payload("1.0.0").0;
    manifest.min_app_version = "99.0.0".into();
    assert!(validate_manifest_compatibility(&Fixture::new().0, &manifest).is_err());

    let root = Fixture::new();
    root.publish("1.0.0");
    let mut dependent = payload("2.0.0").0;
    dependent.dependencies = Some(BTreeMap::from([("missing.module".into(), "1.0.0".into())]));
    assert!(validate_manifest_compatibility(&root.0, &dependent).is_err());
}

#[test]
fn app_compatibility_ignores_build_metadata() {
    let root = Fixture::new();
    let mut manifest = payload("1.0.0").0;
    manifest.min_app_version = format!("{}+zzz", env!("CARGO_PKG_VERSION"));
    manifest.max_app_version = Some(format!("{}+aaa", env!("CARGO_PKG_VERSION")));
    validate_manifest_fields(&manifest).unwrap();
    validate_manifest_compatibility(&root.0, &manifest).unwrap();
}

#[test]
fn compatibility_and_dependencies_guard_publication_rollback_and_entry() {
    let root = Fixture::new();
    let publish = |manifest: ModuleManifest, files: BTreeMap<String, String>| {
        let id = manifest.id.clone();
        let version = manifest.version.clone();
        let staged = stage_module_at(&root.0, "client".into(), manifest, files).unwrap();
        publish_module_at(&root.0, staged.staging_id, id, version)
    };
    let (mut incompatible, files) = payload("1.0.0");
    incompatible.min_app_version = "99.0.0".into();
    assert!(publish(incompatible, files).is_err());
    assert!(!root.0.join("example.plugin/versions.json").exists());

    root.publish("1.0.0");
    let (mut dependent, files) = payload("1.0.0");
    dependent.id = "dependent.plugin".into();
    dependent.dependencies = Some(BTreeMap::from([(
        "example.plugin".into(),
        ">=2.0.0 <3.0.0".into(),
    )]));
    assert!(publish(dependent.clone(), files.clone()).is_err());
    root.publish("2.0.0");
    publish(dependent, files).unwrap();
    assert!(get_module_entry_path_at(&root.0, "dependent.plugin".into()).is_ok());

    let (mut next, files) = payload("2.0.0");
    next.id = "dependent.plugin".into();
    publish(next, files).unwrap();
    rollback_module_at(&root.0, "example.plugin".into()).unwrap();
    // Rolling back the dependent would reactivate an unsatisfied requirement.
    assert!(rollback_module_at(&root.0, "dependent.plugin".into()).is_err());
    assert_eq!(
        installed_module_at(&root.0, "dependent.plugin")
            .unwrap()
            .active_version,
        "2.0.0"
    );

    root.publish("2.1.0");
    rollback_module_at(&root.0, "dependent.plugin".into()).unwrap();
    uninstall_module_at(&root.0, "example.plugin".into()).unwrap();
    assert!(get_module_entry_path_at(&root.0, "dependent.plugin".into()).is_err());
}

#[test]
fn verified_official_module_reader_enforces_allowlist_kind_signature_checksums_and_version() {
    let root = Fixture::new();
    let signer = TestSigner::new();
    let other = TestSigner::new();
    let app_version = env!("CARGO_PKG_VERSION").to_string();

    let make_official = |id: &str, min_ver: &str, max_ver: Option<&str>, style: Option<&str>| {
        let mut files = BTreeMap::from([(
            "index.js".to_string(),
            "export default { manifest: { id: 'amby.creative' }, activate() {} };".to_string(),
        )]);
        if let Some(css) = style {
            files.insert("style.css".to_string(), css.to_string());
        }
        let checksums = files
            .iter()
            .map(|(path, content)| (path.clone(), compute_sha256(content.as_bytes())))
            .collect();
        let mut manifest = ModuleManifest {
            format_version: 1,
            id: id.into(),
            name: "Creative Studio".into(),
            version: app_version.clone(),
            publisher: "Amby".into(),
            kind: "official".into(),
            api_version: Some(PLUGIN_API_VERSION),
            min_app_version: min_ver.into(),
            max_app_version: max_ver.map(str::to_string),
            entry: "index.js".into(),
            style: style.map(|_| "style.css".to_string()),
            tokens: None,
            permissions: vec!["vault.read".into(), "vault.write".into()],
            checksums,
            signature: ModuleSignature {
                key_id: "test-key".into(),
                sig: String::new(),
            },
            dependencies: None,
            description: None,
            author_url: None,
        };
        let bytes = canonical_manifest_bytes(&manifest).unwrap();
        manifest.signature.sig = signer.sign(&bytes);
        (manifest, files)
    };

    let install_with_signer = |manifest: ModuleManifest, files: BTreeMap<String, String>| {
        let id = manifest.id.clone();
        let version = manifest.version.clone();
        let staged = stage_module_at_with(
            &root.0,
            "test".into(),
            manifest,
            files,
            "test-key",
            &signer.public_hex,
        )
        .unwrap();
        publish_module_with_writer_and_trust(
            &root.0,
            staged.staging_id,
            id,
            version,
            "test-key",
            &signer.public_hex,
            atomic_write_versions,
        )
        .unwrap()
    };

    // 1. Valid signed official amby.creative with style.css succeeds with its trust anchor
    let (manifest, files) = make_official(
        "amby.creative",
        &app_version,
        Some(&app_version),
        Some(".creative { color: inherit; }"),
    );
    install_with_signer(manifest, files);

    let bundle =
        read_verified_official_module_at(&root.0, "amby.creative", "test-key", &signer.public_hex)
            .unwrap();
    assert_eq!(bundle.manifest.id, "amby.creative");
    assert!(bundle.entry_source.contains("amby.creative"));
    assert_eq!(
        bundle.style_source.as_deref(),
        Some(".creative { color: inherit; }")
    );

    // 2. Same package is refused against a different key or production trust anchor
    assert!(read_verified_official_module_at(
        &root.0,
        "amby.creative",
        "test-key",
        &other.public_hex
    )
    .is_err());
    assert!(read_verified_official_module_at(
        &root.0,
        "amby.creative",
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX
    )
    .is_err());

    // 3. Non-allowlisted official plugin is refused even with a valid signature
    let (other_manifest, other_files) =
        make_official("amby.other-plugin", &app_version, Some(&app_version), None);
    install_with_signer(other_manifest, other_files);
    assert!(read_verified_official_module_at(
        &root.0,
        "amby.other-plugin",
        "test-key",
        &signer.public_hex
    )
    .is_err());

    // 4. Tampered entry file is refused (checksum mismatch)
    let entry_path = root
        .0
        .join("amby.creative")
        .join(&app_version)
        .join("index.js");
    let orig_entry = fs::read_to_string(&entry_path).unwrap();
    fs::write(&entry_path, "tampered()").unwrap();
    assert!(read_verified_official_module_at(
        &root.0,
        "amby.creative",
        "test-key",
        &signer.public_hex
    )
    .is_err());
    fs::write(&entry_path, orig_entry).unwrap();

    // 5. Community package masquerading as amby.creative is refused even when third-party flag is open in tests
    let community_root = Fixture::new();
    let (mut comm_manifest, comm_files) = payload("1.0.0");
    comm_manifest.id = "amby.creative".into();
    let staged = stage_module_at(&community_root.0, "c".into(), comm_manifest, comm_files).unwrap();
    publish_module_at(
        &community_root.0,
        staged.staging_id,
        "amby.creative".into(),
        "1.0.0".into(),
    )
    .unwrap();
    assert!(read_verified_official_module_at(
        &community_root.0,
        "amby.creative",
        "test-key",
        &signer.public_hex
    )
    .is_err());

    // 6. Incompatible app version range is refused on read
    let bad_ver_manifest_path = root
        .0
        .join("amby.creative")
        .join(&app_version)
        .join("manifest.json");
    let (mut bad_ver, _) = make_official(
        "amby.creative",
        "99.0.0",
        Some("99.0.0"),
        Some(".creative { color: inherit; }"),
    );
    let bad_bytes = canonical_manifest_bytes(&bad_ver).unwrap();
    bad_ver.signature.sig = signer.sign(&bad_bytes);
    fs::write(
        &bad_ver_manifest_path,
        serde_json::to_string_pretty(&bad_ver).unwrap(),
    )
    .unwrap();
    assert!(read_verified_official_module_at(
        &root.0,
        "amby.creative",
        "test-key",
        &signer.public_hex
    )
    .is_err());
}

#[test]
fn staging_refuses_builtin_module_ids() {
    let root = Fixture::new();
    let signer = TestSigner::new();
    let app_version = env!("CARGO_PKG_VERSION").to_string();

    for id in BUILTIN_MODULE_IDS
        .iter()
        .copied()
        .chain(["tags", "canvas", "sync"])
    {
        let mut files = BTreeMap::new();
        let entry_js = format!("export const id = {id:?};");
        files.insert("index.js".into(), entry_js.clone());
        let mut checksums = BTreeMap::new();
        checksums.insert("index.js".into(), compute_sha256(entry_js.as_bytes()));
        let mut manifest = ModuleManifest {
            format_version: 1,
            id: id.into(),
            name: format!("Built-in {id}"),
            version: app_version.clone(),
            publisher: "Amby".into(),
            kind: "official".into(),
            api_version: Some(PLUGIN_API_VERSION),
            min_app_version: app_version.clone(),
            max_app_version: Some(app_version.clone()),
            entry: "index.js".into(),
            style: None,
            tokens: None,
            permissions: vec!["vault.read".into()],
            checksums,
            signature: ModuleSignature {
                key_id: "test-key".into(),
                sig: String::new(),
            },
            dependencies: None,
            description: None,
            author_url: None,
        };
        let bytes = canonical_manifest_bytes(&manifest).unwrap();
        manifest.signature.sig = signer.sign(&bytes);

        let err = stage_module_at_with(
            &root.0,
            "builtin-attempt".into(),
            manifest,
            files,
            "test-key",
            &signer.public_hex,
        )
        .expect_err(&format!(
            "expected staging to refuse built-in module id {id}"
        ));
        assert!(
            matches!(err, PackageError::Reserved(_)),
            "unexpected error for {id}: {err}"
        );
    }

    // No staging directory should have been created for refused built-in packages.
    assert!(!root.0.join(".staging").exists());
}

#[test]
fn github_repo_and_allowlisted_urls_are_strictly_validated() {
    assert_eq!(
        validate_github_repo("MrDarkOm/AmbyNotes-Plugins").unwrap(),
        ("MrDarkOm", "AmbyNotes-Plugins")
    );
    assert_eq!(
        validate_github_repo("MrDarkOm/AmbyNotes-CreativeWorkshop").unwrap(),
        ("MrDarkOm", "AmbyNotes-CreativeWorkshop")
    );
    assert_eq!(
        plugin_manifest_url("MrDarkOm/AmbyNotes-CreativeWorkshop")
            .unwrap()
            .as_str(),
        "https://raw.githubusercontent.com/MrDarkOm/AmbyNotes-CreativeWorkshop/HEAD/manifest.json"
    );
    assert_eq!(
        plugin_versions_url("MrDarkOm/AmbyNotes-CreativeWorkshop")
            .unwrap()
            .as_str(),
        "https://raw.githubusercontent.com/MrDarkOm/AmbyNotes-CreativeWorkshop/HEAD/versions.json"
    );

    for bad in [
        "",
        "owner",
        "owner/a/b",
        "owner/.",
        "owner/..",
        "../evil",
        "bad_owner/repo",
        "owner/repo?x=1",
        "https://github.com/owner/repo",
    ] {
        assert!(validate_github_repo(bad).is_err(), "{bad}");
        assert!(plugin_manifest_url(bad).is_err(), "{bad}");
        assert!(plugin_versions_url(bad).is_err(), "{bad}");
    }

    let valid = validate_release_download_url(
        "https://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10-beta.2/amby.creative-0.1.10-beta.2.amby-pkg",
    )
    .unwrap();
    assert_eq!(valid.repo, "MrDarkOm/AmbyNotes-CreativeWorkshop");
    assert_eq!(valid.id, "amby.creative");
    assert_eq!(valid.version, "0.1.10-beta.2");

    for bad_url in [
        "http://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10/amby.creative-0.1.10.amby-pkg",
        "https://evil.example/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10/amby.creative-0.1.10.amby-pkg",
        "https://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10/amby.creative-0.1.11.amby-pkg",
        "https://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/v0.1.10/amby.creative-0.1.10.amby-pkg",
        "https://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10/amby.tags-0.1.10.amby-pkg",
        "https://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10/amby.creative-0.1.10.amby-pkg?token=1",
        "https://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10/amby.creative-0.1.10.zip",
        "http://127.0.0.1:8080/amby.creative-0.1.10.amby-pkg",
    ] {
        assert!(validate_release_download_url(bad_url).is_err(), "{bad_url}");
    }
}

#[test]
fn registry_manifest_and_versions_parsers_tolerate_unknown_fields_and_reject_invalid_data() {
    let registry_bytes = br#"[
            {
                "id": "amby.creative",
                "name": "Creative Studio",
                "author": "Amby",
                "description": "Workshop",
                "repo": "MrDarkOm/AmbyNotes-CreativeWorkshop",
                "extraFutureField": { "nested": true }
            }
        ]"#;
    let entries = parse_plugin_registry_json(registry_bytes).unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].id, "amby.creative");
    assert_eq!(entries[0].repo, "MrDarkOm/AmbyNotes-CreativeWorkshop");

    // Built-in ID or bad repo rejected
    assert!(parse_plugin_registry_json(
        br#"[{"id":"amby.tags","name":"Tags","author":"Amby","description":"","repo":"MrDarkOm/repo"}]"#
    )
    .is_err());
    assert!(parse_plugin_registry_json(
        br#"[{"id":"amby.creative","name":"Creative","author":"Amby","description":"","repo":"../evil"}]"#
    )
    .is_err());

    let manifest_bytes = br#"{
            "id": "amby.creative",
            "name": "Creative Studio",
            "version": "0.1.10-beta.2",
            "minAppVersion": "0.1.10-beta.1",
            "maxAppVersion": "0.1.10",
            "apiVersion": 1,
            "author": "Amby",
            "description": "Workshop",
            "unknownFlag": 42
        }"#;
    let repo_manifest = parse_plugin_repo_manifest_json(manifest_bytes).unwrap();
    assert_eq!(repo_manifest.version, "0.1.10-beta.2");
    assert_eq!(repo_manifest.api_version, Some(1));
    assert_eq!(repo_manifest.max_app_version.as_deref(), Some("0.1.10"));

    assert!(parse_plugin_repo_manifest_json(
        br#"{"id":"amby.creative","name":"X","version":"1.0.0","minAppVersion":"0.2.0","maxAppVersion":"0.1.0","apiVersion":1,"author":"A","description":""}"#
    )
    .is_err());

    let versions =
        parse_plugin_versions_json(br#"{"0.1.9":"0.1.9","0.1.10-beta.2":"0.1.10-beta.1"}"#)
            .unwrap();
    assert_eq!(
        versions.get("0.1.10-beta.2").map(String::as_str),
        Some("0.1.10-beta.1")
    );
    assert!(parse_plugin_versions_json(br#"{"not-semver":"0.1.10"}"#).is_err());
}

#[test]
fn community_registry_treats_404_as_empty_and_rejects_reserved_or_invalid_ids() {
    assert_eq!(
        PLUGIN_COMMUNITY_REGISTRY_URL,
        "https://raw.githubusercontent.com/MrDarkOm/AmbyNotes-Plugins/HEAD/community-plugins.json"
    );

    // Missing file (404) is a valid empty community list, not an error.
    let missing = decode_community_registry_response(reqwest::StatusCode::NOT_FOUND, b"404")
        .expect("404 should return an empty list");
    assert!(missing.is_empty());

    // Non-404 HTTP errors still fail.
    assert!(
        decode_community_registry_response(reqwest::StatusCode::INTERNAL_SERVER_ERROR, b"err")
            .is_err()
    );
    assert!(check_metadata_response_status(reqwest::StatusCode::NOT_FOUND, false).is_err());

    // Valid community entries parse cleanly and tolerate unknown fields.
    let valid_bytes = br#"[
            {
                "id": "alice.kanban",
                "name": "Kanban Board",
                "author": "Alice",
                "description": "Simple kanban view",
                "repo": "alice/amby-kanban",
                "extraField": 123
            }
        ]"#;
    let entries = decode_community_registry_response(reqwest::StatusCode::OK, valid_bytes)
        .expect("valid community entries");
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].id, "alice.kanban");
    assert_eq!(entries[0].repo, "alice/amby-kanban");

    // Built-in IDs, short built-in IDs, and amby.* namespace are rejected.
    for bad_id in [
        "amby.tags",
        "tags",
        "amby.sync",
        "amby.creative",
        "amby.custom",
        "AMBY.custom",
        "amby",
        "../evil",
    ] {
        let payload = format!(
            r#"[{{"id":"{bad_id}","name":"Bad","author":"Mallory","description":"","repo":"mallory/bad"}}]"#
        );
        assert!(
            parse_community_plugin_registry_json(payload.as_bytes()).is_err(),
            "expected community registry to reject id {bad_id}"
        );
    }

    // Duplicate IDs, empty name, or bad repo are rejected.
    assert!(parse_community_plugin_registry_json(
        br#"[
                {"id":"alice.one","name":"One","author":"Alice","description":"","repo":"alice/one"},
                {"id":"alice.one","name":"One Dup","author":"Alice","description":"","repo":"alice/one-2"}
            ]"#
    )
    .is_err());
    assert!(parse_community_plugin_registry_json(
        br#"[{"id":"alice.one","name":"   ","author":"Alice","description":"","repo":"alice/one"}]"#
    )
    .is_err());
    assert!(parse_community_plugin_registry_json(
        br#"[{"id":"alice.one","name":"One","author":"Alice","description":"","repo":"../evil"}]"#
    )
    .is_err());

    // Repo manifest preserves optional kind ("community" / "official" / omitted).
    let comm_manifest = parse_plugin_repo_manifest_json(
        br#"{"id":"alice.kanban","name":"Kanban","version":"1.0.0","kind":"community","minAppVersion":"0.1.10","apiVersion":1,"author":"Alice","description":"Board"}"#,
    )
    .unwrap();
    assert_eq!(comm_manifest.kind.as_deref(), Some("community"));
}

#[test]
fn official_verification_accepts_ranges_with_supported_api_version_and_legacy_exact_pin_only() {
    let root = Fixture::new();
    let signer = TestSigner::new();
    let app_version = env!("CARGO_PKG_VERSION").to_string();

    let make_signed = |api_version: Option<u32>, min_ver: &str, max_ver: Option<&str>| {
        let files = BTreeMap::from([(
            "index.js".to_string(),
            "export default { manifest: { id: 'amby.creative' }, activate() {} };".to_string(),
        )]);
        let checksums = files
            .iter()
            .map(|(path, content)| (path.clone(), compute_sha256(content.as_bytes())))
            .collect();
        let mut manifest = ModuleManifest {
            format_version: 1,
            id: "amby.creative".into(),
            name: "Creative Studio".into(),
            version: "1.0.0".into(),
            publisher: "Amby".into(),
            kind: "official".into(),
            api_version,
            min_app_version: min_ver.into(),
            max_app_version: max_ver.map(str::to_string),
            entry: "index.js".into(),
            style: None,
            tokens: None,
            permissions: vec!["vault.read".into()],
            checksums,
            signature: ModuleSignature {
                key_id: "test-key".into(),
                sig: String::new(),
            },
            dependencies: None,
            description: None,
            author_url: None,
        };
        let bytes = canonical_manifest_bytes(&manifest).unwrap();
        manifest.signature.sig = signer.sign(&bytes);
        (manifest, files)
    };

    // Range with apiVersion=1 and open upper bound succeeds in read_verified_official_module_at
    let (range_manifest, range_files) = make_signed(Some(PLUGIN_API_VERSION), "0.1.5", None);
    let staged = stage_module_at_with(
        &root.0,
        "range".into(),
        range_manifest.clone(),
        range_files,
        "test-key",
        &signer.public_hex,
    )
    .unwrap();
    publish_module_with_writer_and_trust(
        &root.0,
        staged.staging_id,
        "amby.creative".into(),
        "1.0.0".into(),
        "test-key",
        &signer.public_hex,
        atomic_write_versions,
    )
    .unwrap();
    let bundle =
        read_verified_official_module_at(&root.0, "amby.creative", "test-key", &signer.public_hex)
            .unwrap();
    assert_eq!(bundle.manifest.api_version, Some(PLUGIN_API_VERSION));

    // Tampering apiVersion breaks signature verification
    let mut tampered = range_manifest.clone();
    tampered.api_version = None;
    assert!(!verify_manifest_signature_with(&tampered, "test-key", &signer.public_hex).unwrap());

    // Unsupported apiVersion=2 is rejected even if app version matches
    let (bad_api, _) = make_signed(Some(2), &app_version, Some(&app_version));
    assert!(validate_manifest_compatibility(&root.0, &bad_api).is_err());

    // Legacy missing apiVersion: exact pin accepted, range rejected
    let (legacy_exact, _) = make_signed(None, &app_version, Some(&app_version));
    let legacy_canonical =
        String::from_utf8(canonical_manifest_bytes(&legacy_exact).unwrap()).unwrap();
    assert!(!legacy_canonical.contains("\"apiVersion\""));
    validate_manifest_compatibility(&root.0, &legacy_exact).unwrap();

    let (legacy_open, _) = make_signed(None, "0.1.5", None);
    assert!(validate_manifest_compatibility(&root.0, &legacy_open).is_err());

    let (legacy_range, _) = make_signed(None, "0.1.5", Some("99.0.0"));
    assert!(validate_manifest_compatibility(&root.0, &legacy_range).is_err());

    // Prerelease SemVer compatibility check
    let (pre_manifest, _) = make_signed(Some(PLUGIN_API_VERSION), "0.1.10-beta.1", Some("0.1.10"));
    validate_manifest_compatibility_for_app(&root.0, &pre_manifest, "0.1.10-beta.2").unwrap();
    assert!(
        validate_manifest_compatibility_for_app(&root.0, &pre_manifest, "0.1.10-beta.0").is_err()
    );
}

#[test]
fn pre_stage_five_workshop_signature_still_verifies() {
    let manifest: ModuleManifest = serde_json::from_str(include_str!(
        "../../../tests/fixtures/legacy-signed-workshop-manifest.json"
    ))
    .unwrap();
    assert!(verify_manifest_signature_with(
        &manifest,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )
    .unwrap());
    assert!(
        !String::from_utf8(canonical_manifest_bytes(&manifest).unwrap())
            .unwrap()
            .contains("\"tokens\"")
    );
}

#[test]
fn plugin_tokens_are_validated_and_signed() {
    let signer = TestSigner::new();
    let mut manifest = signer.official_manifest("test-key");
    let tokens = serde_json::from_str(r##"{
            "radius": {"kind":"length","light":"var(--radius-md)","dark":"25%"},
            "card": {"kind":"color","light":"var(--color-surface-raised)","dark":"#023","description":"Card"},
            "elevation": {"kind":"shadow","light":"var(--shadow-2)","dark":"inset 0 1px 2px rgb(0 0 0 / 40%)"},
            "type": {"kind":"font-family","light":"var(--font-sans)","dark":"\"Iowan Old Style\", serif"}
        }"##).unwrap();
    manifest.tokens = Some(tokens);
    validate_manifest_fields(&manifest).unwrap();
    let bytes = canonical_manifest_bytes(&manifest).unwrap();
    let serialized = String::from_utf8(bytes.clone()).unwrap();
    assert!(serialized.contains(r##""tokens":{"card":{"dark":"#023","description":"Card","kind":"color","light":"var(--color-surface-raised)"}"##));
    manifest.signature.sig = signer.sign(&bytes);
    assert!(verify_manifest_signature_with(&manifest, "test-key", &signer.public_hex).unwrap());
    let card = manifest.tokens.as_mut().unwrap().get_mut("card").unwrap();
    card.dark = "red; background: url(https://example.test)".into();
    assert!(validate_manifest_fields(&manifest).is_err());
    assert!(!verify_manifest_signature_with(&manifest, "test-key", &signer.public_hex).unwrap());
}

#[test]
fn canonical_manifest_signs_style_when_present_and_preserves_legacy_when_absent() {
    let signer = TestSigner::new();
    let (mut manifest, _) = payload("1.0.0");
    manifest.kind = "official".into();
    manifest.signature.key_id = "test-key".into();
    let without_style = String::from_utf8(canonical_manifest_bytes(&manifest).unwrap()).unwrap();
    assert!(!without_style.contains("\"style\""));

    manifest.style = Some("styles.css".into());
    let with_style = String::from_utf8(canonical_manifest_bytes(&manifest).unwrap()).unwrap();
    assert!(with_style.contains("\"style\":\"styles.css\""));
    manifest.signature.sig = signer.sign(with_style.as_bytes());
    assert!(verify_manifest_signature_with(&manifest, "test-key", &signer.public_hex).unwrap());

    // Tampering the style path breaks the official Ed25519 signature.
    let mut tampered = manifest.clone();
    tampered.style = Some("evil.css".into());
    assert!(!verify_manifest_signature_with(&tampered, "test-key", &signer.public_hex).unwrap());
}

#[test]
fn community_manifest_validation_rejects_missing_api_version_reserved_ids_and_bad_urls() {
    let app_ver = env!("CARGO_PKG_VERSION");

    // Obsidian plugin without apiVersion → NOT_FOR_AMBY
    let obsidian_manifest = r#"{
            "id": "obsidian-calendar",
            "name": "Calendar",
            "version": "1.0.0",
            "minAppVersion": "0.1.5",
            "author": "Someone",
            "description": "An Obsidian plugin"
        }"#;
    let err = build_community_package_from_obsidian_files(
        obsidian_manifest,
        "export default {};".into(),
        None,
        "zip".into(),
        app_ver,
        None,
    )
    .unwrap_err();
    assert_eq!(err.code, "NOT_FOR_AMBY");

    // Unsupported apiVersion → INCOMPATIBLE_VERSION
    let future_api = r#"{
            "id": "community.future",
            "name": "Future",
            "version": "1.0.0",
            "minAppVersion": "0.1.5",
            "apiVersion": 99,
            "author": "Someone",
            "description": "Future API"
        }"#;
    assert_eq!(
        build_community_package_from_obsidian_files(
            future_api,
            "export default {};".into(),
            None,
            "zip".into(),
            app_ver,
            None,
        )
        .unwrap_err()
        .code,
        "INCOMPATIBLE_VERSION"
    );

    // Built-in IDs and amby.* prefix → RESERVED_ID
    for reserved in [
        "amby.tags",
        "tags",
        "amby.creative",
        "amby.my-plugin",
        "AMBY.foo",
        "amby",
    ] {
        let raw = format!(
            r#"{{"id":"{reserved}","name":"Bad","version":"1.0.0","minAppVersion":"0.1.5","apiVersion":1,"author":"Eve","description":"bad"}}"#
        );
        let err = build_community_package_from_obsidian_files(
            &raw,
            "export default {};".into(),
            None,
            "zip".into(),
            app_ver,
            None,
        )
        .unwrap_err();
        assert_eq!(err.code, "RESERVED_ID", "{reserved}");
    }

    // javascript: authorUrl refused
    let bad_url = r#"{
            "id": "community.badurl",
            "name": "Bad URL",
            "version": "1.0.0",
            "minAppVersion": "0.1.5",
            "apiVersion": 1,
            "author": "Author",
            "description": "desc",
            "authorUrl": "javascript:alert(1)"
        }"#;
    assert_eq!(
        build_community_package_from_obsidian_files(
            bad_url,
            "export default {};".into(),
            None,
            "zip".into(),
            app_ver,
            None,
        )
        .unwrap_err()
        .code,
        "INVALID_PACKAGE"
    );
}

#[test]
fn community_zip_install_and_loader_respect_global_switch_and_styles() {
    use crate::plugin_zip::test_zip_builder::{build_zip, ZipEntrySpec};

    let root = Fixture::new();
    let app_ver = env!("CARGO_PKG_VERSION");
    let manifest_json = format!(
        r#"{{
                "id": "example.hello",
                "name": "Hello World",
                "version": "1.0.0",
                "minAppVersion": "{app_ver}",
                "apiVersion": 1,
                "author": "Community Dev",
                "description": "Demo plugin",
                "authorUrl": "https://example.com",
                "tokens": {{"card-bg": {{"kind":"color","light":"red","dark":"var(--color-surface-raised)"}}}}
            }}"#
    );
    let github = build_community_package_from_obsidian_files(
        &manifest_json.replace("\"light\":\"red\"", "\"light\":\"1px\""),
        "export default {};".into(),
        None,
        "github:owner/hello".into(),
        app_ver,
        Some("1.0.0"),
    )
    .unwrap_err();
    assert_eq!(github.code, "INVALID_PACKAGE");
    let zip_bytes = build_zip(&[
        ZipEntrySpec::deflated("hello-plugin/manifest.json", manifest_json.as_bytes()),
        ZipEntrySpec::deflated(
            "hello-plugin/main.js",
            b"export default { manifest: { id: 'example.hello' }, activate() {} };",
        ),
        ZipEntrySpec::deflated("hello-plugin/styles.css", b".hello { opacity: 0.9; }"),
    ]);

    let prepared = parse_local_plugin_package_bytes(
        "hello.zip",
        &zip_bytes,
        app_ver,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )
    .unwrap();
    assert_eq!(prepared.trust, "community");
    assert_eq!(prepared.source, "zip");
    assert_eq!(prepared.manifest.style.as_deref(), Some("styles.css"));

    let installed = publish_prepared_package_at(
        &root.0,
        prepared,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )
    .unwrap();
    assert_eq!(installed.module_id, "example.hello");
    assert_eq!(installed.trust, "community");
    assert_eq!(installed.source, "zip");
    assert!(installed.has_styles);

    // Listed with trust/source metadata even while switch is off.
    let listed = list_installed_modules_at(&root.0).unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].trust, "community");
    assert_eq!(listed[0].source.as_deref(), Some("zip"));
    assert_eq!(listed[0].name, "Hello World");

    // Refused when global switch is OFF.
    let refused = read_community_module_at(&root.0, "example.hello", false).unwrap_err();
    assert_eq!(refused.code, "THIRD_PARTY_DISABLED");

    // Loaded with entry + styles when global switch is ON.
    let bundle = read_community_module_at(&root.0, "example.hello", true).unwrap();
    assert_eq!(bundle.trust, "community");
    assert_eq!(bundle.source.as_deref(), Some("zip"));
    assert_eq!(bundle.manifest.tokens.unwrap()["card-bg"].light, "red");
    assert!(bundle.entry_source.contains("example.hello"));
    assert_eq!(
        bundle.style_source.as_deref(),
        Some(".hello { opacity: 0.9; }")
    );

    // Tampered file on disk is rejected by local checksum check.
    let main_path = root.0.join("example.hello/1.0.0/main.js");
    fs::write(&main_path, "tampered()").unwrap();
    assert_eq!(
        read_community_module_at(&root.0, "example.hello", true)
            .unwrap_err()
            .code,
        "CHECKSUM_MISMATCH"
    );
}

#[test]
fn amby_pkg_classification_distinguishes_signed_allowlisted_official_from_community() {
    let signer = TestSigner::new();
    let app_ver = env!("CARGO_PKG_VERSION");

    // 1. Validly officially signed allow-listed amby.creative .amby-pkg → official trust
    let files = BTreeMap::from([(
        "index.js".to_string(),
        "export default { manifest: { id: 'amby.creative' }, activate() {} };".to_string(),
    )]);
    let checksums = files
        .iter()
        .map(|(k, v)| (k.clone(), compute_sha256(v.as_bytes())))
        .collect();
    let mut official_manifest = ModuleManifest {
        format_version: 1,
        id: "amby.creative".into(),
        name: "Creative Studio".into(),
        version: "0.1.11".into(),
        publisher: "Amby".into(),
        kind: "official".into(),
        api_version: Some(1),
        min_app_version: app_ver.into(),
        max_app_version: None,
        entry: "index.js".into(),
        style: None,
        tokens: serde_json::from_str(r#"{"card":{"kind":"color","light":"red","dark":"blue"}}"#)
            .unwrap(),
        permissions: vec!["vault.read".into()],
        checksums,
        signature: ModuleSignature {
            key_id: "test-key".into(),
            sig: String::new(),
        },
        dependencies: None,
        description: None,
        author_url: None,
    };
    official_manifest.signature.sig =
        signer.sign(&canonical_manifest_bytes(&official_manifest).unwrap());
    let official_pkg = serde_json::to_vec(&RawPackagePayload {
        format_version: Some(1),
        manifest: official_manifest.clone(),
        files: files.clone(),
    })
    .unwrap();

    let parsed_official = parse_local_plugin_package_bytes(
        "amby.creative-0.1.11.amby-pkg",
        &official_pkg,
        app_ver,
        "test-key",
        &signer.public_hex,
    )
    .unwrap();
    assert_eq!(parsed_official.trust, "official");

    // 2. Same amby.creative .amby-pkg WITHOUT valid signature → refused as RESERVED_ID
    let err = parse_local_plugin_package_bytes(
        "amby.creative-0.1.11.amby-pkg",
        &official_pkg,
        app_ver,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )
    .unwrap_err();
    assert_eq!(err.code, "RESERVED_ID");

    // 3. Unsigned community .amby-pkg with non-reserved ID → accepted as community trust
    let mut comm_manifest = official_manifest;
    comm_manifest.id = "dev.my-plugin".into();
    comm_manifest.kind = "community".into();
    comm_manifest.signature = ModuleSignature {
        key_id: String::new(),
        sig: String::new(),
    };
    let comm_pkg = serde_json::to_vec(&RawPackagePayload {
        format_version: Some(1),
        manifest: comm_manifest,
        files,
    })
    .unwrap();
    let parsed_comm = parse_local_plugin_package_bytes(
        "my-plugin.amby-pkg",
        &comm_pkg,
        app_ver,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )
    .unwrap();
    assert_eq!(parsed_comm.trust, "community");
    assert_eq!(parsed_comm.source, "amby-pkg");
    assert_eq!(parsed_comm.manifest.tokens.unwrap()["card"].dark, "blue");
    let mut bad_pkg: serde_json::Value = serde_json::from_slice(&comm_pkg).unwrap();
    bad_pkg["manifest"]["tokens"]["card"]["dark"] = serde_json::json!("3px");
    let invalid = parse_local_plugin_package_bytes(
        "my-plugin.amby-pkg",
        &serde_json::to_vec(&bad_pkg).unwrap(),
        app_ver,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )
    .unwrap_err();
    assert_eq!(invalid.code, "INVALID_PACKAGE");
}

#[test]
fn github_updates_require_the_expected_plugin_id() {
    assert!(validate_github_update_target("valid.example", None, false).is_ok());
    assert!(validate_github_update_target("valid.example", None, true).is_err());
    assert!(validate_github_update_target("valid.example", Some("valid.example"), true).is_ok());
    assert!(validate_github_update_target("other.example", Some("valid.example"), false).is_err());
}

#[test]
fn github_community_release_asset_urls_enforce_fixed_allowlist() {
    for asset in ["manifest.json", "main.js", "styles.css"] {
        let url = validate_community_release_asset_url("alice/my-plugin", "1.2.3", asset).unwrap();
        assert_eq!(
            url.as_str(),
            format!("https://github.com/alice/my-plugin/releases/download/1.2.3/{asset}")
        );
    }
    assert_eq!(
        validate_community_release_asset_url("alice/my-plugin", "1.2.3", "evil.js")
            .unwrap_err()
            .code,
        "INVALID_ARCHIVE"
    );
    assert_eq!(
        validate_community_release_asset_url("../evil", "1.2.3", "main.js")
            .unwrap_err()
            .code,
        "INVALID_GITHUB_REPO"
    );
    assert_eq!(
        validate_community_release_asset_url("alice/my-plugin", "not-semver", "main.js")
            .unwrap_err()
            .code,
        "INVALID_PACKAGE"
    );
}

#[test]
fn third_party_switch_reader_is_fail_closed() {
    let dir = Fixture::new();
    assert!(!is_third_party_plugins_enabled(&dir.0));

    fs::write(dir.0.join("settings.json"), r#"{"prefs":{}}"#).unwrap();
    assert!(!is_third_party_plugins_enabled(&dir.0));

    fs::write(
        dir.0.join("settings.json"),
        r#"{"prefs":{"thirdPartyPluginsEnabled":false}}"#,
    )
    .unwrap();
    assert!(!is_third_party_plugins_enabled(&dir.0));

    fs::write(
        dir.0.join("settings.json"),
        r#"{"prefs":{"thirdPartyPluginsEnabled":true}}"#,
    )
    .unwrap();
    assert!(is_third_party_plugins_enabled(&dir.0));

    fs::write(dir.0.join("settings.json"), "not json").unwrap();
    assert!(!is_third_party_plugins_enabled(&dir.0));
}

/// The code the interface gets when an operation with its own general code `FALLBACK` fails.
fn code<T: std::fmt::Debug>(result: Result<T, PackageError>) -> String {
    PluginPackageError::from_operation("FALLBACK", result.unwrap_err()).code
}

#[test]
fn staging_tells_the_reason_of_a_refusal() {
    let root = Fixture::new();
    let stage = |manifest, files| code(stage_module_at(&root.0, "stage".into(), manifest, files));

    let (mut manifest, files) = payload("1.0.0");
    manifest
        .checksums
        .insert("lib/index.js".into(), "0".repeat(64));
    assert_eq!(stage(manifest, files), "CHECKSUM_MISMATCH");

    let (mut manifest, files) = payload("1.0.0");
    manifest.entry = "../index.js".into();
    assert_eq!(stage(manifest, files), "PATH_TRAVERSAL");

    let (mut manifest, files) = payload("1.0.0");
    manifest.id = "amby.canvas".into();
    assert_eq!(stage(manifest, files), "RESERVED_ID");

    let (mut manifest, files) = payload("1.0.0");
    manifest.kind = "official".into();
    assert_eq!(stage(manifest, files), "INVALID_SIGNATURE");

    let (mut manifest, files) = payload("1.0.0");
    manifest.version = "one".into();
    assert_eq!(stage(manifest, files), "INVALID_PACKAGE");
}

#[test]
fn publishing_tells_the_reason_of_a_refusal() {
    let root = Fixture::new();
    root.publish("2.0.0");
    let publish = |stage: StagedPackageInfo| {
        let version = stage.manifest.version.clone();
        code(publish_module_at(
            &root.0,
            stage.staging_id,
            "example.plugin".into(),
            version,
        ))
    };
    assert_eq!(publish(root.stage("2.0.0")), "VERSION_NOT_NEWER");
    assert_eq!(publish(root.stage("1.0.0")), "VERSION_NOT_NEWER");

    let staged = |change: fn(&mut ModuleManifest)| {
        let (mut manifest, files) = payload("3.0.0");
        change(&mut manifest);
        stage_module_at(&root.0, "stage".into(), manifest, files).unwrap()
    };
    assert_eq!(
        publish(staged(|manifest| manifest.api_version = Some(999))),
        "INCOMPATIBLE_VERSION"
    );
    assert_eq!(
        publish(staged(|manifest| {
            manifest.dependencies =
                Some(BTreeMap::from([("missing.plugin".into(), "1.0.0".into())]));
        })),
        "UNSATISFIED_DEPENDENCIES"
    );
}

#[test]
fn a_broken_installed_version_is_not_blamed_on_the_new_package() {
    let root = Fixture::new();
    root.publish("1.0.0");
    let stage = root.stage("2.0.0");
    fs::write(root.0.join("example.plugin/versions.json"), "broken").unwrap();
    let refusal = publish_module_at(
        &root.0,
        stage.staging_id,
        "example.plugin".into(),
        "2.0.0".into(),
    );
    assert_eq!(code(refusal), "FALLBACK");
}

#[test]
fn rollback_without_an_earlier_version_is_not_found() {
    let root = Fixture::new();
    root.publish("1.0.0");
    for id in ["example.plugin", "missing.plugin"] {
        assert_eq!(
            code(rollback_module_at(&root.0, id.into())),
            "CATALOG_ERROR",
            "{id}"
        );
    }
}

#[test]
fn a_failed_download_is_told_from_a_missing_release() {
    use reqwest::StatusCode;
    assert_eq!(
        code(check_package_response(StatusCode::NOT_FOUND)),
        "RELEASE_NOT_FOUND"
    );
    assert_eq!(
        code(check_package_response(StatusCode::BAD_GATEWAY)),
        "FALLBACK"
    );
    assert!(check_package_response(StatusCode::OK).is_ok());
    assert_eq!(
        code(validate_release_download_url("https://evil.example/x")),
        "INVALID_GITHUB_REPO"
    );
}
