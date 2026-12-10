// Diagnostic : vérifie que la machine reçoit bien des notifications Web Push.
// Crée un abonnement temporaire, s'envoie une notification chiffrée, la déchiffre, puis supprime l'abonnement.
// Usage : npm run check
import { generateVAPIDKeys, sendNotification } from 'web-push';
import { AutopushClient } from '../src/autopush.js';
import { createSubscriptionKeys, decryptPush } from '../src/crypto.js';

const TIMEOUT_MS = 30_000;
const client = new AutopushClient();
client.on('log', (m) => console.log(m));

const fail = (msg) => { console.error(`❌ ${msg}`); client.stop(); process.exit(1); };
const timer = setTimeout(() => fail('Aucune notification reçue au bout de 30 s'), TIMEOUT_MS);

client.once('ready', async () => {
  console.log('✔ Connecté au service de notifications');
  try {
    const keys = createSubscriptionKeys();
    const { channelID, endpoint } = await client.register();
    console.log(`✔ Abonnement créé (${new URL(endpoint).host})`);

    const expected = JSON.stringify({ kind: 'boosters', count: 10, check: Date.now() });
    client.once('notification', async (n) => {
      try {
        const clear = decryptPush(n.data, keys).toString('utf8');
        client.ack(n.channelID, n.version);
        if (n.channelID !== channelID || clear !== expected) fail(`Contenu inattendu : ${clear}`);
        console.log(`✔ Notification reçue et déchiffrée : ${clear}`);
        await client.unregister(channelID);
        console.log('✔ Abonnement temporaire supprimé');
        clearTimeout(timer);
        client.stop();
        console.log('✅ Tout fonctionne : cette machine peut recevoir les alertes Kyara.');
      } catch (err) {
        fail(err.message);
      }
    });

    console.log('… Envoi d’une notification de test');
    const vapid = generateVAPIDKeys();
    await sendNotification(
      { endpoint, keys: { p256dh: keys.publicKey, auth: keys.auth } },
      expected,
      { TTL: 60, vapidDetails: { subject: 'https://kyara.games', publicKey: vapid.publicKey, privateKey: vapid.privateKey } },
    );
  } catch (err) {
    fail(err.message);
  }
});

client.start();
