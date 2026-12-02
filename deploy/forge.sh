#!/usr/bin/env bash
# One-step update for HoneyBot on a Forge server: pull, install, back up, re-register commands, restart, verify.
# Run it by hand with `npm run update`, or paste it into the Forge site's "Deploy Script" box.
#
# The Supervisor program name (Forge's background process, "daemon-<id>") comes from the DAEMON environment
# variable or from a SUPERVISOR_PROGRAM=daemon-<id> line in .env. Keep zero-downtime deployments OFF.
set -euo pipefail

APP_DIR="${APP_DIR:-/home/forge/honeybot}"
cd "$APP_DIR"

DAEMON="${DAEMON:-$(grep -E '^SUPERVISOR_PROGRAM=' .env 2>/dev/null | head -n1 | cut -d= -f2- | tr -d '"' || true)}"

git pull --ff-only origin main
npm ci --omit=dev
npm run backup
npm run deploy

if [ -z "$DAEMON" ]; then
	echo "No DAEMON or SUPERVISOR_PROGRAM set: restart the bot from Forge's Processes tab."
	exit 0
fi

sudo -S supervisorctl restart "$DAEMON:*"
sleep 8
echo "--- last log lines"
tail -n 5 "/home/forge/.forge/$DAEMON.log" 2>/dev/null || echo "(no log found for $DAEMON)"
