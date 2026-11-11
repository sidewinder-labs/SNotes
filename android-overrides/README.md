# Android build overrides

`apply-android-overrides.js` runs after `npx cap add/sync android` (both `build-releases.sh`
and the GitHub workflow call it). It copies `MainActivity.java` + `SNotesNativePlugin.java`,
adds the "Share to SNotes" intent filters, wires release signing and copies the icons.

## Release signing (one-time setup)

1. Run `./build-releases.sh` once. It creates `keystore/snotes-release.jks` and
   `keystore/keystore.env` (both gitignored). **Back this folder up** — losing the key means
   future APKs can't update the installed app.
2. Add these GitHub repository secrets so CI signs with the same key:
   - `ANDROID_KEYSTORE_BASE64` = output of `base64 -w0 keystore/snotes-release.jks`
   - `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD` = values from `keystore/keystore.env`
   - `ANDROID_KEY_ALIAS` = `snotes`

## Switching from the old debug-signed APK

The old APK was debug-signed, so Android will refuse to update it with the release-signed one.
**Export a JSON backup (or Push to Google Drive) first**, uninstall the old app, install the new
one, then Import / Pull.
