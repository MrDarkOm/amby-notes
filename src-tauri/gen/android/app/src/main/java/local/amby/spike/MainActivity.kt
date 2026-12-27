package local.amby.spike

import android.os.Bundle
import android.content.ComponentName
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  private var webViewRef: WebView? = null
  private var insetTop = 0f
  private var insetBottom = 0f

  private fun pushInsets() {
    webViewRef?.evaluateJavascript(
      "window.__ambyApplyInsets && window.__ambyApplyInsets($insetTop, $insetBottom)", null)
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    registerBackFallback()

    // Edge-to-edge is kept (Android 15+ enforces it). The content is padded by the side cutouts and, at the
    // bottom, by the on-screen keyboard so the text being edited is never hidden under it.
    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      // Top and bottom bars are not padded: the web view runs edge to edge so the note text passes under the
      // transparent system bars like under the floating islands, and the page keeps clear of the bars itself
      // through env(safe-area-inset-*). Only the keyboard shrinks the web view.
      view.setPadding(bars.left, 0, bars.right, ime.bottom)
      // The web view cannot read the bars itself (env(safe-area-inset-*) stays 0 in the Android web view), so the
      // page gets them in CSS pixels. The bottom bar is only clear while the keyboard is closed.
      val density = resources.displayMetrics.density
      insetTop = bars.top / density
      insetBottom = if (ime.bottom > 0) 0f else bars.bottom / density
      pushInsets()
      WindowInsetsCompat.CONSUMED
    }

    // Until the page reports its theme, bar icons follow the system light/dark mode (the window behind the bars
    // uses the DayNight theme).
    val night = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    setSystemBarsAppearance(!night)
  }

  // `light` means a light background behind the bars, so Android draws dark icons.
  private fun setSystemBarsAppearance(light: Boolean) {
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = light
      isAppearanceLightNavigationBars = light
    }
  }

  // Android Back never finishes the activity: tao then ends the event loop with std::process::exit while
  // the app's other threads run, and exit()'s static destructors abort the process (FORTIFY:
  // pthread_mutex_lock on a destroyed mutex). Sending the task to the background keeps the process alive,
  // like Home, and lets Android end it when it needs memory. This callback is registered first, so it has
  // the lowest priority: Tauri's app plugin (JS Back handling while the shell is mounted) and the web view
  // history callback run before it, and fall through to it by disabling themselves and calling
  // onBackPressed(). It also covers a web view that has not loaded or JS that has not registered yet.
  private fun registerBackFallback() {
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        moveTaskToBack(true)
      }
    })
  }

  private var pendingAppIcon: String? = null

  private val iconAliases = mapOf(
    "default" to "local.amby.spike.MainActivityDefault",
    "default-light" to "local.amby.spike.MainActivityDefaultLight",
    "writer" to "local.amby.spike.MainActivityWriter",
    "writer-dark" to "local.amby.spike.MainActivityWriterDark",
    "legacy" to "local.amby.spike.MainActivityLegacy",
    "legacy-light" to "local.amby.spike.MainActivityLegacyLight",
    // Replaced by "default". The aliases stay, showing the default icon, so an updated phone
    // that had one of them enabled keeps its launcher entry.
    "minimal" to "local.amby.spike.MainActivityMinimal",
    "minimal-dark" to "local.amby.spike.MainActivityMinimalDark",
  )

  private fun activeManifestAppIcon(): String {
    for ((id, className) in iconAliases) {
      val state = packageManager.getComponentEnabledSetting(ComponentName(this, className))
      if (state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) return id
    }
    return "default"
  }

  private fun currentAppIcon(): String = pendingAppIcon ?: activeManifestAppIcon()

  // Queue the alias switch while in foreground and commit it in onStop(), so OEM launchers
  // (One UI, HyperOS, Pixel) do not kill the app while the user is still tapping in Settings.
  private fun queueAppIcon(targetId: String) {
    if (!iconAliases.containsKey(targetId)) return
    pendingAppIcon = if (targetId == activeManifestAppIcon()) null else targetId
  }

  // The chosen alias is enabled before the others are disabled, so the app always keeps a launcher entry.
  private fun flushPendingAppIcon() {
    val targetId = pendingAppIcon ?: return
    pendingAppIcon = null
    if (targetId == activeManifestAppIcon()) return
    val target = iconAliases[targetId] ?: return
    setAliasState(target, PackageManager.COMPONENT_ENABLED_STATE_ENABLED)
    for ((id, className) in iconAliases) {
      if (id != targetId) setAliasState(className, PackageManager.COMPONENT_ENABLED_STATE_DISABLED)
    }
  }

  override fun onStop() {
    flushPendingAppIcon()
    super.onStop()
  }

  private fun setAliasState(className: String, state: Int) {
    packageManager.setComponentEnabledSetting(
      ComponentName(this, className),
      state,
      PackageManager.DONT_KILL_APP,
    )
  }

  // JS reaches the root-level Back action here (the mobile shell calls window.AmbyAndroid.moveToBackground()).
  // Only the task move is exposed, never finish(). The page also reads the insets, sets the bar icon contrast,
  // and switches between launcher icon aliases.
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webViewRef = webView
    webView.addJavascriptInterface(object {
      @JavascriptInterface
      fun insets(): String = "$insetTop,$insetBottom"

      @JavascriptInterface
      fun setSystemBarsLight(light: Boolean) {
        runOnUiThread { setSystemBarsAppearance(light) }
      }

      @JavascriptInterface
      fun appIcon(): String = currentAppIcon()

      @JavascriptInterface
      fun setAppIcon(iconId: String) {
        runOnUiThread { queueAppIcon(iconId) }
      }

      @JavascriptInterface
      fun moveToBackground() {
        runOnUiThread { moveTaskToBack(true) }
      }
    }, "AmbyAndroid")
  }
}
