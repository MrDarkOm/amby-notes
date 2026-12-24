//! Package Manager backend for module lifecycle, staging, signature verification,
//! atomic publishing, version tracking, rollback, and uninstallation.

mod community;
mod community_install;
mod development;
mod github;
mod installation;
mod manifest;
mod official;
mod permissions;
mod plugin_tokens;
mod publication;
mod verification;
mod versions;

#[cfg(test)]
mod tests;

use community::*;
pub use community_install::*;
pub(crate) use development::*;
pub use github::*;
pub use installation::*;
pub use manifest::*;
pub use official::*;
use permissions::*;
pub use publication::*;
pub use verification::*;
pub use versions::*;

// Serialize lifecycle operations so two windows cannot lose version history.
static PACKAGE_GATE: std::sync::Mutex<()> = std::sync::Mutex::new(());
