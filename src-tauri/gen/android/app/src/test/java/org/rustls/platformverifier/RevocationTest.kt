package org.rustls.platformverifier

import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.cert.CertPathValidator
import java.security.cert.CertPathValidatorException
import java.security.cert.CertPathValidatorException.BasicReason
import java.security.cert.CertStore
import java.security.cert.CertificateFactory
import java.security.cert.CollectionCertStoreParameters
import java.security.cert.PKIXBuilderParameters
import java.security.cert.PKIXRevocationChecker
import java.security.cert.PKIXRevocationChecker.Option
import java.security.cert.TrustAnchor
import java.security.cert.X509CRL
import java.security.cert.X509Certificate
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import kotlin.concurrent.thread
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.Timeout

/**
 * The revocation decision on the JDK's validator, which shares its revocation checker with Android.
 * The CRL is "available" when the test hands it over; otherwise the certificate's addresses lead to
 * a closed port of the loopback. Certificates come from resources/revocation/generate.sh.
 */
class RevocationTest {
  private val certificates = CertificateFactory.getInstance("X.509")

  // A lookup that holds its caller shows as a failure, not as a test run that never ends.
  @get:Rule val timeout: Timeout = Timeout.seconds(20)

  private fun resource(name: String) =
    requireNotNull(javaClass.getResourceAsStream("/revocation/$name")) { name }

  private fun certificate(name: String) =
    resource("$name.pem").use { certificates.generateCertificate(it) as X509Certificate }

  private val crl = resource("ca.crl").use { certificates.generateCRL(it) as X509CRL }

  /** The validation of CertificateVerifier, from the path to the status. */
  private fun judge(
    leaf: String,
    crlAvailable: Boolean = false,
    anchor: String = "ca",
    lookups: RevocationLookups = RevocationLookups(),
  ): String {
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
    val path = certificates.generateCertPath(listOf(endEntity))
    val failure = Revocation.validate(path, parameters, null, lookups) ?: return "accepted"
    return if (Revocation.isRevoked(failure)) "revoked" else "refused"
  }

  private fun millis(block: () -> Unit): Long {
    val start = System.nanoTime()
    block()
    return (System.nanoTime() - start) / 1_000_000
  }

  /**
   * Sends the platform's CRL fetches to a server on the loopback. It accepts every connection and
   * answers with the CRL after [answerAfterMillis], or never.
   */
  private fun <T> crlServer(answerAfterMillis: Long?, block: () -> T): T {
    val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    val accepted = Collections.synchronizedList(mutableListOf<Socket>())
    thread(isDaemon = true) {
      while (!server.isClosed) {
        val socket = runCatching { server.accept() }.getOrNull() ?: break
        accepted.add(socket)
        if (answerAfterMillis == null) continue
        thread(isDaemon = true) {
          runCatching {
            socket.getInputStream().read(ByteArray(4096))
            Thread.sleep(answerAfterMillis)
            val body = resource("ca.crl").use { it.readBytes() }
            val head = "HTTP/1.1 200 OK\r\nContent-Length: ${body.size}\r\nConnection: close\r\n\r\n"
            socket.getOutputStream().apply { write(head.toByteArray()); write(body); flush() }
            socket.close()
          }
        }
      }
    }
    val names = listOf("http.proxyHost", "http.proxyPort", "http.nonProxyHosts")
    val before = names.map { System.getProperty(it) }
    System.setProperty(names[0], "127.0.0.1")
    System.setProperty(names[1], server.localPort.toString())
    System.setProperty(names[2], "")
    try {
      return block()
    } finally {
      names.zip(before).forEach { (name, value) ->
        if (value == null) System.clearProperty(name) else System.setProperty(name, value)
      }
      server.close()
      synchronized(accepted) { accepted.forEach { it.close() } }
    }
  }

  @Test
  fun aCrlServerThatNeverAnswersHoldsTheHandshakeForAboutThreeSecondsAtMost() {
    crlServer(answerAfterMillis = null) {
      var verdict = ""
      val took = millis { verdict = judge("silent") }
      assertEquals("accepted", verdict)
      assertTrue("took $took ms", took in 2_500..5_000)
    }
  }

