#!/usr/bin/env bash
# 将六个 oh-* 包的源码同步到 HAR 工程并使用 DevEco Hvigor 编译 ArkTS + NAPI .so
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
source "$(dirname "$0")/sync-harmony-sources.sh"
HARMONY="$ROOT/harmony"
VERSION="$(node -p "require('$ROOT/package.json').version")"
DEVECO_HOME="${DEVECO_HOME:-/Applications/DevEco-Studio.app}"
DEVECO_SDK_HOME="${DEVECO_SDK_HOME:-$DEVECO_HOME/Contents/sdk}"
HVIGORW="$DEVECO_HOME/Contents/tools/hvigor/bin/hvigorw"

if [ ! -x "$HVIGORW" ]; then
  echo "ERROR: hvigorw not found at $HVIGORW; set DEVECO_HOME to DevEco Studio.app" >&2
  exit 1
fi
if [ ! -d "$DEVECO_SDK_HOME/default/openharmony" ]; then
  echo "ERROR: OpenHarmony SDK not found at $DEVECO_SDK_HOME; set DEVECO_SDK_HOME" >&2
  exit 1
fi
export DEVECO_SDK_HOME

trap cleanup_harmony_sources EXIT
sync_harmony_sources

(cd "$HARMONY" && "$HVIGORW" --mode module -p module=har@default -p product=default assembleHar --no-daemon)

mkdir -p "$ROOT/dist"
cp "$HARMONY/har/build/default/outputs/default/har.har" "$ROOT/dist/oh-arsenal-$VERSION.har"
cp "$HARMONY/har/build/default/intermediates/stripped_native_libs/default/arm64-v8a/liboharsenal_napi.so" "$ROOT/dist/"
echo "HAR: dist/oh-arsenal-$VERSION.har"
echo "NAPI: dist/liboharsenal_napi.so"
