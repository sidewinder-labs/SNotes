#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
mkdir -p releases dist
cp index.html app.js styles.css sw.js manifest.json logo.svg dist/

echo "=========================================="
echo " Building SNotes Installers via Docker"
echo " Output folder: ./releases/"
echo "=========================================="

if [ ! -f releases/SNotes_1.2.0_amd64.AppImage ] || [ ! -f releases/SNotes_1.2.0_x64-setup.exe ]; then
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
    if [ ! -f /workspace/releases/SNotes_1.2.0_amd64.AppImage ] || [ ! -f /workspace/releases/SNotes_1.2.0_amd64.deb ]; then
      rm -rf src-tauri/target/release/bundle
      cargo tauri build --bundles deb,appimage || cargo tauri build --bundles deb
      mkdir -p /workspace/releases
      find src-tauri/target/release/bundle -type f \( -name "*1.2.0*.AppImage" -o -name "*1.2.0*.deb" -o -name "*1.2.0*.rpm" \) -exec cp -v {} /workspace/releases/ \; || true
    fi

    echo "--> [4/4] Building Windows NSIS Installer (.exe)..."
    if [ ! -f /workspace/releases/SNotes_1.2.0_x64-setup.exe ]; then
      rm -rf src-tauri/target/x86_64-pc-windows-msvc/release/bundle
      cargo tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc || \
      (sleep 3 && cargo tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc)
      find src-tauri/target/x86_64-pc-windows-msvc/release/bundle -type f \( -name "*1.2.0*.exe" -o -name "*1.2.0*.msi" \) -exec cp -v {} /workspace/releases/ \; || true
    fi

    chown -R "'"$(id -u):$(id -g)"'" /workspace/releases /workspace/dist /workspace/src-tauri/target || true
  '
else
  echo "--> [1-4/6] Linux & Windows desktop bundles already present in ./releases/, skipping..."
fi

if command -v flatpak >/dev/null 2>&1 && [ -f src-tauri/target/release/snotes ]; then
  if [ ! -f releases/SNotes_1.2.0_x86_64.flatpak ]; then
    echo "--> [5/6] Building Flatpak bundle (SNotes_1.2.0_x86_64.flatpak)..."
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
    flatpak build-bundle flatpak-repo releases/SNotes_1.2.0_x86_64.flatpak com.flownotes.app
    rm -rf build-dir flatpak-repo
  else
    echo "--> [5/6] Flatpak bundle already built, skipping..."
  fi
fi

if [ ! -f releases/SNotes_1.2.0_android.apk ]; then
echo "--> [6/6] Building Android APK (SNotes_1.2.0_android.apk) via Docker..."
docker run --rm \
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
    "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" "platform-tools" "platforms;android-34" "build-tools;34.0.0" >/dev/null

    npm install --no-audit --no-fund
    mkdir -p dist
    cp index.html app.js styles.css sw.js manifest.json logo.svg dist/

    if [ ! -d android ]; then
      npx cap add android
    else
      npx cap sync android
    fi

    cat << '\''EOF'\'' > android/app/src/main/java/com/flownotes/app/MainActivity.java
package com.flownotes.app;

import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import java.io.File;

public class MainActivity extends BridgeActivity {
    private static void deleteDir(File dir) {
        if (dir == null || !dir.exists()) return;
        File[] children = dir.listFiles();
        if (children != null) {
            for (File child : children) {
                if (child.isDirectory()) deleteDir(child);
                else child.delete();
            }
        }
        dir.delete();
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        try {
            File dataDir = getApplicationInfo().dataDir != null
                ? new File(getApplicationInfo().dataDir)
                : getFilesDir().getParentFile();
            if (dataDir != null) {
                File webviewDir = new File(dataDir, "app_webview");
                String[] staleDirs = new String[] {
                    "Service Worker", "CacheStorage", "Cache", "Code Cache", "GPUCache",
                    "Default/Service Worker", "Default/CacheStorage", "Default/Cache", "Default/Code Cache", "Default/GPUCache"
                };
                for (String rel : staleDirs) deleteDir(new File(webviewDir, rel));
            }
            deleteDir(getCacheDir());
        } catch (Exception ignored) {}
        super.onCreate(savedInstanceState);
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                WebView webView = getBridge().getWebView();
                webView.clearCache(true);
                webView.getSettings().setCacheMode(WebSettings.LOAD_NO_CACHE);
            }
        } catch (Exception ignored) {}
    }
}
EOF

    sed -i "s/versionCode [0-9]\+/versionCode 3/g; s/versionName \"[^\"]*\"/versionName \"1.2.0\"/g" android/app/build.gradle || true
    sed -i "s/gradle-8.2.1-all.zip/gradle-8.2.1-bin.zip/g; s/networkTimeout=10000/networkTimeout=120000/g" android/gradle/wrapper/gradle-wrapper.properties || true

    # Copy custom app icons from src-tauri/icons/android into the Capacitor Android res folder
    cp -rf src-tauri/icons/android/mipmap-* android/app/src/main/res/ 2>/dev/null || true
    cp -rf src-tauri/icons/android/values/* android/app/src/main/res/values/ 2>/dev/null || true

    cd android
    chmod +x gradlew
    ./gradlew assembleDebug --no-daemon || (sleep 3 && ./gradlew assembleDebug --no-daemon)

    cp -v app/build/outputs/apk/debug/app-debug.apk /workspace/releases/SNotes_1.2.0_android.apk
    chown -R "'"$(id -u):$(id -g)"'" /workspace/releases /workspace/android /workspace/node_modules /workspace/package-lock.json || true
  '
else
  echo "--> [6/6] Android APK already present in ./releases/, skipping..."
fi

echo ""
echo "=========================================="
echo " Build Complete! Artifacts in ./releases:"
ls -lh releases/
echo "=========================================="
