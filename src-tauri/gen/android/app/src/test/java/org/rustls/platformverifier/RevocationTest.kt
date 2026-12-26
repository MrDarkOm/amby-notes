package org.rustls.platformverifier

import java.security.cert.CertPathValidator
import java.security.cert.CertPathValidatorException
import java.security.cert.CertStore
import java.security.cert.CertificateFactory
import java.security.cert.CollectionCertStoreParameters
import java.security.cert.PKIXBuilderParameters
import java.security.cert.PKIXRevocationChecker
import java.security.cert.PKIXRevocationChecker.Option
import java.security.cert.TrustAnchor
import java.security.cert.X509CRL
import java.security.cert.X509Certificate
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The revocation decision on the JDK's validator, which shares its revocation checker with Android.
 * The CRL is "available" when the test hands it over; otherwise the certificate's addresses lead to
 * a closed port of the loopback. Certificates come from resources/revocation/generate.sh.
 */
class RevocationTest {
  private val certificates = CertificateFactory.getInstance("X.509")

  private fun resource(name: String) =
    requireNotNull(javaClass.getResourceAsStream("/revocation/$name")) { name }

  private fun certificate(name: String) =
    resource("$name.pem").use { certificates.generateCertificate(it) as X509Certificate }

  private val crl = resource("ca.crl").use { certificates.generateCRL(it) as X509CRL }

  /** The validation of CertificateVerifier, from the path to the status. */
  private fun judge(leaf: String, crlAvailable: Boolean, anchor: String = "ca"): String {
    val endEntity = certificate(leaf)
    val parameters = PKIXBuilderParameters(setOf(TrustAnchor(certificate(anchor), null)), null)
    val validator = CertPathValidator.getInstance("PKIX")
    val checker = validator.revocationChecker as PKIXRevocationChecker
    checker.options = Revocation.options(endEntity, null)
    parameters.certPathCheckers = listOf(checker)
    parameters.isRevocationEnabled = false
    if (crlAvailable) {
      parameters.addCertStore(
        CertStore.getInstance("Collection", CollectionCertStoreParameters(listOf(crl))),
      )
    }
    return try {
      validator.validate(certificates.generateCertPath(listOf(endEntity)), parameters)
      "accepted"
    } catch (e: CertPathValidatorException) {
      if (Revocation.isRevoked(e)) "revoked" else "refused"
    }
  }

  @Test
  fun aValidCertificateWithoutOcspIsAccepted() {
    assertEquals("accepted", judge("crl-only", crlAvailable = true))
  }

  @Test
  fun aCrlThatCannotBeFetchedDoesNotRefuseAValidCertificate() {
    assertEquals("accepted", judge("crl-only", crlAvailable = false))
  }

  @Test
  fun aRevokedCertificateWithoutOcspIsRevoked() {
    assertEquals("revoked", judge("revoked-crl-only", crlAvailable = true))
  }

  @Test
  fun aCertificateWithOcspIsAcceptedWhenNothingAnswers() {
    assertEquals("accepted", judge("with-ocsp", crlAvailable = false))
  }

  @Test
  fun aCertificateWithOcspStillFallsBackToTheCrl() {
    assertEquals("revoked", judge("revoked-with-ocsp", crlAvailable = true))
  }

  @Test
  fun aPathFailureThatIsNotARevocationRefusesWithoutSayingRevoked() {
    assertEquals("refused", judge("crl-only", crlAvailable = true, anchor = "other-ca"))
  }

  @Test
  fun onlyACertificateWithNeitherOcspAddressNorStapledAnswerUsesTheCrlAlone() {
    val upstream = setOf(Option.SOFT_FAIL, Option.ONLY_END_ENTITY)
    val crlAlone = upstream + setOf(Option.PREFER_CRLS, Option.NO_FALLBACK)
    assertEquals(crlAlone, Revocation.options(certificate("crl-only"), null))
    assertEquals(upstream, Revocation.options(certificate("with-ocsp"), null))
    assertEquals(upstream, Revocation.options(certificate("crl-only"), byteArrayOf(1)))
  }
}
