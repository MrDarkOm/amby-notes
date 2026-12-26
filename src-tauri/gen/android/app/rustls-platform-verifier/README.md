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

- [`upstream.patch`](upstream.patch): a header, the revocation options and the status of a failed
  check.
- `Revocation.kt` (new): that decision. A certificate with no OCSP address and no stapled answer is
  checked against its CRL alone, so an unreachable CRL passes, as `SOFT_FAIL` intends. A revocation
  the platform learns of refuses. Accepted risk: whoever holds the key of a revoked certificate and
  also blocks its CRL gets through.
- `BuildConfig.kt` (new): upstream's test-only paths stay off.

Unchanged from upstream: the system trust store including certificates a person installed, the
hostname check on the Rust side, and no revocation check for chains ending in such a certificate.

The Rust tests in `src-tauri/src/tls/tests.rs` fail when the locked crate moves or when the copy
differs from upstream by more than the patch. `RevocationTest.kt` runs the decision on the JVM:
`./gradlew :app:testUniversalDebugUnitTest`.

## When the locked crate moves

1. Compare the new release's `CertificateVerifier.kt` and its JNI signature with the copy.
2. Check [issue 221](https://github.com/rustls/rustls-platform-verifier/issues/221). If upstream
   accepts a valid certificate whose CRL cannot be fetched, delete the copy and use the component.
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
