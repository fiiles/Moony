# Vendored tauri-plugin-barcode-scanner 2.5.3 (patched)

This directory is a copy of the crates.io release `tauri-plugin-barcode-scanner` 2.5.3 (checksum
`b57ad7e6ed3e8927205dade785400d9829b8208f59cfe24324fcb324f61482b2`), wired in through
`[patch.crates-io]` in `src-tauri/Cargo.toml`. Its licenses (`LICENSE_APACHE-2.0`, `LICENSE_MIT`,
`LICENSE.spdx`) apply unchanged. iOS is untouched; every change is in `android/`.

**Why (2026-12-17, the Play Store audit).** Upstream reads codes with Google's ML Kit
(`play-services-mlkit-barcode-scanning`). ML Kit brings Google's log transport
(`com.google.android.datatransport`) into the app and reports device information and usage to Google,
which Moony promises not to do (no telemetry) and which the Play Data safety form would have to
declare. It also needs Google Play services and downloads its model at the first scan.

Changes:

- `build.gradle.kts`: `com.google.zxing:core` (Apache-2.0, plain Java, no network) instead of ML Kit.
- `BarcodeScannerPlugin.kt`: the camera's brightness plane is decoded by ZXing on its own thread,
  every other frame inverted (a light code on a dark background). The first code found ends the scan.
- A scan that can never read anything is rejected: no camera on the device, the camera service
  failing, no camera in the asked direction. Upstream left the promise pending.
- Each scan has a number: a camera that finishes starting after its scan was cancelled stays off,
  a frame read after its scan ended answers nothing, and the preview views go even when the camera
  never started.
- Unlike ML Kit, ZXing reads the frame as the sensor gives it: `bounds` are in the sensor's
  unrotated coordinates, and a 1D barcode held level in portrait is not read. Moony asks only for
  QR codes and does not use `bounds`.
- `GraphicOverlay.kt`: Kotlin's `check` instead of Play services' `Preconditions`.
- `AndroidManifest.xml`: the camera feature is not required, so Play also offers the app to devices
  without one (the pairing code can be typed).

When upgrading the plugin: copy the new release here and apply the same changes, or drop this
directory and the patch entry if upstream no longer uses ML Kit. `src/mobile/play-readiness.test.ts`
fails when a Google dependency comes back.
