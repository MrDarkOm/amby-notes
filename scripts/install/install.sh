#!/bin/sh
# Installs Amby {{VERSION}} on macOS or Linux. Published with each GitHub release, where the
# release workflow fills in the version, tag and repository:
#   curl -fsSL https://github.com/{{REPO}}/releases/download/{{TAG}}/install.sh | sh
set -eu

VERSION="{{VERSION}}"
BASE="https://github.com/{{REPO}}/releases/download/{{TAG}}"

fail() {
  echo "amby-install: $1" >&2
  exit 1
}

command -v curl >/dev/null 2>&1 || fail "curl is required"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT INT TERM

case "$(uname -s)" in
  Darwin)
    case "$(uname -m)" in
      arm64) arch=aarch64 ;;
      x86_64) arch=x64 ;;
      *) fail "unsupported Mac processor: $(uname -m)" ;;
    esac
    dest=/Applications
    [ -w "$dest" ] || dest="$HOME/Applications"
    mkdir -p "$dest"
    echo "Downloading Amby $VERSION for macOS ($arch)…"
    curl -fL --progress-bar "$BASE/Amby_${VERSION}_${arch}.app.tar.gz" -o "$tmp/amby.tar.gz"
    tar -xzf "$tmp/amby.tar.gz" -C "$tmp"
    [ -d "$tmp/Amby.app" ] || fail "the download does not contain Amby.app"
    # Keep the previous copy until the new one is in place.
    [ -e "$dest/Amby.app" ] && mv "$dest/Amby.app" "$tmp/Amby.previous.app"
    mv "$tmp/Amby.app" "$dest/Amby.app"
    echo "Amby $VERSION is installed in $dest. Open it from Launchpad or Spotlight."
    ;;
  Linux)
    case "$(uname -m)" in
      x86_64 | amd64) arch=amd64 ;;
      aarch64 | arm64) arch=aarch64 ;;
      *) fail "unsupported processor: $(uname -m)" ;;
    esac
    bin="$HOME/.local/bin"
    mkdir -p "$bin"
    echo "Downloading Amby $VERSION for Linux ($arch)…"
    curl -fL --progress-bar "$BASE/Amby_${VERSION}_${arch}.AppImage" -o "$tmp/amby"
    chmod +x "$tmp/amby"
    mv "$tmp/amby" "$bin/amby"
    echo "Amby $VERSION is installed as $bin/amby."
    case ":$PATH:" in
      *":$bin:"*) echo "Run it with: amby" ;;
      *) echo "Add $bin to your PATH, or run it with: $bin/amby" ;;
    esac
    ;;
  *) fail "this installer supports macOS and Linux; on Windows use install.ps1" ;;
esac
