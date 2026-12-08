# Amby — Next version

- Plugins whose package has no upper app version install in packaged builds: an empty bound from the native staging step no longer reads as incompatible.
- Official plugins verify their signature inside the app window too: the check no longer relies on Node's `Buffer`, which the webview lacks.
