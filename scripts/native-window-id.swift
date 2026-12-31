// Prints the number of the first normal window of the process whose ID is given, for
// `screencapture -l` (scripts/run-native-task-board.mjs). Reads nothing from the window.
import CoreGraphics

let pid = Int32(CommandLine.arguments[1])!
// A second argument "any" also takes a window kept above the others (the harness strip).
let anyLayer = CommandLine.arguments.count > 2 && CommandLine.arguments[2] == "any"
let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
for window in list where (window[kCGWindowOwnerPID as String] as? Int32) == pid {
  if anyLayer || (window[kCGWindowLayer as String] as? Int) == 0 {
    print(window[kCGWindowNumber as String]!)
    break
  }
}
