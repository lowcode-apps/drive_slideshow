#!/usr/bin/env bash
# Mac mode. caffeinate keeps the display, the disk and the AirPlay session up
# for as long as the server runs:
#   -d display, -i idle sleep, -m disk, -s system sleep on AC.
set -euo pipefail
cd "$(dirname "$0")/.."
exec caffeinate -dims npx tsx src/node.ts
