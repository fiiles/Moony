#!/bin/bash
# Builds the Android App Bundle for Google Play and checks the result. It does not upload anything.
# The one-time setup, the upload and the Play Console forms are in docs/playbooks/release-android.md.
#
#   scripts/android-store-build.sh                     signed .aab for Google Play
#   scripts/android-store-build.sh --dry-run           the same without an upload key, to check the bundle
#   scripts/android-store-build.sh --version-code 42   a version code of your own (digits only)
set -euo pipefail

usage() {
  sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'
}

dry_run=false
version_code="${MOONY_ANDROID_VERSION_CODE:-}"
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) dry_run=true ;;
    --version-code)
      [ $# -ge 2 ] || { usage >&2; exit 2; }
      version_code="$2"
      shift
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      usage >&2
      exit 2
      ;;
  esac
  shift
done

cd "$(dirname "$0")/.."
# It reads variables that may be unset
set +u
. scripts/android-env.sh
set -u

android="src-tauri/gen/android"
aab="$android/app/build/outputs/bundle/universalRelease/app-universal-release.aab"

fail() {
  echo "android-store-build: $*" >&2
  exit 1
}

# The version code: Play takes each number once, for every track, and a later upload needs a higher
# one. The default is the UTC minute of the build (year, day of the year, hour, minute: 263511830),
# which rises by itself and needs nothing remembered or committed. Play's highest is 2100000000, so
# the iPhone's YYMMDDHHMM does not fit.
[ -n "$version_code" ] || version_code="$(date -u +%y%j%H%M)"
case "$version_code" in
  *[!0-9]* | 0* | "") fail "the version code must be a whole number without a leading zero, got '$version_code'" ;;
esac
[ "${#version_code}" -le 10 ] && [ "$version_code" -le 2100000000 ] || fail "Play takes version codes up to 2100000000, got $version_code"

if ! $dry_run && [ -z "${MOONY_ANDROID_KEYSTORE_PATH:-}" ] && [ ! -f "$android/keystore.properties" ]; then
  fail "no upload key: create $android/keystore.properties (docs/playbooks/release-android.md) or use --dry-run"
fi

readelf="$NDK_HOME/toolchains/llvm/prebuilt/$ndk_host/bin/llvm-readelf"
[ -x "$readelf" ] || fail "no llvm-readelf at $readelf"
jarsigner="${JAVA_HOME:+$JAVA_HOME/bin/}jarsigner"
command -v "$jarsigner" >/dev/null || fail "no jarsigner: set JAVA_HOME"

version="$(node -p "require('./package.json').version")"
rm -f "$aab"

echo "android-store-build: Moony $version ($version_code)$($dry_run && echo ', dry run' || true)"
# 64-bit and 32-bit ARM phones, and x86_64 (Chromebooks, emulators). No 32-bit x86: no phone has it.
npm run tauri -- android build --aab --ci \
  --target aarch64 --target armv7 --target x86_64 \
  --config "{\"bundle\":{\"android\":{\"versionCode\":$version_code}}}"

[ -f "$aab" ] || fail "the build left no $aab"

# What is in the bundle, read back from it
unpacked="$(mktemp -d)"
trap 'rm -rf "$unpacked"' EXIT
unzip -q "$aab" -d "$unpacked"
# The bundle's manifest is a protobuf; its strings are plain
manifest="$(strings -n 4 "$unpacked/base/manifest/AndroidManifest.xml")"
has() {
  grep -qF -- "$1" <<<"$manifest"
}
has com.moonyfinance.mobile || fail "the bundle is not com.moonyfinance.mobile"
has "$version" || fail "the version name in the bundle is not $version"
# The protobuf keeps the version code as a number, not a string: the check is what Gradle built it with
grep -qx "tauri.android.versionCode=$version_code" "$android/app/tauri.properties" ||
  fail "the build did not use the version code $version_code"

# No telemetry, no ads, no Google Play services (src-tauri/vendor/tauri-plugin-barcode-scanner/MOONY-PATCH.md)
for name in com.google.android.datatransport com.google.mlkit com.google.firebase com.google.android.gms AD_ID; do
  ! has "$name" || fail "the bundle's manifest names $name: a dependency brought Google's services in"
done
# Permissions Play would ask to justify, and Moony does not need
for name in READ_MEDIA_ READ_EXTERNAL_STORAGE WRITE_EXTERNAL_STORAGE MANAGE_EXTERNAL_STORAGE EXACT_ALARM ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION QUERY_ALL_PACKAGES; do
  ! has "$name" || fail "the bundle asks for $name"
done

# 16 KB memory pages: every loadable segment of the 64-bit libraries is aligned to at least 0x4000
for abi in arm64-v8a x86_64; do
  [ -f "$unpacked/base/lib/$abi/libmoony_lib.so" ] || fail "no library for $abi"
  for lib in "$unpacked/base/lib/$abi"/*.so; do
    for align in $("$readelf" -lW "$lib" | awk '$1 == "LOAD" { print $NF }'); do
      [ $((align)) -ge 16384 ] || fail "$abi/$(basename "$lib") is aligned to $align, not to 16 KB pages"
    done
  done
done
[ -f "$unpacked/base/lib/armeabi-v7a/libmoony_lib.so" ] || fail "no library for armeabi-v7a"

signed=true
"$jarsigner" -verify "$aab" 2>/dev/null | grep -q '^jar verified' || signed=false
$dry_run || $signed || fail "the bundle is not signed; Play refuses it"

echo
echo "android-store-build: $aab"
echo "  Moony $version ($version_code), $(du -h "$aab" | cut -f1 | tr -d ' '), arm64-v8a armeabi-v7a x86_64, 16 KB pages, no Google services"
if $signed; then
  echo "  Signed. Upload it yourself in the Play Console (docs/playbooks/release-android.md, \"Upload\")."
else
  echo "  Unsigned dry run: this bundle cannot be uploaded."
fi
