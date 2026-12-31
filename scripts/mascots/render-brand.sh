#!/usr/bin/env bash
# Run at the repository root with the web dev dependencies and Playwright Chromium installed.
set -euo pipefail
cd "$(dirname "$0")/../.."
work=$(mktemp -d "${TMPDIR:-/tmp}/prodspan-brand-XXXXXXXX")
trap 'rm -rf "$work"' EXIT
g++ -std=c++17 -O3 -fopenmp scripts/mascots/render.cpp -o "$work/renderer"
export OMP_NUM_THREADS=${OMP_NUM_THREADS:-6}

# Thirteen yaw samples, centered at frame 6. The UI draws expressions independently.
"$work/renderer" 10 144 13 3 | ffmpeg -v error -y -f rawvideo -pixel_format rgba \
  -video_size 1872x144 -i pipe:0 -frames:v 1 -c:v libwebp -quality 95 -compression_level 6 "$work/span.webp"
"$work/renderer" 10 1024 1 2 | ffmpeg -v error -y -f rawvideo -pixel_format rgba \
  -video_size 1024x1024 -i pipe:0 -frames:v 1 "$work/hero.png"
node scripts/mascots/brand-assets.mjs "$work"
