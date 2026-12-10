#!/usr/bin/env bash
# Enregistre le jeton du bot Discord dans .env (sans l'afficher), puis démarre ou redémarre le bot.
set -euo pipefail
DIR="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="$DIR/.env"
[ -f "$ENV_FILE" ] || cp "$DIR/.env.example" "$ENV_FILE"

read -rsp "Colle le jeton du bot Discord puis appuie sur Entrée (il ne s'affiche pas) : " TOKEN
echo
TOKEN="$(printf '%s' "$TOKEN" | tr -d '[:space:]')"
if [ -z "$TOKEN" ]; then
  echo "❌ Jeton vide, rien n'a changé."
  exit 1
fi

# Remplace la ligne DISCORD_TOKEN= (ou l'ajoute), sans passer le jeton en argument de commande.
TMP="$(mktemp)"
T="$TOKEN" awk '/^DISCORD_TOKEN=/ { print "DISCORD_TOKEN=" ENVIRON["T"]; done = 1; next }
                { print }
                END { if (!done) print "DISCORD_TOKEN=" ENVIRON["T"] }' "$ENV_FILE" > "$TMP"
mv "$TMP" "$ENV_FILE"
chmod 600 "$ENV_FILE"
echo "✔ Jeton enregistré dans $ENV_FILE"

if [ -f /etc/systemd/system/kyara-bot.service ]; then
  sudo systemctl restart kyara-bot
  echo "… Démarrage du bot"
  sleep 10
  sudo journalctl -u kyara-bot -n 6 --no-pager -o cat
else
  echo "Lance maintenant : bash $DIR/scripts/install-service.sh"
fi
