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
    apt-get install -y -qq --no-install-recommends \
      libwebkit2gtk-4.1-dev \
      libappindicator3-dev \
      librsvg2-dev \
      patchelf \
      file \
      wget \
      curl \
      ca-certificates \
      xdg-utils \
      libssl-dev \
      libgtk-3-dev \
      libsoup-3.0-dev \
      libjavascriptcoregtk-4.1-dev \
      nsis \
      clang \
      lld \
      llvm

    echo "--> [2/4] Updating Rust toolchain & downloading Tauri CLI / cargo-xwin..."
    rustup toolchain install stable --profile minimal
    rustup default stable
    rustup target add x86_64-pc-windows-msvc
    curl --proto "=https" --tlsv1.2 -LsSf https://github.com/tauri-apps/tauri/releases/download/tauri-cli-v2.10.0/cargo-tauri-x86_64-unknown-linux-gnu.tgz | tar -xz -C /usr/local/bin
    curl --proto "=https" --tlsv1.2 -LsSf https://github.com/rust-cross/cargo-xwin/releases/download/v0.18.4/cargo-xwin-v0.18.4.x86_64-unknown-linux-musl.tar.gz | tar -xz -C /usr/local/bin

    echo "--> [3/4] Building Linux packages (.deb & AppImage)..."
    export APPIMAGE_EXTRACT_AND_RUN=1
    export NO_STRIP=true
    if [ ! -f src-tauri/target/release/bundle/appimage/SNotes_1.0.0_amd64.AppImage ]; then
      cargo tauri build --bundles deb,appimage || cargo tauri build --bundles deb
    else
      echo "Linux AppImage & Deb already built, skipping to Windows build..."
    fi

    echo "--> [4/4] Building Windows NSIS Installer (.exe)..."
    cargo tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc --bundles nsis || cargo tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc

    echo "--> Copying artifacts to /workspace/releases/ ..."
    mkdir -p /workspace/releases
    find src-tauri/target/release/bundle -type f \( -name "*.AppImage" -o -name "*.deb" -o -name "*.rpm" \) -exec cp -v {} /workspace/releases/ \; || true
    find src-tauri/target/x86_64-pc-windows-msvc/release/bundle -type f \( -name "*.exe" -o -name "*.msi" \) -exec cp -v {} /workspace/releases/ \; || true
    chown -R "'"$(id -u):$(id -g)"'" /workspace/releases /workspace/dist /workspace/src-tauri/target || true
  '

if command -v flatpak >/dev/null 2>&1 && [ -f src-tauri/target/release/snotes ]; then
  echo "--> [5/5] Building Flatpak bundle (SNotes_1.0.0_x86_64.flatpak)..."
  rm -rf build-dir flatpak-repo
  mkdir -p build-dir/files/bin build-dir/files/share/icons/hicolor/scalable/apps build-dir/files/share/applications
  cp src-tauri/target/release/snotes build-dir/files/bin/snotes
  chmod 755 build-dir/files/bin/snotes
  cp logo.svg build-dir/files/share/icons/hicolor/scalable/apps/com.flownotes.app.svg
  cp com.flownotes.app.desktop build-dir/files/share/applications/com.flownotes.app.desktop
  printf "[Application]\nname=com.flownotes.app\nruntime=org.gnome.Platform/x86_64/50\nsdk=org.gnome.Sdk/x86_64/50\ncommand=snotes\n" > build-dir/metadata
  flatpak build-finish build-dir \
    --command=snotes \
    --share=ipc \
    --socket=wayland \
    --socket=fallback-x11 \
    --device=dri \
    --share=network \
    --env=WEBKIT_DISABLE_DMABUF_RENDERER=1 \
    --env=WEBKIT_DISABLE_COMPOSITING_MODE=1
  flatpak build-export --disable-sandbox flatpak-repo build-dir
  flatpak build-bundle flatpak-repo releases/SNotes_1.0.0_x86_64.flatpak com.flownotes.app
  rm -rf build-dir flatpak-repo
fi

echo ""
echo "=========================================="
echo " Build Complete! Artifacts in ./releases:"
ls -lh releases/
echo "=========================================="
