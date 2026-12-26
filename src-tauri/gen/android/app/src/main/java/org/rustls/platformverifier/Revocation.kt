// Ours, not upstream's: the revocation decision of CertificateVerifier.kt, kept apart so a JVM test
// can run it. See ../../../../../../rustls-platform-verifier/README.md.
package org.rustls.platformverifier

import android.os.Build
import android.util.Log
import androidx.annotation.RequiresApi
import java.security.cert.CertPath
import java.security.cert.CertPathValidator
import java.security.cert.CertPathValidatorException
import java.security.cert.PKIXParameters
import java.security.cert.PKIXRevocationChecker
import java.security.cert.X509Certificate
import java.util.EnumSet

@RequiresApi(Build.VERSION_CODES.N)
internal object Revocation {
  private const val AUTHORITY_INFORMATION_ACCESS = "1.3.6.1.5.5.7.1.1"

  // The access method id-ad-ocsp, 1.3.6.1.5.5.7.48.1, as it is encoded inside that extension.
  private val OCSP_METHOD =
    byteArrayOf(0x06, 0x08, 0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x30, 0x01)

  /**
   * Upstream's options, except for a certificate that nothing but its CRL can answer for. The
   * checker asks OCSP first; with no address to ask it fails hard, and it repeats that failure when
   * the CRL cannot be fetched either, although SOFT_FAIL is meant to let that pass. Such a
   * certificate is checked against its CRL alone. A CRL that lists it still refuses it.
   */
  fun options(endEntity: X509Certificate, stapled: ByteArray?): Set<PKIXRevocationChecker.Option> {
    val options =
      EnumSet.of(
        PKIXRevocationChecker.Option.SOFT_FAIL,
        PKIXRevocationChecker.Option.ONLY_END_ENTITY,
      )
    if (stapled == null && !namesOcspResponder(endEntity)) {
      options.add(PKIXRevocationChecker.Option.PREFER_CRLS)
      options.add(PKIXRevocationChecker.Option.NO_FALLBACK)
    }
    return options
  }

  // One for the process, so that handshakes share lookups and what was learned from them.
  private val shared by lazy { RevocationLookups(log = { Log.w("amby-revocation", it) }) }

  /**
   * Upstream's validation of [path] with [parameters], in two steps: everything but revocation here
   * and now, then the revocation lookup, which the handshake waits for only so long
   * (RevocationLookups). Returns the failure that refuses the certificate, or null.
   */
  fun validate(
    path: CertPath,
    parameters: PKIXParameters,
    stapled: ByteArray?,
    lookups: RevocationLookups = shared,
  ): CertPathValidatorException? {
    // Without a checker and with revocation off, the validator reaches for no network.
    val offline = parameters.clone() as PKIXParameters
    offline.certPathCheckers = emptyList()
    try {
      CertPathValidator.getInstance("PKIX").validate(path, offline)
    } catch (e: CertPathValidatorException) {
      return e
    }
    val leaf = path.certificates[0] as X509Certificate
    val issuer =
      path.certificates.getOrNull(1)?.encoded ?: leaf.issuerX500Principal.encoded
    return lookups.check(leaf.encoded, issuer, stapled) {
      CertPathValidator.getInstance("PKIX").validate(path, parameters)
    }
  }

  /** Whether the platform knows the certificate to be revoked, not merely failed to check it. */
  fun isRevoked(failure: CertPathValidatorException): Boolean =
    failure.reason == CertPathValidatorException.BasicReason.REVOKED

  private fun namesOcspResponder(certificate: X509Certificate): Boolean {
    val access = certificate.getExtensionValue(AUTHORITY_INFORMATION_ACCESS) ?: return false
    return (0..access.size - OCSP_METHOD.size).any { start ->
      OCSP_METHOD.indices.all { access[start + it] == OCSP_METHOD[it] }
    }
  }
}
