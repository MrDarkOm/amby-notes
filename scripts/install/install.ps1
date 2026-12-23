# Installs Amby {{VERSION}} on Windows. Published with each GitHub release, where the release
# workflow fills in the version, tag and repository:
#   irm https://github.com/{{REPO}}/releases/download/{{TAG}}/install.ps1 | iex
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$version = "{{VERSION}}"
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
$name = "Amby_${version}_$arch-setup.exe"
$setup = Join-Path $env:TEMP $name

Write-Host "Downloading Amby $version for Windows ($arch)..."
Invoke-WebRequest "https://github.com/{{REPO}}/releases/download/{{TAG}}/$name" -OutFile $setup -UseBasicParsing
try {
  Start-Process $setup -ArgumentList "/S" -Wait
} finally {
  Remove-Item $setup -ErrorAction SilentlyContinue
}
Write-Host "Amby $version is installed. Open it from the Start menu."
