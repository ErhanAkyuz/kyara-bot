#!/usr/bin/env bash
# Installe le bot comme service : il démarre avec le Raspberry et redémarre tout seul en cas de souci.
set -euo pipefail
DIR="$(cd "$(dirname "$0")/.." && pwd)"
NODE="$(command -v node)"
USER_NAME="$(id -un)"

[ -f "$DIR/.env" ] || cp "$DIR/.env.example" "$DIR/.env"
chmod 600 "$DIR/.env"

sudo tee /etc/systemd/system/kyara-bot.service >/dev/null <<UNIT
[Unit]
Description=Bot Discord Kyara (alerte boosters pleins)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$USER_NAME
WorkingDirectory=$DIR
ExecStart=$NODE src/index.js
Restart=always
RestartSec=30

[Install]
WantedBy=multi-user.target
UNIT

sudo systemctl daemon-reload
if grep -Eq '^DISCORD_TOKEN=.+' "$DIR/.env"; then
  sudo systemctl enable --now kyara-bot
  echo "✅ Service installé et démarré. Journal en direct : journalctl -u kyara-bot -f"
else
  sudo systemctl enable kyara-bot
  echo "✅ Service installé. Il démarrera dès que le jeton sera enregistré : bash $DIR/scripts/set-token.sh"
fi
