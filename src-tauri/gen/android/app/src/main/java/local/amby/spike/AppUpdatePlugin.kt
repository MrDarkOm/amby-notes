package local.amby.spike

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.IOException
import java.security.MessageDigest

@InvokeArg
class AppUpdateInstallArgs {
  lateinit var path: String
}

// Where the installation stands. Kept in preferences because the result arrives in a receiver, which
// may run in a new process. The confirmation window of the system is kept in memory only: without the
// process that asked for it there is nobody waiting.
private object InstallState {
  var confirmation: Intent? = null
  // Whether this process opened the window, and for how many questions the app has been in front since.
  var opened = false
  var frontPolls = 0

  fun forgetWindow() {
    confirmation = null
    opened = false
    frontPolls = 0
  }

  fun preferences(context: Context) = context.getSharedPreferences("amby_app_update", Context.MODE_PRIVATE)

  fun set(context: Context, status: String) {
    preferences(context).edit().putString("status", status).commit()
  }
}

// Updates the app from a file that Rust downloaded and checked. Android always asks the person to
// confirm; nothing here installs silently. Called from Rust only: it has no webview permission.
@TauriPlugin
class AppUpdatePlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun network(invoke: Invoke) {
    val manager = activity.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    // Metered is what Android says about the network, not the kind of connection. Unknown is metered.
    val unmetered = runCatching {
      manager.getNetworkCapabilities(manager.activeNetwork)
        ?.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) == true
    }.getOrDefault(false)
    val result = JSObject()
    result.put("metered", !unmetered)
    result.put("sdk", Build.VERSION.SDK_INT)
    invoke.resolve(result)
  }

  @Command
  fun install(invoke: Invoke) {
    val args = invoke.parseArgs(AppUpdateInstallArgs::class.java)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()) {
      return reply(invoke, "permission_needed")
    }
    // Copying the file takes a while: never on the main thread.
    Thread {
      val status = try {
        val file = File(args.path).canonicalFile
        val downloads = File(activity.cacheDir, "updates").canonicalFile
        if (file.parentFile != downloads || !file.isFile) "invalid" else refusal(file) ?: commit(file)
      } catch (_: IOException) {
        "storage"
      } catch (_: Exception) {
        "failed"
      }
      reply(invoke, status)
    }.start()
  }

  @Command
  fun installStatus(invoke: Invoke) {
    // On the main thread: the lifecycle and the window are read and used there.
    activity.runOnUiThread {
      val preferences = InstallState.preferences(activity)
      var status = preferences.getString("status", "idle") ?: "idle"
      if (status == "confirm") status = awaitConfirmation()
      // Only a running or waiting installation is asked about again.
      if (status != "installing" && status != "confirm") InstallState.set(activity, "idle")
      reply(invoke, status)
    }
  }

  // A window can only be opened while the app is in front. When it cannot be shown any more the
  // attempt ends as cancelled. The pending session is not reopened: the next attempt abandons it and
  // makes a new one from the file already downloaded.
  private fun awaitConfirmation(): String {
    val front = (activity as? LifecycleOwner)?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.RESUMED) == true
    InstallState.frontPolls = if (front) InstallState.frontPolls + 1 else 0
    val window = InstallState.confirmation
    return when (confirmStep(front, window != null, InstallState.opened, InstallState.frontPolls)) {
      ConfirmStep.WAIT -> "confirm"
      ConfirmStep.GIVE_UP -> "cancelled"
      ConfirmStep.OPEN -> {
        InstallState.confirmation = null
        InstallState.opened = true
        InstallState.frontPolls = 0
        if (runCatching { activity.startActivity(window) }.isSuccess) "confirm" else "failed"
      }
    }
  }

  @Command
  fun abandon(invoke: Invoke) {
    abandonSessions()
    InstallState.forgetWindow()
    preferencesReset()
    invoke.resolve(JSObject())
  }

  @Command
  fun openInstallSettings(invoke: Invoke) {
    activity.runOnUiThread {
      val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}"))
      } else {
        Intent(Settings.ACTION_SECURITY_SETTINGS)
      }
      if (runCatching { activity.startActivity(intent) }.isSuccess) invoke.resolve(JSObject())
      else invoke.reject("update_unavailable")
    }
  }

  private fun reply(invoke: Invoke, status: String) {
    val result = JSObject()
    result.put("status", status)
    invoke.resolve(result)
  }

  private fun preferencesReset() {
    InstallState.preferences(activity).edit().clear().commit()
  }

  private fun abandonSessions() {
    val installer = activity.packageManager.packageInstaller
    for (session in installer.mySessions) {
      runCatching { installer.abandonSession(session.sessionId) }
    }
  }

  // Null when the file is a newer build of this very app, signed by the same certificates.
  private fun refusal(file: File): String? {
    @Suppress("DEPRECATION")
    val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES
    } else {
      PackageManager.GET_SIGNATURES
    }
    val manager = activity.packageManager
    val candidate = manager.getPackageArchiveInfo(file.path, flags) ?: return "invalid"
    val installed = manager.getPackageInfo(activity.packageName, flags)
    if (candidate.packageName != activity.packageName) return "invalid"
    if (versionCode(candidate) <= versionCode(installed)) return "invalid"
    if (!signersAccepted(certificates(installed), certificates(candidate), history(candidate))) return "conflict"
    return null
  }

  @Suppress("DEPRECATION")
  private fun versionCode(info: PackageInfo): Long =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else info.versionCode.toLong()

  // Some Android 9 builds leave `signingInfo` of a file empty, so the older field is the fallback.
  @Suppress("DEPRECATION")
  private fun certificates(info: PackageInfo): Set<String> {
    val current = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.signingInfo?.apkContentsSigners else null
    return digests(current ?: info.signatures)
  }

  // The certificates of a single signer and the ones it rotated from; nothing below Android 9.
  private fun history(info: PackageInfo): Set<String> {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return emptySet()
    val signing = info.signingInfo ?: return emptySet()
    return if (signing.hasMultipleSigners()) emptySet() else digests(signing.signingCertificateHistory)
  }

  private fun digests(signatures: Array<Signature>?): Set<String> =
    signatures.orEmpty().map { signature ->
      MessageDigest.getInstance("SHA-256").digest(signature.toByteArray()).joinToString("") { "%02x".format(it) }
    }.toSet()

  private fun commit(file: File): String {
    val installer = activity.packageManager.packageInstaller
    abandonSessions()
    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
    params.setAppPackageName(activity.packageName)
    params.setSize(file.length())
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
    }
    val id = installer.createSession(params)
    try {
      installer.openSession(id).use { session ->
        session.openWrite("amby.apk", 0, file.length()).use { output ->
          file.inputStream().use { it.copyTo(output) }
          session.fsync(output)
        }
        InstallState.forgetWindow()
        InstallState.preferences(activity).edit().putInt("session", id).putString("status", "installing").commit()
        // Mutable so that the system can add the result; explicit, and the receiver is not exported.
        val mutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
        val result = PendingIntent.getBroadcast(
          activity,
          id,
          Intent(activity, InstallResultReceiver::class.java),
          PendingIntent.FLAG_UPDATE_CURRENT or mutable,
        )
        session.commit(result.intentSender)
      }
    } catch (error: Exception) {
      runCatching { installer.abandonSession(id) }
      preferencesReset()
      throw error
    }
    return "installing"
  }
}

class InstallResultReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val session = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)
    if (session == -1 || session != InstallState.preferences(context).getInt("session", -1)) return
    val status = when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
      PackageInstaller.STATUS_PENDING_USER_ACTION -> {
        @Suppress("DEPRECATION")
        InstallState.confirmation = intent.getParcelableExtra(Intent.EXTRA_INTENT)
        if (InstallState.confirmation == null) "failed" else "confirm"
      }
      PackageInstaller.STATUS_SUCCESS -> "success"
      PackageInstaller.STATUS_FAILURE_ABORTED -> "cancelled"
      PackageInstaller.STATUS_FAILURE_BLOCKED -> "blocked"
      PackageInstaller.STATUS_FAILURE_CONFLICT -> "conflict"
      PackageInstaller.STATUS_FAILURE_STORAGE -> "storage"
      PackageInstaller.STATUS_FAILURE_INVALID, PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> "invalid"
      else -> "failed"
    }
    InstallState.set(context, status)
  }
}
