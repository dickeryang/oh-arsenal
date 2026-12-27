#!/usr/bin/env bash
# 构建供华为 AGC 云测使用的宿主应用包（HAP + APP，未签名，提交前需配置 Release 签名）
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
source "$(dirname "$0")/sync-harmony-sources.sh"
HARMONY="$ROOT/harmony"
VERSION="$(node -p "require('$ROOT/package.json').version")"
DEVECO_HOME="${DEVECO_HOME:-/Applications/DevEco-Studio.app}"
DEVECO_SDK_HOME="${DEVECO_SDK_HOME:-$DEVECO_HOME/Contents/sdk}"
HVIGORW="$DEVECO_HOME/Contents/tools/hvigor/bin/hvigorw"
OHPM="$DEVECO_HOME/Contents/tools/ohpm/bin/ohpm"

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

if [ ! -e "$HARMONY/entry/oh_modules/@oh-arsenal/core" ]; then
  (cd "$HARMONY" && "$OHPM" install --all)
fi
(cd "$HARMONY" && "$HVIGORW" -p product=default assembleApp --no-daemon)

mkdir -p "$ROOT/dist"
cp "$HARMONY/entry/build/default/outputs/default/entry-default-unsigned.hap" "$ROOT/dist/oh-arsenal-testhost-$VERSION-unsigned.hap"
cp "$HARMONY/build/outputs/default/harmony-default-unsigned.app" "$ROOT/dist/oh-arsenal-testhost-$VERSION-unsigned.app"
echo "HAP: dist/oh-arsenal-testhost-$VERSION-unsigned.hap"
echo "APP: dist/oh-arsenal-testhost-$VERSION-unsigned.app"
echo "下一步：在 DevEco Studio 打开 harmony/，配置 AGC Release 签名后执行 Build > Upload Product 提交云测"
