package local.amby.spike

import android.os.Bundle
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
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
