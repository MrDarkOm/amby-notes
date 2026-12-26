// Ours, not upstream's: how long a handshake waits for a revocation lookup. See
// ../../../../../../rustls-platform-verifier/README.md.
package org.rustls.platformverifier

import android.os.Build
import androidx.annotation.RequiresApi
import java.security.MessageDigest
import java.security.cert.CertPathValidatorException
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ExecutionException
import java.util.concurrent.FutureTask
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

/**
 * Runs revocation lookups off the handshake's thread. The platform's CRL and OCSP fetches have long
 * or no timeouts of their own, and the thread they would hold runs the Rust request, whose timeout
 * cannot fire while it is held.
 *
 * - A handshake waits [budgetMillis] at most. No answer counts as unavailable: it passes.
 * - A lookup is never cancelled. It ends when the platform lets it, fills the platform's cache, and
 *   if it finds a revocation the certificate is refused from then on.
 * - Handshakes with the same certificate share one lookup.
 * - After a timeout, certificates of that issuer are waited for [graceMillis] only, for
 *   [rememberMillis]: a cached answer still arrives, a dead network is not paid for again.
 * - With every thread busy and the queue full a handshake passes without a lookup.
 */
@RequiresApi(Build.VERSION_CODES.N)
internal class RevocationLookups(
  private val budgetMillis: Long = 3_000,
  private val graceMillis: Long = 200,
  private val rememberMillis: Long = 5 * 60_000,
  threads: Int = 4,
  queued: Int = 8,
  private val maxIssuers: Int = 32,
  private val maxRevoked: Int = 256,
  private val now: () -> Long = { System.nanoTime() / 1_000_000 },
  private val log: (String) -> Unit = {},
) {
  private class Lookup(
    val deadline: Long,
    val answer: FutureTask<CertPathValidatorException?>,
  ) {
    /** A lookup that never left the queue says nothing about its issuer. */
    @Volatile var started = false
  }

  private val pool =
    ThreadPoolExecutor(
        threads,
        threads,
        30,
        TimeUnit.SECONDS,
        if (queued == 0) SynchronousQueue<Runnable>() else ArrayBlockingQueue<Runnable>(queued),
      ) { task ->
        Thread(task, "amby-revocation").apply { isDaemon = true }
      }
      .apply { allowCoreThreadTimeOut(true) }

  // All three are guarded by `this`. The last two forget their oldest entry when full.
  private val running = HashMap<String, Lookup>()
  private val revoked = bounded<CertPathValidatorException>(maxRevoked)
  private val slowIssuers = bounded<Long>(maxIssuers)

  /**
   * The failure that refuses [certificate], or null when it passes: checked and not revoked, or not
   * checked in time. [lookup] is the validation, which throws what it finds.
   */
  fun check(
    certificate: ByteArray,
    issuer: ByteArray,
    stapled: ByteArray?,
    lookup: () -> Unit,
  ): CertPathValidatorException? {
    val certificateKey = digest(certificate)
    val issuerKey = digest(issuer)
    // A stapled answer is part of the question: a lookup without it must not answer for it.
    val key = certificateKey + (stapled?.let(::digest) ?: "")

    val entry: Lookup
    val slow: Boolean
    synchronized(this) {
      revoked[certificateKey]?.let { return it }
      entry = running[key] ?: start(key, certificateKey, lookup) ?: return null
      // A stapled answer needs no network, so it is always waited for.
      slow = stapled == null && (slowIssuers[issuerKey] ?: Long.MIN_VALUE) > now()
    }

    val left = (entry.deadline - now()).coerceAtLeast(0)
    return try {
      entry.answer.get(if (slow) minOf(graceMillis, left) else left, TimeUnit.MILLISECONDS)
    } catch (e: TimeoutException) {
      synchronized(this) {
        if (!slow && entry.started && stapled == null) {
          slowIssuers[issuerKey] = now() + rememberMillis
          log("a revocation lookup took too long; accepted without it")
        }
        revoked[certificateKey]
      }
    } catch (e: InterruptedException) {
      Thread.currentThread().interrupt()
      failed(e)
    } catch (e: ExecutionException) {
      failed(e)
    }
  }

  /** Must hold `this`. Null when the pool takes no more. */
  private fun start(key: String, certificateKey: String, lookup: () -> Unit): Lookup? {
    lateinit var entry: Lookup
    val answer = FutureTask {
      entry.started = true
      // Nothing may escape: a late failure has nobody left to catch it.
      val failure =
        try {
          lookup()
          null
        } catch (e: CertPathValidatorException) {
          e
        } catch (e: Throwable) {
          failed(e)
        }
      synchronized(this) {
        if (failure?.reason == CertPathValidatorException.BasicReason.REVOKED) {
          revoked[certificateKey] = failure
        }
        running.remove(key)
      }
      failure
    }
    entry = Lookup(now() + budgetMillis, answer)
    running[key] = entry
    return try {
      pool.execute(answer)
      entry
    } catch (e: RejectedExecutionException) {
      running.remove(key)
      log("too many revocation lookups at once; accepted without one")
      null
    }
  }

  private fun failed(cause: Throwable) =
    CertPathValidatorException("the revocation check failed", cause)

  private fun digest(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

  private fun <V> bounded(limit: Int) =
    object : LinkedHashMap<String, V>() {
      override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, V>) = size > limit
    }
}
