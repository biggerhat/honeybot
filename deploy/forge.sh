#!/usr/bin/env bash
# Forge deploy script for HoneyBot. Paste the contents into the site's "Deploy Script" box, or run it by hand.
# Keep zero-downtime deployments OFF: the database lives outside the checkout, but a bot has no traffic to protect.
# Set DAEMON to the Supervisor program name of the bot's background process (Processes tab): daemon-<id>, for example daemon-123456.
set -euo pipefail

APP_DIR="${APP_DIR:-/home/forge/honeybot}"
DAEMON="${DAEMON:-}"

cd "$APP_DIR"
git pull --ff-only origin main
npm ci --omit=dev
npm run deploy

if [ -n "$DAEMON" ]; then
	sudo -S supervisorctl restart "$DAEMON:*"
else
	echo "DAEMON is not set: restart the bot from Forge's Processes tab."
fi
