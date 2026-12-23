#!/usr/bin/env bash
# Builds caramel.node (Caramel-2 on MLX, for the voice host) and the mlx.metallib it loads from beside it, into
# .build/out. Apple-silicon Macs only: Xcode's command line tools with the Metal compiler, CMake 3.25+ and Node
# (for its Node-API headers).
set -euo pipefail
cd "$(dirname "$0")"
if [ "$(uname -s)" != Darwin ] || [ "$(uname -m)" != arm64 ]; then
  echo "caramel: Apple-silicon Macs only; nothing to build here" >&2
  mkdir -p .build/out
  exit 0
fi
mkdir -p .build
headers="$(node -p "require('node:path').resolve(process.execPath, '../../include/node')")"
[ -f "$headers/node_api.h" ] || { echo "caramel: node_api.h not found in $headers" >&2; exit 1; }
min="${CARAMEL_MACOS_MIN:-14.0}"
build="${CARAMEL_BUILD_DIR:-.build/cmake}"
out="${CARAMEL_OUT:-.build/out}"
cmake -S . -B "$build" -G "Unix Makefiles" -DCMAKE_BUILD_TYPE=Release -DCMAKE_OSX_DEPLOYMENT_TARGET="$min" \
  -DCMAKE_OSX_ARCHITECTURES=arm64 -DNODE_API_HEADERS="$headers" > "$build.log" 2>&1 || { cat "$build.log"; exit 1; }
cmake --build "$build" --target caramel -j "$(sysctl -n hw.ncpu)"
metallib="$(find "$build" -name mlx.metallib -not -path '*/out/*' | head -n 1)"
[ -n "$metallib" ] || { echo "caramel: mlx.metallib wasn't built" >&2; exit 1; }
mkdir -p "$out"
cp "$build/caramel.node" "$out/caramel.node"
cp "$metallib" "$out/mlx.metallib"
codesign --force --sign - "$out/caramel.node"
ls -l "$out"
