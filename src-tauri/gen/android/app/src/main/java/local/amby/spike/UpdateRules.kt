package local.amby.spike

// The decisions of the updater that need no Android, so that they can be tested on the Mac.

// Signers are SHA-256 digests of certificates. `history` is every certificate the candidate proves it
// descends from (Android 9+, empty below). A single key may have been rotated: then the installed
// certificate is in that history, and PackageInstaller verifies the proof itself. Several signers must
// be the same ones.
fun signersAccepted(installed: Set<String>, candidate: Set<String>, history: Set<String>): Boolean {
  if (installed.isEmpty()) return false
  if (installed == candidate) return true
  return installed.size == 1 && candidate.size == 1 && history.containsAll(installed)
}

enum class ConfirmStep { OPEN, WAIT, GIVE_UP }

// How many status questions in a row the app may be in front, after the window was opened, before
// the person is taken to have left it. They come once a second.
const val UNANSWERED_POLLS = 10

// What to do while Android still wants the person's answer. A window that this process never had
// cannot be shown again (the process died), and one the person left brings no result.
fun confirmStep(front: Boolean, hasWindow: Boolean, opened: Boolean, frontPolls: Int): ConfirmStep = when {
  !front -> ConfirmStep.WAIT
  hasWindow -> ConfirmStep.OPEN
  !opened || frontPolls >= UNANSWERED_POLLS -> ConfirmStep.GIVE_UP
  else -> ConfirmStep.WAIT
}
