# Our copy of the Android certificate verifier

`rustls-platform-verifier` is a Rust crate with a Kotlin half. The app builds that half from the copy
in [`../src/main/java/org/rustls/platformverifier/`](../src/main/java/org/rustls/platformverifier/),
not from upstream's AAR. Gradle downloads nothing for it.

| | |
| --- | --- |
| Upstream | <https://github.com/rustls/rustls-platform-verifier>, tag `v/0.7.1`, commit `252e25161a91af476cbea620e29d277592d27ec7` |
| Component | `rustls-platform-verifier-android` 0.2.0 |
| SHA-256 of upstream `CertificateVerifier.kt` | `251031aec27214398328c4755744cd3274c54e9d51e10952712bcd5ba64bc4ed` |
| Rust crate in `Cargo.lock` it is reviewed against | `rustls-platform-verifier` 0.6.2 (its companion crate is 0.1.1) |
| Licence | MIT OR Apache-2.0: [LICENSE-MIT](LICENSE-MIT), [LICENSE-APACHE](LICENSE-APACHE) |

## What differs

- [`upstream.patch`](upstream.patch): a header, the revocation options, the call that replaces the
  revocation validation and the status of its failure.
- `Revocation.kt` (new): those decisions. A certificate with no OCSP address and no stapled answer is
  checked against its CRL alone, so an unreachable CRL passes, as `SOFT_FAIL` intends.
- `RevocationLookups.kt` (new): how long a handshake waits, below.
- `BuildConfig.kt` (new): upstream's test-only paths stay off.

## Waiting for a revocation lookup

The platform connects to CRL and OCSP servers with a 15 s timeout per address and, for CRLs, no read
timeout. The handshake calls the verifier on the thread that runs the request, so no request timeout
fires meanwhile.

- Chain, dates, key usage and trust are decided first, on the calling thread: upstream's checks, then
  the path validation without a revocation checker. Nothing below can skip them.
  `checkServerTrusted` itself does no lookup: Android's `TrustManagerImpl` turns revocation off and
  adds a checker only for stapled data, which this call never passes (read in Conscrypt's source).
- The revocation validation runs on a pool of 4 daemon threads with a queue of 8. A handshake waits
  3 s for it at most; without an answer the certificate passes.
- Simultaneous handshakes with the same certificate and stapled answer share one lookup and its 3 s.
  Different certificates each take a thread or a place in the queue.
- With threads and queue full, a further certificate passes at once without a lookup. A thread stuck
  on a server that accepts and never answers stays taken until that connection ends, so enough of
  them turn lookups off until the app restarts.
- A lookup is never cancelled: it fills the platform's cache, and a late `REVOKED` refuses that
  certificate from the next handshake until the process ends (256 certificates are remembered). The
  connection that was already accepted stays open.
- After a timeout, other certificates of that issuer (32 remembered) are waited for 200 ms only, for
  5 minutes. A stapled answer is always waited for.
- Accepted risk: whoever holds the key of a revoked certificate and also blocks or delays its
  revocation data gets through.

Unchanged from upstream: the system trust store including certificates a person installed, the
hostname check on the Rust side, and no revocation check for chains ending in such a certificate.

The Rust tests in `src-tauri/src/tls/tests.rs` fail when the locked crate moves or when the copy
differs from upstream by more than the patch. `RevocationTest.kt` runs the decisions on the JVM:
`./gradlew :app:testUniversalDebugUnitTest`.

## When the locked crate moves

1. Compare the new release's `CertificateVerifier.kt` and its JNI signature with the copy.
2. Check [issue 221](https://github.com/rustls/rustls-platform-verifier/issues/221). If upstream
   accepts a valid certificate whose CRL cannot be fetched and bounds the lookup, delete the copy and
   use the component.
3. Otherwise take the new file, apply the patch, rewrite it with `diff -u` (labels
   `a/CertificateVerifier.kt` and `b/CertificateVerifier.kt`), and update the table and the constants
   in the Rust test.

## CRL hosts

Revocation lists are published over plain HTTP, so
[`amby_network_security_config.xml`](../src/main/res/xml/amby_network_security_config.xml) allows
cleartext to their hosts and their subdomains and to nothing else. The list is the `domain-config`
block of upstream's
`android/rustls-platform-verifier/src/main/res/xml/network_security_config.xml` at the commit above,
which upstream generates from the Common CA Database. To refresh it, copy that block from a newer
tag and update the commit named in the file. A missing host means no revocation check for that
authority, not a refused certificate.
