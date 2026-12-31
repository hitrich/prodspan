#!/usr/bin/env bash
# Regenerate the helpers with g++, OpenMP and ffmpeg (including libwebp).
set -euo pipefail
cd "$(dirname "$0")/../.."
out=${1:-apps/web/public/helpers}
size=${2:-288}
frames=${3:-13}
mkdir -p "$out"
tool=$(mktemp "${TMPDIR:-/tmp}/render-XXXXXX")
trap 'rm -f "$tool"' EXIT
g++ -std=c++17 -O3 -fopenmp scripts/mascots/render.cpp -o "$tool"
export OMP_NUM_THREADS=${OMP_NUM_THREADS:-6}
names=(orbit bloom pico forge ember wisp scout regent val volt)
for i in "${!names[@]}"; do
  for suffix in "" "-act"; do
    resolution=$size
    if [[ -n $suffix && $size -gt 224 ]]; then resolution=224; fi
    "$tool" "$i" "$resolution" "$frames" 2 ${suffix:+gesture} | ffmpeg -v error -y -f rawvideo -pixel_format rgba \
      -video_size "$((resolution*frames))x$resolution" -i pipe:0 -frames:v 1 -c:v libwebp -quality 95 -compression_level 6 "$out/${names[$i]}$suffix.webp"
    echo "${names[$i]}$suffix"
  done
done
if [[ $out == apps/web/public/helpers ]]; then
  cp apps/web/src/helpers/character.css desktop/assets/
  for member in orbit bloom pico forge scout; do
    cp "$out/$member"{,-act}.webp desktop/assets/
  done
fi
