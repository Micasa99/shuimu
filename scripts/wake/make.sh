#!/usr/bin/env bash
# Rebuild the campus film from a common flow field. Keep intermediates out of public/.
set -euo pipefail
cd "$(dirname "$0")/../.."
export LC_ALL=C
palette="${1:-paper}"
case "$palette" in
  paper) name=wake ;;
  dark) name=wake-dark ;;
  *) echo 'Expected paper or dark' >&2; exit 2 ;;
esac
: "${FONTS:?Set FONTS to the directory containing GoogleSansCode-400.ttf}"
test -r "$FONTS/GoogleSansCode-400.ttf"
work=.dev/wake
src=scripts/wake
out=public/campus/img
mkdir -p "$work"
if [[ ! -s "$work/flow.bin" || "$src/wake.cpp" -nt "$work/flow.bin" ]]; then
  clang++ -O3 -std=c++17 -ffast-math "$src/wake.cpp" -o "$work/solve"
  "$work/solve" "$work/flow.tmp"
  mv "$work/flow.tmp" "$work/flow.bin"
fi
clang++ -O3 -std=c++17 -ffast-math -shared -fPIC "$src/tracers.cpp" -o "$work/tracers.dylib"
"${PYTHON:-python3}" "$src/draw.py" "$work/flow.bin" movie "$palette" |
  ffmpeg -hide_banner -nostdin -loglevel error -y -f rawvideo -pixel_format bgr24 -video_size 1920x720 -framerate 24 -i pipe:0 -an \
    -vf 'scale=out_color_matrix=bt709:out_range=limited,format=yuv420p' \
    -color_primaries bt709 -color_trc bt709 -colorspace bt709 \
    -c:v libx264 -preset slow -crf 23 -g 96 -threads 4 -movflags +faststart "$work/$name.mp4"
ffmpeg -hide_banner -nostdin -loglevel error -y -i "$work/$name.mp4" -frames:v 1 -update 1 "$work/$name.png"
cwebp -q 94 -m 5 -quiet -sharp_yuv "$work/$name.png" -o "$work/$name.webp"
"${PYTHON:-python3}" "$src/verify.py" "$work/$name.mp4"
cp "$work/$name.mp4" "$work/$name.webp" "$out/"
