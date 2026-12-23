// Prints the number of the first normal window of the process whose ID is given, for
// `screencapture -l` (scripts/run-native-task-board.mjs). Reads nothing from the window.
import CoreGraphics

let pid = Int32(CommandLine.arguments[1])!
let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
for window in list where (window[kCGWindowOwnerPID as String] as? Int32) == pid {
  if (window[kCGWindowLayer as String] as? Int) == 0 {
    print(window[kCGWindowNumber as String]!)
    break
  }
}
