//! TLS trust of the Rust side.
//!
//! reqwest verifies certificates with `rustls-platform-verifier`. Desktop needs no setup. Android
//! calls a Kotlin component through JNI and panics in the handshake unless [`init`] ran first, and a
//! panic in an async command drops its invoke without an answer. So every client of the app is built
//! by [`client_builder`]: until the verifier is ready it trusts no certificate at all, and an HTTPS
//! request ends in the caller's ordinary network error. Certificate checks are never weakened.

#[cfg(target_os = "android")]
mod android;

#[cfg(target_os = "android")]
static READY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Sets the verifier up. Call once, before anything can send a request.
pub(crate) fn init() {
    #[cfg(target_os = "android")]
    READY.store(
        record_setup(android::setup()),
        std::sync::atomic::Ordering::Release,
    );
}

/// Whether the certificate verifier of this platform can be called.
fn ready() -> bool {
    #[cfg(target_os = "android")]
    return READY.load(std::sync::atomic::Ordering::Acquire);
    #[cfg(not(target_os = "android"))]
    true
}

/// The only way the app starts a reqwest client.
pub(crate) fn client_builder() -> reqwest::ClientBuilder {
    builder_for(ready())
}

fn builder_for(ready: bool) -> reqwest::ClientBuilder {
    let builder = reqwest::Client::builder();
    if ready {
        builder
    } else {
        // An empty list of trusted roots: the platform verifier is never called.
        builder.tls_certs_only(Vec::new())
    }
}

/// Logs a failed setup, with the step that failed, and says whether the verifier can be used.
#[cfg(any(target_os = "android", test))]
fn record_setup(outcome: Result<(), &'static str>) -> bool {
    if let Err(step) = outcome {
        tracing::error!(event = "tls_setup_failed", failureCode = step);
    }
    outcome.is_ok()
}

#[cfg(test)]
mod tests;
