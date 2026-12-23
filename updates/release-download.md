## Download

| Platform | Installer |
| --- | --- |
| macOS (Apple Silicon) | [ARM64 DMG](https://github.com/{{REPO}}/releases/download/{{TAG}}/Amby_{{VERSION}}_aarch64.dmg) |
| macOS (Intel) | [Intel DMG](https://github.com/{{REPO}}/releases/download/{{TAG}}/Amby_{{VERSION}}_x64.dmg) |
| Windows (x64) | [Setup](https://github.com/{{REPO}}/releases/download/{{TAG}}/Amby_{{VERSION}}_x64-setup.exe){{WINDOWS_X64_MSI}} |
| Windows (ARM64) | [Setup](https://github.com/{{REPO}}/releases/download/{{TAG}}/Amby_{{VERSION}}_arm64-setup.exe) |
| Linux (x86-64) | [AppImage](https://github.com/{{REPO}}/releases/download/{{TAG}}/Amby_{{VERSION}}_amd64.AppImage) |
| Linux (ARM64) | [AppImage](https://github.com/{{REPO}}/releases/download/{{TAG}}/Amby_{{VERSION}}_aarch64.AppImage) |

Or install from the terminal. macOS and Linux:

```sh
curl -fsSL https://github.com/{{REPO}}/releases/download/{{TAG}}/install.sh | sh
```

Windows (PowerShell):

```powershell
irm https://github.com/{{REPO}}/releases/download/{{TAG}}/install.ps1 | iex
```

{{UPDATE_HINT}}

---
