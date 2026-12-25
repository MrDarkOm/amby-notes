//! Package Manager backend for module lifecycle, staging, signature verification,
//! atomic publishing, version tracking, rollback, and uninstallation.

mod community;
mod community_install;
mod development;
mod error;
mod github;
mod installation;
mod manifest;
mod official;
mod parts;
mod plugin_tokens;
mod publication;
mod verification;
mod versions;

#[cfg(test)]
mod tests;

use community::*;
pub use community_install::*;
pub(crate) use development::*;
pub use error::PackageError;
pub use github::*;
pub use installation::*;
pub use manifest::*;
pub use official::*;
pub use parts::*;
pub use publication::*;
pub use verification::*;
pub use versions::*;

// Serialize lifecycle operations so two windows cannot lose version history.
static PACKAGE_GATE: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn lock_packages() -> Result<std::sync::MutexGuard<'static, ()>, PackageError> {
    PACKAGE_GATE
        .lock()
        .map_err(|_| PackageError::Refused("An earlier package operation crashed".into()))
}
