package local.amby.spike

import android.app.Activity
import android.net.Uri
import android.provider.OpenableColumns
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class DisplayInfoArgs {
  lateinit var uri: String
}

// The dialog and fs plugins expose a picked document only as a content:// URI. Rust calls this to learn
// the provider's display name and MIME type. Both are advisory labels: Rust never uses them as a path.
// A revoked, malformed or unsupported URI resolves with empty info instead of failing.
@TauriPlugin
class DisplayInfoPlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun displayInfo(invoke: Invoke) {
    val result = JSObject()
    try {
      val args = invoke.parseArgs(DisplayInfoArgs::class.java)
      val uri = Uri.parse(args.uri)
      if (uri.scheme == "content") {
        val resolver = activity.contentResolver
        result.put("mime", runCatching { resolver.getType(uri) }.getOrNull())
        result.put("name", runCatching { queryName(uri) }.getOrNull())
      }
    } catch (_: Exception) {
      // Fall through with whatever was collected.
    }
    invoke.resolve(result)
  }

  private fun queryName(uri: Uri): String? =
    activity.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
      if (cursor.moveToFirst()) cursor.getString(0) else null
    }
}
