#!/usr/bin/env bash
# 将六个 oh-* 包的 src 同步到 HAR 工程（保持内部相对导入路径不变）
HARMONY_PACKAGES=(oh-inject oh-state oh-bridge oh-persist oh-core oh-devtools)
HARMONY_ETS="$ROOT/harmony/har/src/main/ets"

cleanup_harmony_sources() {
  for pkg in "${HARMONY_PACKAGES[@]}"; do
    rm -rf "$HARMONY_ETS/$pkg"
  done
}

sync_harmony_sources() {
  for pkg in "${HARMONY_PACKAGES[@]}"; do
    rm -rf "$HARMONY_ETS/$pkg"
    mkdir -p "$HARMONY_ETS/$pkg"
    cp -R "$ROOT/$pkg/src" "$HARMONY_ETS/$pkg/"
  done
}
