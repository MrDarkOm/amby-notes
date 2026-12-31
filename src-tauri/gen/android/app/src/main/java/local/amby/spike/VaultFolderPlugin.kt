package local.amby.spike

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.storage.StorageManager
import android.provider.DocumentsContract
import android.provider.Settings
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

// Only the system picker chooses the directory. All-files access lets the existing
// Rust vault engine use SQLite, file locks and atomic renames in that directory.
@TauriPlugin
class VaultFolderPlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun checkAccess(invoke: Invoke) = reportAccess(invoke)

  @Command
  fun requestAccess(invoke: Invoke) = begin(invoke, false)

  @Command
  fun pickFolder(invoke: Invoke) = begin(invoke, true)

  private fun hasAccess() =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager()

  private fun reportAccess(invoke: Invoke) {
    val result = JSObject()
    result.put("granted", hasAccess())
    invoke.resolve(result)
  }

  @ActivityCallback
  fun requested(invoke: Invoke, result: ActivityResult) = reportAccess(invoke)

  private fun begin(invoke: Invoke, pick: Boolean) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
      finish(invoke, "unsupported")
      return
    }
    try {
      if (hasAccess()) {
        if (pick) choose(invoke) else reportAccess(invoke)
      } else {
        val settings = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
          Uri.fromParts("package", activity.packageName, null))
        startActivityForResult(invoke, settings, if (pick) "accessResult" else "requested")
      }
    } catch (_: Exception) {
      finish(invoke, "unavailable")
    }
  }

  @ActivityCallback
  fun accessResult(invoke: Invoke, result: ActivityResult) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager()) {
      choose(invoke)
    } else {
      finish(invoke, "denied")
    }
  }

  private fun choose(invoke: Invoke) {
    try {
      startActivityForResult(invoke, Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), "folderResult")
    } catch (_: Exception) {
      finish(invoke, "unavailable")
    }
  }

  @ActivityCallback
  fun folderResult(invoke: Invoke, result: ActivityResult) {
    if (result.resultCode == Activity.RESULT_CANCELED) {
      finish(invoke, "cancel")
      return
    }
    try {
      require(result.resultCode == Activity.RESULT_OK && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && hasAccess())
      val uri = requireNotNull(result.data?.data)
      require(uri.scheme == "content" && uri.authority == "com.android.externalstorage.documents")
      val id = DocumentsContract.getTreeDocumentId(uri)
      val volumeId = id.substringBefore(':')
      val relative = id.substringAfter(':', "")
      val volume = activity.getSystemService(StorageManager::class.java).storageVolumes.single {
        if (volumeId == "primary") it.isPrimary else it.uuid?.equals(volumeId, true) == true
      }
      val root = requireNotNull(volume.directory)
      require(volume.state == Environment.MEDIA_MOUNTED)
      val response = JSObject()
      response.put("status", "picked")
      response.put("root", root.absolutePath)
      response.put("relative", relative)
      invoke.resolve(response)
    } catch (_: Exception) {
      finish(invoke, "unavailable")
    }
  }

  private fun finish(invoke: Invoke, status: String) {
    val response = JSObject()
    response.put("status", status)
    invoke.resolve(response)
  }
}
