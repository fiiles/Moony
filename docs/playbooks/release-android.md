# Playbook: Build the Android app for Google Play

How the Play bundle of the phone app (`com.moonyfinance.mobile`) is made and checked, what the
version code is, what the Play Console asks and what the app's answers rest on. The desktop release
is `release.md`, the iPhone's is `release-ios.md`.

The bundle is made by hand with `scripts/android-store-build.sh`, or by the `Android bundle`
workflow, which runs the same script. Nothing uploads by itself.

What `release-ios.md` says about device sync, Moony cloud and review notes holds here too: the same
release flags, no purchase and no voucher on the phone (`src/mobile/no-voucher.test.ts`).

## One-time setup (the owner)

1. **A developer account.** Google asks an *organization* account (with a D-U-N-S number) of apps that
   offer financial products and services, and its financial services policy counts the management of
   money and cryptocurrencies among them. A *personal* account made after 13 November 2023 also has to
   run a closed test with at least 12 testers for 14 days in a row before it may ask for production.
   Read both rules again before registering.
2. **The app record** in the Play Console: `com.moonyfinance.mobile`, free, "App". A package name
   cannot be changed or reused after the first upload.
3. **The upload key.** Play App Signing keeps the key the app is signed with; Moony signs its uploads
   with a key of its own:

   ```bash
   keytool -genkeypair -v -keystore ~/.android/moony-upload.jks -keyalg RSA -keysize 4096 -validity 10000 -alias upload
   ```

   Keep the `.jks` and both passwords in the password manager. A lost upload key can be reset through
   Play support; a leaked one must be.
4. **Where the build finds it.** Create `src-tauri/gen/android/keystore.properties` (git-ignored):

   ```properties
   storeFile=/Users/you/.android/moony-upload.jks
   storePassword=…
   keyAlias=upload
   keyPassword=…
   ```

   For the workflow, the repository secrets `ANDROID_KEYSTORE_BASE64` (`base64 -i moony-upload.jks`),
   `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`.

## The version code

`versionName` is the app version from `src-tauri/tauri.conf.json`. `versionCode` is the number Play
orders builds by: each one can be uploaded once, in any track, and an update needs a higher one.

- `scripts/android-store-build.sh` uses **the UTC minute of the build, `YYDDDHHMM`** (year, day of the
  year, hour, minute: 263511830 for 17 December 2026, 18:30 UTC). It rises by itself and fits under
  Play's limit of 2 100 000 000, which the iPhone's `YYMMDDHHMM` does not.
- `--version-code N` (or `MOONY_ANDROID_VERSION_CODE`) sets one by hand.
- Every other build gets Tauri's own number from the version (1.6.0 is 1006000). A phone with a Play
  build therefore refuses such a package over it (a downgrade); uninstall first, which deletes the data.

## Build

```bash
npm ci
npm run android:bundle                 # signed .aab for Google Play
npm run android:bundle -- --dry-run    # without an upload key: checks the bundle
```

The script builds for `arm64-v8a`, `armeabi-v7a` and `x86_64`, then reads the bundle back and fails
unless it has the right package and version, was built with the right version code, has all three
libraries with 16 KB page alignment, a signature (except in a dry run), no trace of Google services,
telemetry or an advertising ID, and none of the permissions Play asks to justify. The bundle is
`src-tauri/gen/android/app/build/outputs/bundle/universalRelease/app-universal-release.aab`.

A release build goes through R8, a debug build does not, so **try the release build on a phone or an
emulator before every upload**. What can break only there is whatever is reached by name: unlocking by
fingerprint, notifications, the QR scanner, picking files, prices over HTTPS. Without a Play install,
make an installable package from the bundle or build one directly:

```bash
npm run android:build -- --apk --target aarch64 --ci
```

It is unsigned without the upload key; `apksigner sign --ks ~/.android/debug.keystore` (password
`android`) makes it installable on an emulator.

## Upload

Play Console → Testing → Internal testing → Create release → upload the `.aab`. Install from there on
a real phone first, then promote the same build to the closed test and to production. Release notes
take at most 500 characters per language.

## Play Console forms, and what the answers rest on

| Form | Answer | Why it is true |
|---|---|---|
| Privacy policy | `https://moonyfinance.com/privacy/`, also in the app (Settings, last group) | `src/lib/app-links.ts` |
| Data safety | No data collected, no data shared | No telemetry and no server of ours. What sync sends is end-to-end encrypted, which Google's definition leaves out, and goes to the person's own server. Price lookups send Yahoo Finance a ticker and nothing about the person (`PRIVACY.md`). Change the answer before a phone build can create or use a Moony cloud account |
| Ads | None | |
| App access | "All functionality is available without special access"; say in the notes that the sample profile opens with one tap | First-run screen |
| Content rating | Utility; no to every question | |
| Target audience | 18 and over | |
| Financial features | The declaration is mandatory for every app. The app follows accounts and investments the person enters; it executes no trades, moves no money, gives no advice and lends nothing | |
| Government, health, news | No | |

Permissions in the bundle: internet, local network (Android 17, a sync server at home), camera
(documents and QR codes), notifications, biometrics (also the older fingerprint permission), restart
(reminders come back), vibration, wake lock. None of
them needs a declaration. `src/mobile/play-readiness.test.ts` fails when the project's own list
changes, the script when a library adds one of the sensitive ones.

## What in the project exists because of Play

- **No ML Kit.** The upstream barcode scanner reads codes with Google's ML Kit, which reports device
  information and usage to Google. `src-tauri/vendor/tauri-plugin-barcode-scanner` reads them with
  ZXing instead (`MOONY-PATCH.md` there).
- **The camera is optional** (`uses-feature … required="false"`), so tablets and Chromebooks without
  one are offered the app.
- **Old WebViews.** Android updates the component that draws the page apart from the system.
  `WebViewSupport.kt` explains what to update when it is too old to run the app, and hands the page the
  system bars and the keyboard where the component does not.

## Every release

1. Bump the version with the desktop (`release.md`) or as that playbook says for the phone alone.
2. `npm run android:bundle`, then the release build on an emulator or a phone (above).
3. Check the target API level: every August Play raises the lowest one it takes for updates.
4. Upload, internal testing, production. Keep the bundle's `mapping.txt` (it is inside the bundle, so
   Play shows readable crash reports by itself).