  @Test
  fun aRevocationFoundLateRefusesTheNextHandshake() {
    crlServer(answerAfterMillis = 1_500) {
      val lookups = RevocationLookups(budgetMillis = 300)
      assertEquals("accepted", judge("revoked-late", lookups = lookups))
      Thread.sleep(3_000)
      assertEquals("revoked", judge("revoked-late", lookups = lookups))
    }
  }

  // The rules of the waiting, with a lookup that the test holds and releases.

  private val release = CountDownLatch(1)

  @After fun letEveryLookupEnd() = release.countDown()

  private fun RevocationLookups.ask(
    certificate: Int,
    issuer: Int = 1,
    stapled: ByteArray? = null,
    lookup: () -> Unit,
  ) = check(byteArrayOf(certificate.toByte()), byteArrayOf(issuer.toByte()), stapled, lookup)

  private fun revocation(): Nothing =
    throw CertPathValidatorException("listed", null, null, -1, BasicReason.REVOKED)

  private fun hang() {
    release.await()
  }

  @Test
  fun simultaneousHandshakesShareOneLookup() {
    val lookups = RevocationLookups(budgetMillis = 300)
    val runs = AtomicInteger()
    val took = millis {
      (1..6)
        .map { thread { assertNull(lookups.ask(1) { runs.incrementAndGet(); hang() }) } }
        .forEach { it.join() }
    }
    assertEquals(1, runs.get())
    assertTrue("took $took ms", took < 1_500)
  }

  @Test
  fun aFullPoolSkipsOnlyTheRevocationLookup() {
    val lookups = RevocationLookups(budgetMillis = 300, threads = 1, queued = 0)
    lookups.ask(1) { hang() }
    val runs = AtomicInteger()
    val took = millis { assertNull(lookups.ask(2, issuer = 2) { runs.incrementAndGet() }) }
    assertEquals(0, runs.get())
    assertTrue("took $took ms", took < 250)
    assertEquals("refused", judge("crl-only", anchor = "other-ca", lookups = lookups))
  }

  @Test
  fun anIssuerThatTimedOutIsNotWaitedForAgainUntilItIsForgotten() {
    val clock = AtomicLong()
    val lookups =
      RevocationLookups(budgetMillis = 600, graceMillis = 20, rememberMillis = 1_000, now = clock::get)
    lookups.ask(1) { hang() }
    assertTrue(millis { lookups.ask(2) { hang() } } < 300)
    assertTrue(millis { lookups.ask(3, issuer = 2) { hang() } } >= 500)
    clock.set(2_000)
    assertTrue(millis { lookups.ask(4) { hang() } } >= 500)
  }

  @Test
  fun aRememberedIssuerStillGetsItsAnswerWhenOneComesQuickly() {
    val lookups = RevocationLookups(budgetMillis = 300, graceMillis = 200)
    lookups.ask(1) { hang() }
    assertEquals(BasicReason.REVOKED, lookups.ask(2) { revocation() }?.reason)
  }

  @Test
  fun aStapledAnswerIsWaitedForEvenFromARememberedIssuer() {
    val lookups = RevocationLookups(budgetMillis = 1_000, graceMillis = 0)
    lookups.ask(1) { hang() }
    val failure = lookups.ask(2, stapled = byteArrayOf(1)) { Thread.sleep(200); revocation() }
    assertEquals(BasicReason.REVOKED, failure?.reason)
  }

  @Test
  fun theMemoryOfSlowIssuersIsBounded() {
    val lookups = RevocationLookups(budgetMillis = 300, graceMillis = 0, maxIssuers = 1)
    lookups.ask(1, issuer = 1) { hang() }
    lookups.ask(2, issuer = 2) { hang() }
    assertTrue(millis { lookups.ask(3, issuer = 1) { hang() } } >= 250)
  }

  @Test
  fun anUnexpectedFailureInTimeRefuses() {
    val failure = RevocationLookups().ask(1) { throw IllegalStateException("broken") }
    assertEquals(BasicReason.UNSPECIFIED, failure?.reason)
  }

  @Test
  fun aLateFailureThatIsNotARevocationIsDropped() {
    val lookups = RevocationLookups(budgetMillis = 100)
    assertNull(lookups.ask(1) { Thread.sleep(300); throw IllegalStateException("late") })
    Thread.sleep(600)
    assertNull(lookups.ask(1) {})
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
