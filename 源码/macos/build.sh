#!/bin/bash
set -euo pipefail

source_dir="$(cd "$(dirname "$0")/.." && pwd)"
output_dir="${1:-$source_dir/../macOS}"
mkdir -p "$output_dir"
output_dir="$(cd "$output_dir" && pwd)"
stage="$(mktemp -d "$output_dir/.build.XXXXXXXX")"
trap 'rm -rf "$stage"' EXIT

app="$stage/Prompt Optimizer.app"
resources="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Helpers" "$resources/assets" "$resources/licenses"
cp "$source_dir/macos/Info.plist" "$app/Contents/"
cp "$source_dir/macos/default-providers.json" "$resources/"
license="$source_dir/LICENSE"
if [[ ! -f "$license" ]]; then
  license="$source_dir/../LICENSE"
fi
cp "$license" "$resources/licenses/PromptOptimizer.txt"
for asset in index.html styles.css app.js profiles.js config-ui.js desktop.js server.cjs optimization.cjs desktop-server.cjs; do
  cp "$source_dir/$asset" "$resources/assets/"
done

node_version=v24.24.0
download_node() {
  local arch="$1" checksum="$2" name archive
  name="node-$node_version-darwin-$arch"
  archive="$stage/$name.tar.gz"
  curl --fail --silent --show-error --location --retry 2 \
    "https://nodejs.org/dist/$node_version/$name.tar.gz" -o "$archive"
  echo "$checksum  $archive" | shasum -a 256 --check --status
  tar -xzf "$archive" -C "$stage" "$name/bin/node" "$name/LICENSE"
}
download_node arm64 a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 &
arm_download=$!
download_node x64 584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 &
intel_download=$!
arm_status=0
intel_status=0
wait "$arm_download" || arm_status=$?
wait "$intel_download" || intel_status=$?
if [[ "$arm_status" != 0 || "$intel_status" != 0 ]]; then
  echo '无法下载或验证内置 Node.js。' >&2
  exit 1
fi
lipo -create "$stage/node-$node_version-darwin-arm64/bin/node" \
  "$stage/node-$node_version-darwin-x64/bin/node" -output "$app/Contents/Helpers/node"
cp "$stage/node-$node_version-darwin-arm64/LICENSE" "$resources/licenses/Node.txt"

sdk="$(xcrun --sdk macosx --show-sdk-path)"
for arch in arm64 x86_64; do
  xcrun swiftc -O -target "$arch-apple-macos13.5" -sdk "$sdk" \
    "$source_dir"/macos/*.swift -o "$stage/PromptOptimizer-$arch"
done
lipo -create "$stage/PromptOptimizer-arm64" "$stage/PromptOptimizer-x86_64" \
  -output "$app/Contents/MacOS/PromptOptimizer"

iconset="$stage/AppIcon.iconset"
mkdir "$iconset"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$source_dir/assets/app.png" \
    --out "$iconset/icon_${size}x${size}.png" >/dev/null
  sips -z "$((size*2))" "$((size*2))" "$source_dir/assets/app.png" \
    --out "$iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$iconset" -o "$resources/AppIcon.icns"
codesign --force --sign - "$app/Contents/Helpers/node"
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"

destination="$output_dir/Prompt Optimizer.app"
if [[ -e "$destination" ]]; then
  if [[ "$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$destination/Contents/Info.plist")" != io.github.mark756-66.promptoptimizer ]]; then
    echo "目标位置已有其他应用：$destination" >&2
    exit 1
  fi
  mv "$destination" "$stage/previous.app"
  if ! mv "$app" "$destination"; then
    mv "$stage/previous.app" "$destination"
    exit 1
  fi
else
  mv "$app" "$destination"
fi
echo "$destination"
