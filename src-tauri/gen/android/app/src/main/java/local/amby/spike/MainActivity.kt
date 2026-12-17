package local.amby.spike

import android.os.Bundle
import android.content.res.Configuration
import android.view.View
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)

    // Edge-to-edge is kept (Android 15+ enforces it), so the content must make room itself: pad it by the
    // system bars and the display cutout, and at the bottom by the on-screen keyboard when it is taller
    // than the navigation bar, so the text being edited is never hidden under the keyboard.
    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
      WindowInsetsCompat.CONSUMED
    }

    // Bar icons follow the system light/dark mode (the window behind the bars uses the DayNight theme).
    val night = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    WindowCompat.getInsetsController(window, content).apply {
      isAppearanceLightStatusBars = !night
      isAppearanceLightNavigationBars = !night
    }
  }

  // Back on the root screen (the web view cannot go back) must not finish the activity: tao then ends
  // the event loop with std::process::exit while the app's other threads run, and exit()'s static
  // destructors abort the process (FORTIFY: pthread_mutex_lock on a destroyed mutex). Sending the task to
  // the background keeps the process alive, like Home, and lets Android end it when it needs memory.
  @Suppress("DEPRECATION")
  override fun onBackPressed() {
    moveTaskToBack(true)
  }
}
