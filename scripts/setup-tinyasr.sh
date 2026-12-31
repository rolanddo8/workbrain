#!/usr/bin/env bash
# Explicit setup only: downloads upstream source and model weights, never meeting audio.
set -euo pipefail
lang="${1:-en}"
case "$lang" in en) pack=en-ru-uk.tzf.gz;; vi) pack=vi.tzf.gz;; *) echo "Usage: bash scripts/setup-tinyasr.sh [en|vi]" >&2; exit 2;; esac
for command in git cargo rustup curl gzip; do command -v "$command" >/dev/null || { echo "Install approved $command first." >&2; exit 1; }; done
root="$(cd "$(dirname "$0")/.." && pwd)"
out="${DATA_DIR:-$root/data}/models/tinyasr"
mkdir -p "$out"; chmod 700 "$out"
out="$(cd "$out" && pwd)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
git clone --quiet https://github.com/dkaraush/tinyasr.git "$tmp/tinyasr"
git -C "$tmp/tinyasr" checkout --quiet c2e03f26442ab2e4b9e14c3919a85eede2f86d84
rustup target add wasm32-unknown-unknown
(cd "$tmp/tinyasr/web/wasm" && RUSTFLAGS="-C target-feature=+simd128" cargo build --release --target wasm32-unknown-unknown)
wasm="$tmp/tinyasr/web/wasm/target/wasm32-unknown-unknown/release/tinyasr_web.wasm"
test -s "$wasm"
hf=https://huggingface.co/TelegramMessenger/TinyASR/resolve/444b8ff30da9237f4b0e9532bf483d158dde40cb/models
for name in silero_vad.onnx.gz "$pack"; do
  curl --fail --location --retry 2 --proto '=https' "$hf/$name" -o "$tmp/$name"
  gzip -t "$tmp/$name"
done
# Stage all downloads first so a failed network request doesn't replace existing assets.
cp "$wasm" "$out/tinyasr.wasm"
cp "$tmp/silero_vad.onnx.gz" "$tmp/$pack" "$out/"
cp "$tmp/tinyasr/LICENSE" "$out/LICENSE"
echo "Local TinyASR assets installed to $out. Restart WorkBrain if needed and use Record meeting."
