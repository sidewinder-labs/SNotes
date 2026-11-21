#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
VERSION=$(node -p "require('./package.json').version")
mkdir -p releases dist
cp index.html privacy.html app.js styles.css sw.js manifest.json logo.svg dist/

echo "=========================================="
echo " Building SidewinderNotes v$VERSION Installers via Docker"
echo " Output folder: ./releases/"
echo "=========================================="

if [ ! -f "releases/SNotes_${VERSION}_amd64.AppImage" ] || [ ! -f "releases/SNotes_${VERSION}_x64-setup.exe" ]; then
docker run --rm \
  -e VERSION="$VERSION" \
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
    if [ ! -f "/workspace/releases/SNotes_${VERSION}_amd64.AppImage" ] || [ ! -f "/workspace/releases/SNotes_${VERSION}_amd64.deb" ]; then
      rm -rf src-tauri/target/release/bundle
      cargo tauri build --bundles deb,appimage || cargo tauri build --bundles deb
      mkdir -p /workspace/releases
      find src-tauri/target/release/bundle -type f \( -name "*${VERSION}*.AppImage" -o -name "*${VERSION}*.deb" -o -name "*${VERSION}*.rpm" \) -exec cp -v {} /workspace/releases/ \; || true
    fi

    echo "--> [4/4] Building Windows NSIS Installer (.exe)..."
    if [ ! -f "/workspace/releases/SNotes_${VERSION}_x64-setup.exe" ]; then
      rm -rf src-tauri/target/x86_64-pc-windows-msvc/release/bundle
      cargo tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc || \
      (sleep 3 && cargo tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc)
      find src-tauri/target/x86_64-pc-windows-msvc/release/bundle -type f \( -name "*${VERSION}*.exe" -o -name "*${VERSION}*.msi" \) -exec cp -v {} /workspace/releases/ \; || true
    fi

    chown -R "'"$(id -u):$(id -g)"'" /workspace/releases /workspace/dist /workspace/src-tauri/target || true
  '
else
  echo "--> [1-4/6] Linux & Windows desktop bundles already present in ./releases/, skipping..."
fi

if command -v flatpak >/dev/null 2>&1 && [ -f src-tauri/target/release/snotes ]; then
  if [ ! -f "releases/SidewinderNotes_${VERSION}_x86_64.flatpak" ]; then
    echo "--> [5/7] Building Flatpak bundle (SidewinderNotes_${VERSION}_x86_64.flatpak)..."
    rm -rf build-dir flatpak-repo
    mkdir -p build-dir/files/bin build-dir/files/share/icons/hicolor/scalable/apps build-dir/files/share/applications build-dir/files/share/metainfo
    cp src-tauri/target/release/snotes build-dir/files/bin/snotes
    chmod 755 build-dir/files/bin/snotes
    cp logo.svg build-dir/files/share/icons/hicolor/scalable/apps/dev.sidewinderlabs.notes.svg
    cp dev.sidewinderlabs.notes.desktop build-dir/files/share/applications/dev.sidewinderlabs.notes.desktop
    cp dev.sidewinderlabs.notes.metainfo.xml build-dir/files/share/metainfo/dev.sidewinderlabs.notes.metainfo.xml
    printf "[Application]\nname=dev.sidewinderlabs.notes\nruntime=org.gnome.Platform/x86_64/50\nsdk=org.gnome.Sdk/x86_64/50\ncommand=snotes\n" > build-dir/metadata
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
    flatpak build-bundle flatpak-repo "releases/SidewinderNotes_${VERSION}_x86_64.flatpak" dev.sidewinderlabs.notes
    rm -rf build-dir flatpak-repo
  else
    echo "--> [5/7] Flatpak bundle already built, skipping..."
  fi
fi

