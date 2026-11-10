#!/bin/bash
# Sync the working tree into the dev copy, make sure the dev server is up, screenshot a URL.
# Usage: visual-office/tools/shot.sh <out.png> [query, e.g. "?scene=v2"] [WxH]. Local only, 0 model tokens.
set -e
REPO="$(cd "$(dirname "$0")/../.." && pwd)"; OUT="$1"; Q="${2:-}"; SIZE="${3:-1440,900}"
APP="$REPO/runs/phase3a-lab/app"
up() { [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4173/ 2>/dev/null)" = "200" ]; }
if ! up; then
  (cd "$REPO" && powershell.exe -NoProfile -Command "Start-Process -WindowStyle Hidden powershell -ArgumentList '-NoProfile','-File','.\visual-office\Start-VisualOffice.ps1'")
  for i in $(seq 1 30); do up && break; sleep 1; done
  up || { echo "server did not start"; exit 1; }
fi
cp -r "$REPO/visual-office/src/." "$APP/src/"; cp -r "$REPO/visual-office/public/." "$APP/public/"
cp "$REPO/visual-office/index.html" "$APP/index.html"; sleep 2
"/c/Program Files/Google/Chrome/Application/chrome.exe" --headless=new --use-angle=swiftshader --enable-unsafe-swiftshader \
  --hide-scrollbars --window-size="$SIZE" --virtual-time-budget=6000 --screenshot="$(cygpath -m "$OUT")" "http://127.0.0.1:4173/$Q" 2>&1 | tail -1
