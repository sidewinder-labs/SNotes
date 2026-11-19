#!/usr/bin/env node
/**
 * Applies SNotes customizations to the generated Capacitor "android/" project.
 * Run from the repo root after `npx cap add android` / `npx cap sync android`.
 * Uses only Node (no Python) so it works in the CI runner and the local Docker build.
 */
const fs = require('fs');
const path = require('path');

const root = process.cwd();
const androidDir = path.join(root, 'android');
const javaDir = path.join(androidDir, 'app/src/main/java/notes/sidewinderlabs/dev');
const manifestPath = path.join(androidDir, 'app/src/main/AndroidManifest.xml');
const gradlePath = path.join(androidDir, 'app/build.gradle');
const variablesPath = path.join(androidDir, 'variables.gradle');
const propsPath = path.join(androidDir, 'gradle.properties');
const wrapperPath = path.join(androidDir, 'gradle/wrapper/gradle-wrapper.properties');
const here = path.join(root, 'android-overrides');

function fail(msg) {
  console.error(`[android-overrides] ${msg}`);
  process.exit(1);
}

if (!fs.existsSync(androidDir)) fail('android/ not found — run `npx cap add android` first.');

// 1. Native code
fs.mkdirSync(javaDir, { recursive: true });
for (const f of ['MainActivity.java', 'SNotesNativePlugin.java']) {
  fs.copyFileSync(path.join(here, f), path.join(javaDir, f));
}

// 2. "Share to SNotes" intent filters on MainActivity
let manifest = fs.readFileSync(manifestPath, 'utf8');
if (!manifest.includes('snotes-share-target')) {
  const filters = `
            <!-- snotes-share-target -->
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/plain" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="image/*" />
            </intent-filter>`;
  const launcherEnd = manifest.indexOf('</intent-filter>');
  if (launcherEnd === -1) fail('Could not find MainActivity intent-filter in AndroidManifest.xml');
  const insertAt = launcherEnd + '</intent-filter>'.length;
  manifest = manifest.slice(0, insertAt) + filters + manifest.slice(insertAt);
  fs.writeFileSync(manifestPath, manifest);
}

// 3. Version + release signing (key comes from environment, never from the repo)
// Version comes from package.json: "2.1.0" -> versionName "2.1.0", versionCode 20100.
// versionCode must grow with every release, or Android/Play refuse the update.
const pkgVersion = String(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version || '0.0.0');
const [maj, min, pat] = pkgVersion.split(/[.-]/).map(n => parseInt(n, 10) || 0);
const versionCode = maj * 10000 + min * 100 + pat;
let gradle = fs.readFileSync(gradlePath, 'utf8');
gradle = gradle
  .replace(/versionCode \d+/g, `versionCode ${versionCode}`)
  .replace(/versionName "[^"]*"/g, `versionName "${pkgVersion}"`);
if (!gradle.includes('snotesRelease')) {
  gradle += `

// --- SNotes release signing (added by android-overrides/apply-android-overrides.js) ---
// A stable key lets new APKs install as updates. A debug key changes per machine,
// which forces an uninstall and wipes the notes stored on the device.
if (System.getenv("SNOTES_KEYSTORE_PATH")) {
    android {
        signingConfigs {
            snotesRelease {
                storeFile file(System.getenv("SNOTES_KEYSTORE_PATH"))
                storePassword System.getenv("SNOTES_KEYSTORE_PASSWORD")
                keyAlias System.getenv("SNOTES_KEY_ALIAS")
                keyPassword System.getenv("SNOTES_KEY_PASSWORD")
            }
        }
        buildTypes {
            release {
                signingConfig signingConfigs.snotesRelease
                minifyEnabled false
            }
        }
    }
}
`;
}
fs.writeFileSync(gradlePath, gradle);

// 4. API levels (minSdk 24 for Play automatic protection, targetSdk 36 for Play Store) + Gradle wrapper tweaks
if (fs.existsSync(variablesPath)) {
  const vars = fs.readFileSync(variablesPath, 'utf8')
    .replace(/minSdkVersion\s*=\s*\d+/g, 'minSdkVersion = 24')
    .replace(/compileSdkVersion\s*=\s*\d+/g, 'compileSdkVersion = 36')
    .replace(/targetSdkVersion\s*=\s*\d+/g, 'targetSdkVersion = 36');
  fs.writeFileSync(variablesPath, vars);
}
if (fs.existsSync(propsPath)) {
  let props = fs.readFileSync(propsPath, 'utf8');
  if (!props.includes('suppressUnsupportedCompileSdk')) {
    props += '\nandroid.suppressUnsupportedCompileSdk=36\n';
    fs.writeFileSync(propsPath, props);
  } else {
    props = props.replace(/android\.suppressUnsupportedCompileSdk=\d+/g, 'android.suppressUnsupportedCompileSdk=36');
    fs.writeFileSync(propsPath, props);
  }
}
if (fs.existsSync(wrapperPath)) {
  const w = fs.readFileSync(wrapperPath, 'utf8')
    .replace('gradle-8.2.1-all.zip', 'gradle-8.2.1-bin.zip')
    .replace('networkTimeout=10000', 'networkTimeout=120000');
  fs.writeFileSync(wrapperPath, w);
}

// 5. App icons
const iconSrc = path.join(root, 'src-tauri/icons/android');
const resDir = path.join(androidDir, 'app/src/main/res');
if (fs.existsSync(iconSrc)) {
  for (const entry of fs.readdirSync(iconSrc)) {
    const from = path.join(iconSrc, entry);
    if (!fs.statSync(from).isDirectory()) continue;
    const to = path.join(resDir, entry);
    fs.mkdirSync(to, { recursive: true });
    for (const file of fs.readdirSync(from)) fs.copyFileSync(path.join(from, file), path.join(to, file));
  }
}

console.log(`[android-overrides] applied: native bridge, share target, release signing, icons (version ${pkgVersion}, code ${versionCode})`);