if [ -f src-tauri/target/release/snotes ] && [ ! -f "releases/SidewinderNotes_${VERSION}_amd64.snap" ]; then
  echo "--> [6/7] Building Snap package (SidewinderNotes_${VERSION}_amd64.snap) via Docker..."
  docker run --rm \
    -v "$PWD:/project" \
    -w /project \
    ghcr.io/canonical/snapcraft:8_core22 \
    pack --destructive-mode
  mv -v sidewindernotes_*.snap "releases/SidewinderNotes_${VERSION}_amd64.snap"
  rm -rf parts stage prime
fi

if [ ! -f "releases/SidewinderNotes_${VERSION}_android.apk" ] || [ ! -f "releases/SidewinderNotes_${VERSION}_android.aab" ]; then
echo "--> [6/6] Building Android APK & AAB (SidewinderNotes_${VERSION}_android.{apk,aab}) via Docker..."
docker run --rm \
  -e VERSION="$VERSION" \
  -v "$PWD:/workspace" \
  -w /workspace \
  ubuntu:24.04 \
  bash -c '
    set -euo pipefail
    export DEBIAN_FRONTEND=noninteractive

    apt-get update -qq
    apt-get install -y -qq --no-install-recommends \
      openjdk-21-jdk-headless \
      nodejs \
      npm \
      wget \
      unzip \
      ca-certificates

    export ANDROID_HOME=/opt/android-sdk
    mkdir -p "$ANDROID_HOME/cmdline-tools"
    wget -q https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip -O /tmp/cmdtools.zip
    unzip -q /tmp/cmdtools.zip -d "$ANDROID_HOME/cmdline-tools"
    mv "$ANDROID_HOME/cmdline-tools/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest"

    yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses >/dev/null 2>&1 || true
    "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" "platform-tools" "platforms;android-36" "build-tools;36.0.0" >/dev/null

    npm install --no-audit --no-fund
    mkdir -p dist
    cp index.html privacy.html app.js styles.css sw.js manifest.json logo.svg dist/

    if [ ! -d android ]; then
      npx cap add android
    else
      npx cap sync android
    fi

    node android-overrides/apply-android-overrides.js

    # Stable release key kept in ./keystore (gitignored). Created once if missing.
    # Back up ./keystore and put the same key in GitHub secrets so local and CI
    # builds can update each other (see android-overrides/README.md).
    mkdir -p /workspace/keystore
    if [ ! -f /workspace/keystore/snotes-release.jks ]; then
      PW=$(od -An -tx1 -N16 /dev/urandom | tr -d " \\n")
      keytool -genkeypair -noprompt -keystore /workspace/keystore/snotes-release.jks \
        -alias snotes -keyalg RSA -keysize 4096 -validity 36500 \
        -storepass "$PW" -keypass "$PW" -dname "CN=SNotes, O=Evan, C=GR"
      printf "SNOTES_KEYSTORE_PASSWORD=%s\nSNOTES_KEY_ALIAS=snotes\nSNOTES_KEY_PASSWORD=%s\n" "$PW" "$PW" > /workspace/keystore/keystore.env
      echo "--> Created NEW release key in ./keystore — back it up now!"
    fi
    set -a; . /workspace/keystore/keystore.env; set +a
    export SNOTES_KEYSTORE_PATH=/workspace/keystore/snotes-release.jks

    cd android
    chmod +x gradlew
    ./gradlew assembleRelease bundleRelease --no-daemon || (sleep 3 && ./gradlew assembleRelease bundleRelease --no-daemon)

    cp -v app/build/outputs/apk/release/app-release.apk "/workspace/releases/SidewinderNotes_${VERSION}_android.apk"
    cp -v app/build/outputs/bundle/release/app-release.aab "/workspace/releases/SidewinderNotes_${VERSION}_android.aab"
    chown -R "'"$(id -u):$(id -g)"'" /workspace/releases /workspace/android /workspace/node_modules /workspace/package-lock.json /workspace/keystore || true
  '
else
  echo "--> [6/6] Android APK already present in ./releases/, skipping..."
fi

echo ""
echo "=========================================="
echo " Build Complete! Artifacts in ./releases:"
ls -lh releases/
echo "=========================================="
