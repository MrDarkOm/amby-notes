---

## Installation

| Platform | Installer |
| --- | --- |
| macOS (Apple Silicon) | [ARM64 DMG](https://github.com/{{REPO}}/releases/download/{{TAG}}/Amby_{{VERSION}}_aarch64.dmg) |
| macOS (Intel) | [Intel DMG](https://github.com/{{REPO}}/releases/download/{{TAG}}/Amby_{{VERSION}}_x64.dmg) |
| Windows (x64) | [Setup](https://github.com/{{REPO}}/releases/download/{{TAG}}/Amby_{{VERSION}}_x64-setup.exe) · [MSI](https://github.com/{{REPO}}/releases/download/{{TAG}}/Amby_{{VERSION}}_x64_en-US.msi) |
| Windows (ARM64) | [Setup](https://github.com/{{REPO}}/releases/download/{{TAG}}/Amby_{{VERSION}}_arm64-setup.exe) |
| Linux (x86-64) | [AppImage](https://github.com/{{REPO}}/releases/download/{{TAG}}/Amby_{{VERSION}}_amd64.AppImage) |
| Linux (ARM64) | [AppImage](https://github.com/{{REPO}}/releases/download/{{TAG}}/Amby_{{VERSION}}_aarch64.AppImage) |

### From the terminal

**macOS** (installs `Amby.app` into Applications):

```sh
curl -fL "https://github.com/{{REPO}}/releases/download/{{TAG}}/Amby_{{VERSION}}_$(uname -m | sed 's/arm64/aarch64/;s/x86_64/x64/').app.tar.gz" | tar -xz -C /Applications
```

**Windows** (PowerShell):

```powershell
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }; $setup = "$env:TEMP\Amby-setup.exe"; Invoke-WebRequest "https://github.com/{{REPO}}/releases/download/{{TAG}}/Amby_{{VERSION}}_$arch-setup.exe" -OutFile $setup; Start-Process $setup -Wait
```

**Linux** (installs the AppImage as `~/.local/bin/amby`):

```sh
mkdir -p ~/.local/bin && curl -fL -o ~/.local/bin/amby "https://github.com/{{REPO}}/releases/download/{{TAG}}/Amby_{{VERSION}}_$(uname -m | sed 's/x86_64/amd64/').AppImage" && chmod +x ~/.local/bin/amby
```

Already installed with automatic updates on? The new version installs itself on the next launch. Updates are signed: Amby will not install a forged one.
