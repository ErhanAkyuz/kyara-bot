# Bot Discord Kyara : alerte « boosters pleins »

Ce bot prévient quelqu'un en message privé, ou dans un salon s'il préfère, quand ses boosters gratuits [Kyara](https://kyara.games) sont pleins (10/10).
Un seul bot, hébergé sur un Raspberry Pi, sert tout le serveur : chacun relie son propre compte Kyara.

## Comment ça marche

Kyara sait déjà envoyer l'alerte « Tes boosters gratuits sont pleins » sous forme de notification, comme sur un téléphone.
Le bot se déclare comme un appareil de plus qui reçoit cette alerte, à la manière d'un navigateur Firefox.

```
Serveur Kyara ──(notification chiffrée)──▶ service de notifications Mozilla ──▶ Raspberry (bot) ──▶ ping Discord
```

- Chacun relie son compte **une seule fois**, depuis un ordi, en collant une ligne dans la console de kyara.games.
- Ensuite, **pas besoin de navigateur ni de PC allumé** : c'est le serveur Kyara qui compte les boosters. Seul le Raspberry doit rester allumé.
- Le bot ne voit jamais l'identifiant Kyara de personne : la ligne de console l'utilise dans le navigateur, sans le transmettre au bot.

## 1. Créer le bot sur Discord (5 min)

1. Va sur <https://discord.com/developers/applications> → **New Application** → nomme-la « Kyara ».
2. Onglet **Bot** → **Reset Token** → copie le jeton. Garde-le secret : il donne le contrôle du bot.
   Aucun « Privileged Gateway Intent » n'est nécessaire.
3. Onglet **General Information** : copie l'**Application ID**.
4. Invite le bot sur ton serveur avec ce lien, en remplaçant `APPLICATION_ID` :

   ```
   https://discord.com/oauth2/authorize?client_id=APPLICATION_ID&scope=bot+applications.commands&permissions=3072
   ```

   (3072 = « Voir les salons » + « Envoyer des messages », rien d'autre.)

## 2. Installer sur le Raspberry Pi

Il faut Node.js 18 ou plus récent. Vérifie avec `node -v`. S'il manque ou s'il est trop vieux :

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
```

Copie l'archive depuis ton PC Windows (PowerShell), en remplaçant l'utilisateur et l'adresse du Raspberry :

```powershell
scp kyara-bot.tar.gz utilisateur@raspberrypi.local:~
```

Puis, sur le Raspberry :

```bash
tar -xzf kyara-bot.tar.gz && cd kyara-bot
npm install --omit=dev
npm run check                         # doit finir par ✅ Tout fonctionne
bash scripts/install-service.sh       # lance le bot à chaque démarrage du Raspberry
bash scripts/set-token.sh             # demande le jeton Discord (sans l'afficher) et démarre le bot
```

Le journal du bot : `journalctl -u kyara-bot -f`.
Après une mise à jour des fichiers : `sudo systemctl restart kyara-bot`.

## 3. Utilisation sur Discord

| Commande | Effet |
|---|---|
| `/kyara lier` | À taper dans n'importe quel salon du serveur. Le bot te répond, à toi seul, avec la ligne à coller dans la console de kyara.games. Les alertes arrivent ensuite **en message privé**, en commençant par la confirmation de liaison. |
| `/kyara alertes destination:En message privé` | Alertes en MP : personne d'autre ne les voit. Le bot t'envoie tout de suite un MP pour vérifier que ça passe. |
| `/kyara alertes destination:Dans ce salon` | Alertes dans le salon où tu tapes la commande, avec une mention. |
| `/kyara statut` | Dit si tu es relié, où arrivent tes alertes, et la date de la dernière. |
| `/kyara delier` | Arrête les alertes. |

En mode MP, si tes messages privés sont fermés, le bot te prévient dans le dernier salon où tu as tapé une commande `/kyara`, et t'explique comment les ouvrir.
Les liaisons créées avant l'option MP restent dans leur salon : `/kyara alertes` permet de passer en MP.

## Bon à savoir

- L'alerte part quand le stock est **plein** : 10 en temps normal, **15 pendant les événements « boostés »** de Kyara.
- **Pas d'alerte la nuit** : Kyara n'envoie jamais l'alerte « boosters pleins » entre 23 h et 9 h. C'est indiqué dans ses propres réglages de notifications et ça ne se désactive pas. La notification de test, elle, arrive à toute heure.
- **Doublons du matin** : vers 9 h, Kyara envoie souvent 3 à 5 fois l'alerte à la même personne en moins d'une minute. Le bot n'en garde qu'une : une alerte qui arrive moins de 5 minutes après la précédente est ignorée (et notée dans le journal).
- Kyara n'envoie peut-être pas l'alerte si tu es sur le site au même moment.
- Si le Raspberry était éteint, les alertes en attente arrivent à son redémarrage, si Kyara les a gardées assez longtemps.
- Ça repose sur le service de notifications de Mozilla et sur le format des notifications de Kyara. Si l'un des deux change, il faudra adapter le bot. `npm run check` dit si la partie Mozilla fonctionne.
- `data/state.json` contient les clés de chaque liaison, et `.env` le jeton du bot : ne partage ni l'un ni l'autre.

## Développement

```bash
npm test          # tests unitaires (déchiffrement, messages, liaisons, stockage)
npm run check     # test réel de réception d'une notification via Mozilla
```

| Fichier | Rôle |
|---|---|
| `src/index.js` | Démarrage : bot Discord et commandes `/kyara` |
| `src/relay.js` | Lier, délier, choisir MP ou salon, transformer une notification Kyara en message |
| `src/deliver.js` | Envoi en MP ou dans le salon, avec repli sur l'autre si besoin |
| `src/autopush.js` | Connexion au service de notifications de Mozilla |
| `src/crypto.js` | Clés et déchiffrement des notifications (RFC 8291) |
| `src/messages.js` | Textes des alertes et ligne de console |
| `src/store.js` | Sauvegarde des liaisons dans `data/state.json` |
