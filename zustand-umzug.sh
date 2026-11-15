#!/bin/sh
# Moves this Fleet's state out of its checkout into its own folder (server/zustand-umzug.ts says how and what).
#   ./zustand-umzug.sh            list: every entry git shows ignored, its kind, and whether it moves
#   ./zustand-umzug.sh --move     move the state entries; refused while a Fleet server holds them
# It stops nothing by itself: stop the watchdog and the server first, start them again after.
cd "$(dirname "$0")" || exit 2
exec bun server/zustand-umzug.ts "$@"
