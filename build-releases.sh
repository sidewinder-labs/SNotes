#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
mkdir -p releases dist
cp index.html app.js styles.css sw.js manifest.json logo.svg dist/

echo "=========================================="
echo " Building SNotes Installers via Docker"
echo " Output folder: ./releases/"
echo "=========================================="

docker run --rm \
  -v "$PWD:/workspace" \
  -w /workspace \
  rust:1.85-bookworm \
  bash -c '
    set -euo pipefail
    export DEBIAN_FRONTEND=noninteractive

    echo "--> [1/4] Installing Linux & Windows cross-compilation dependencies..."
    apt-get update -qq
    apt-get install -y -qq \
      libwebkit2gtk-4.1-dev \
      libappindicator3-dev \
      librsvg2-dev \
      patchelf \
      file \
      wget \
      curl \
      xdg-utils \
      libssl-dev \
      libgtk-3-dev \
      libsoup-3.0-dev \
      libjavascriptcoregtk-4.1-dev \
      nsis \
      clang \
      lld \
      llvm \
      nodejs \
      npm

    echo "--> [2/4] Installing Tauri CLI & cargo-xwin..."
    cargo install tauri-cli --version "^2.0.0" --locked
    cargo install cargo-xwin --locked
    rustup target add x86_64-pc-windows-msvc

    echo "--> [3/4] Building Linux packages (.deb & AppImage)..."
    # APPIMAGE_EXTRACT_AND_RUN=1 allows linuxdeploy AppImage tool to run inside Docker without FUSE
    export APPIMAGE_EXTRACT_AND_RUN=1
    export NO_STRIP=true
    cargo tauri build --bundles deb,appimage || cargo tauri build --bundles deb

    echo "--> [4/4] Building Windows NSIS Installer (.exe)..."
    cargo tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc --bundles nsis

    echo "--> Copying artifacts to /workspace/releases/ ..."
    mkdir -p /workspace/releases
    find src-tauri/target/release/bundle -type f \( -name "*.AppImage" -o -name "*.deb" -o -name "*.rpm" \) -exec cp -v {} /workspace/releases/ \; || true
    find src-tauri/target/x86_64-pc-windows-msvc/release/bundle -type f \( -name "*.exe" -o -name "*.msi" \) -exec cp -v {} /workspace/releases/ \; || true
  '

chown -R "$(id -u):$(id -g)" releases dist src-tauri/target 2>/dev/null || true

echo ""
echo "=========================================="
echo " Build Complete! Artifacts in ./releases:"
ls -lh releases/
echo "=========================================="
