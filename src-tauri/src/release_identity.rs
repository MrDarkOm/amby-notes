use semver::Version;

pub fn release_kind(version: &Version) -> Option<&str> {
    let pre = version.pre.as_str();
    if pre.is_empty() {
        return Some("");
    }
    let (kind, number) = pre.split_once('.')?;
    if !matches!(kind, "beta" | "dev")
        || number.is_empty()
        || number.starts_with('0')
        || !number.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    Some(kind)
}

pub fn installed_version(base: &str, tag: Option<&str>) -> Result<Version, String> {
    let base = Version::parse(base).map_err(|_| "invalid_release_identity")?;
    let Some(tag) = tag else {
        return Ok(base);
    };
    let release = tag
        .strip_prefix('v')
        .and_then(|tag| Version::parse(tag).ok())
        .ok_or("invalid_release_identity")?;
    if (release.major, release.minor, release.patch) != (base.major, base.minor, base.patch)
        || !base.pre.is_empty()
        || !base.build.is_empty()
        || !release.build.is_empty()
        || release_kind(&release).is_none()
    {
        return Err("invalid_release_identity".into());
    }
    Ok(release)
}
