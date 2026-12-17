// Textes du bot : alertes envoyées sur Discord et ligne à coller dans la console de kyara.games.

export const KYARA_URL = 'https://kyara.games';

/** Seule catégorie de notifications Kyara que le bot demande (pas les échanges, le marché, etc.). */
export const KYARA_PUSH_TOPICS = ['boosters'];

/** Où arrivent les alertes d'une liaison. Les liaisons d'avant l'option MP n'ont pas ce champ : salon. */
export const deliversByDm = (sub) => sub.deliverTo === 'dm';

/** Ajouté devant un message quand l'envoi en MP échoue et qu'on se rabat sur le salon. */
export const DM_BLOCKED_HINT = '(je n\'arrive pas à t\'écrire en MP : autorise les messages privés des membres de ce serveur, ou tape `/kyara alertes destination:Dans ce salon`)';

/**
 * Message Discord à envoyer pour une notification Kyara déchiffrée, ou null s'il faut l'ignorer.
 * Formats vus dans le service worker de Kyara : { kind: 'boosters', count }, { kind: 'notification' }, { kind: 'dm' }…
 * mention : false pour un MP (la notification de MP suffit, pas besoin de @).
 */
export function alertFor(payload, userId, { mention = true } = {}) {
  if (!payload || typeof payload !== 'object') return null;
  const prefix = mention ? `<@${userId}> ` : '';

  switch (payload.kind) {
    case 'boosters': {
      const count = Number(payload.count);
      const stock = Number.isFinite(count) && count > 0 ? `**${count}** boosters t'attendent` : 'ils t\'attendent';
      return `${prefix}🎴 Tes boosters gratuits Kyara sont pleins : ${stock} ! Va les ouvrir 👉 <${KYARA_URL}>`;
    }
    case 'test':
      // Notification de test ({ kind: 'test' }) envoyée par Kyara juste après la liaison.
      return `${prefix}✅ Ton compte Kyara est bien relié ! Je te préviendrai ${mention ? 'ici' : 'en MP'} dès que tes boosters gratuits seront pleins. Seule exception, la nuit : Kyara n'envoie pas cette alerte entre 23 h et 9 h.`;
    default:
      return null; // échanges, messages privés… : on ne s'est pas abonné à ces sujets
  }
}

/** Alerte envoyée par le bot lui-même la nuit, 100 min après « J'ai ouvert mes boosters ». */
export function nightAlertFor(userId, { mention = true } = {}) {
  const prefix = mention ? `<@${userId}> ` : '';
  return `${prefix}🌙 Rappel de nuit : tes boosters gratuits Kyara devraient être pleins (100 min depuis que tu les as ouverts). Va les ouvrir 👉 <${KYARA_URL}>`;
}

/** Montré avant d'activer le rappel de nuit, avec le bouton de confirmation. */
export const NIGHT_WARNING = [
  '⚠️ **Avant d’activer le rappel de nuit**',
  'Kyara n’envoie pas l’alerte entre 23 h et 9 h, et son détecteur de robots surveille les ouvertures de boosters entre 2 h et 7 h, ainsi que les longues suites d’heures sans pause. Un compte signalé est retiré des classements le temps d’une vérification, et il est banni (un jour, plusieurs jours ou définitivement) si l’équipe conclut à un robot.',
  'Le bot ne joue pas à ta place, il te prévient seulement. Mais ouvrir tes boosters toutes les nuits peut faire signaler ton compte : c’est à toi de voir.',
  '',
  '**Comment ça marche** : après avoir ouvert tes boosters, appuie sur **J\'ai ouvert mes boosters** sous ta dernière alerte (ou tape `/kyara ouverts`). Si ton stock est plein entre 23 h et 9 h, c’est moi qui te préviens, 100 min plus tard. Pour arrêter : `/kyara nuit etat:Désactiver`.',
].join('\n');

/** Remplace l'avertissement une fois le rappel de nuit activé. */
export const NIGHT_ENABLED = '🌙 Rappel de nuit activé. Après avoir ouvert tes boosters, appuie sur **J\'ai ouvert mes boosters** sous ta dernière alerte (ou tape `/kyara ouverts`). Si ton stock est plein entre 23 h et 9 h, je te préviens 100 min plus tard. Pour arrêter : `/kyara nuit etat:Désactiver`.';

/**
 * Ligne de code à coller dans la console de kyara.games (connecté à son compte) :
 * elle ajoute l'abonnement du bot aux appareils qui reçoivent l'alerte « boosters pleins »,
 * puis demande à Kyara une notification de test. Le jeton Kyara ne quitte jamais le navigateur.
 */
export function buildConsoleSnippet(subscription) {
  const sub = JSON.stringify({ endpoint: subscription.endpoint, keys: subscription.keys });
  const topics = JSON.stringify(KYARA_PUSH_TOPICS);
  return [
    '(async()=>{',
    "const h={'content-type':'application/json',authorization:'Bearer '+localStorage.getItem('kyara_token')};",
    "const d=localStorage.getItem('kyara_device');if(d)h['x-device-id']=d;",
    `const r=await fetch('/api/me/push',{method:'POST',headers:h,body:JSON.stringify({subscription:${sub},topics:${topics}})});`,
    "if(!r.ok)return console.error('❌ Kyara a refusé ('+r.status+'). Es-tu bien connecté sur kyara.games ?',await r.text());",
    "await fetch('/api/me/push/test',{method:'POST',headers:h});",
    "console.log('✅ C\\'est bon ! Regarde Discord : le bot doit confirmer la liaison.')",
    '})()',
  ].join('');
}

/** Réponse (visible par la personne seule) à /kyara lier. */
export function linkInstructions(subscription, { deliverTo = 'dm' } = {}) {
  const where = deliverTo === 'dm'
    ? 'en MP. Tu préfères un salon ? Tape `/kyara alertes destination:Dans ce salon` dans le salon voulu'
    : 'dans ce salon. Tu préfères en MP ? Tape `/kyara alertes destination:En message privé`';
  return [
    '**Relier ton compte Kyara** (une seule fois, depuis un ordi) :',
    `1. Ouvre <${KYARA_URL}> et connecte-toi à ton compte.`,
    '2. Ouvre la console : touche **F12** (ou **Ctrl+Maj+J**), onglet **Console**.',
    '3. Colle la ligne ci-dessous et appuie sur **Entrée**. Si le navigateur bloque le collage, tape d\'abord `allow pasting` (Chrome) ou `autoriser le collage` (Firefox).',
    '```js',
    buildConsoleSnippet(subscription),
    '```',
    '4. Je te confirme la liaison dans quelques secondes. Ensuite tu peux fermer le navigateur : l\'alerte arrive même PC éteint, sauf la nuit (Kyara ne l\'envoie pas entre 23 h et 9 h).',
    `📬 Tes alertes arrivent ${where}.`,
    '-# Cette ligne ajoute le bot à tes appareils qui reçoivent l\'alerte « boosters pleins ». Ton identifiant Kyara reste dans ton navigateur.',
  ].join('\n');
}
