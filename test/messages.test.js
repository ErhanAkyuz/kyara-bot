import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { alertFor, buildConsoleSnippet, linkInstructions, KYARA_PUSH_TOPICS, nightAlertFor, NIGHT_ENABLED, NIGHT_WARNING } from '../src/messages.js';

const USER = '123456789012345678';

test('alertFor : boosters pleins → ping avec le nombre de boosters', () => {
  const alert = alertFor({ kind: 'boosters', count: 10 }, USER);
  assert.match(alert, new RegExp(`<@${USER}>`));
  assert.match(alert, /\*\*10\*\*/);
  assert.match(alert, /pleins/);
});

test('alertFor sans mention (MP) → pas de <@…>', () => {
  for (const kind of ['boosters', 'test']) {
    const alert = alertFor({ kind, count: 10 }, USER, { mention: false });
    assert.doesNotMatch(alert, /<@/);
    assert.ok(alert.length > 10);
  }
});

test('alertFor : stock boosté à 15 → affiche 15', () => {
  assert.match(alertFor({ kind: 'boosters', count: 15 }, USER), /\*\*15\*\*/);
});

test('alertFor : boosters sans nombre → message quand même', () => {
  const alert = alertFor({ kind: 'boosters' }, USER);
  assert.match(alert, /pleins/);
  assert.doesNotMatch(alert, /undefined|NaN/);
});

test('alertFor : notification de test Kyara (format réel) → confirmation de liaison', () => {
  assert.match(alertFor({ kind: 'test', tag: 'test' }, USER), /relié/);
});

test('alertFor : échanges, messages privés, types inconnus → ignorés', () => {
  assert.equal(alertFor({ kind: 'notification', notification: {} }, USER), null);
  assert.equal(alertFor({ kind: 'dm', from: 'x', text: 'y' }, USER), null);
  assert.equal(alertFor({ kind: 'nouveau-truc' }, USER), null);
  assert.equal(alertFor(null, USER), null);
});

test('le bot ne demande que le sujet « boosters » à Kyara', () => {
  assert.deepEqual(KYARA_PUSH_TOPICS, ['boosters']);
});

const SUB = {
  endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/abc"\'</script>',
  keys: { p256dh: 'BPUBLICKEY', auth: 'AUTHSECRET' },
};

// Exécute la ligne de console dans un faux navigateur et renvoie les appels réseau.
async function runSnippet({ status = 201 } = {}) {
  const calls = [];
  const logs = [];
  const storage = { kyara_token: 'TOKEN-XYZ', kyara_device: 'DEVICE-1' };
  const context = vm.createContext({
    localStorage: { getItem: (k) => storage[k] ?? null },
    fetch: async (url, init) => {
      calls.push({ url, init });
      return { ok: status < 400, status, text: async () => 'refusé', json: async () => ({}) };
    },
    console: { log: (...a) => logs.push(['log', ...a]), error: (...a) => logs.push(['error', ...a]) },
  });
  await vm.runInContext(buildConsoleSnippet(SUB), context);
  return { calls, logs };
}

test('la ligne de console tient sur une seule ligne', () => {
  assert.doesNotMatch(buildConsoleSnippet(SUB), /\n/);
});

test('la ligne de console inscrit l’abonnement auprès de Kyara puis demande un test', async () => {
  const { calls, logs } = await runSnippet();

  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, '/api/me/push');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.authorization, 'Bearer TOKEN-XYZ');
  assert.equal(calls[0].init.headers['x-device-id'], 'DEVICE-1');
  assert.deepEqual(JSON.parse(calls[0].init.body), { subscription: SUB, topics: ['boosters'] });

  assert.equal(calls[1].url, '/api/me/push/test');
  assert.equal(calls[1].init.method, 'POST');
  assert.ok(logs.some(([level, msg]) => level === 'log' && msg.includes('✅')));
});

test('la ligne de console affiche une erreur claire si Kyara refuse', async () => {
  const { calls, logs } = await runSnippet({ status: 401 });
  assert.equal(calls.length, 1);
  assert.ok(logs.some(([level]) => level === 'error'));
});

test('les instructions tiennent dans un message Discord (2000 caractères)', () => {
  const long = { endpoint: `https://updates.push.services.mozilla.com/wpush/v2/${'a'.repeat(400)}`, keys: { p256dh: 'b'.repeat(87), auth: 'c'.repeat(22) } };
  const text = linkInstructions(long);
  assert.ok(text.length <= 2000, `trop long : ${text.length}`);
  assert.ok(text.includes(buildConsoleSnippet(long)));
});

test('la confirmation de liaison prévient que Kyara n’envoie pas l’alerte la nuit', () => {
  assert.match(alertFor({ kind: 'test', tag: 'test' }, USER), /23 h.*9 h/);
});

test('les instructions de liaison préviennent de la règle de nuit', () => {
  assert.match(linkInstructions(SUB), /23 h.*9 h/);
});

test('instructions en mode MP : confirmation en MP et comment passer dans un salon', () => {
  const text = linkInstructions(SUB, { deliverTo: 'dm' });
  assert.match(text, /en MP/);
  assert.match(text, /\/kyara alertes/);
});

test('instructions en mode salon : confirmation dans ce salon', () => {
  assert.match(linkInstructions(SUB, { deliverTo: 'channel' }), /dans ce salon/);
});

test('rappel de nuit : boosters pleins, avec ou sans mention', () => {
  const dm = nightAlertFor(USER, { mention: false });
  assert.match(dm, /pleins/);
  assert.match(dm, /kyara\.games/);
  assert.doesNotMatch(dm, /<@/);
  assert.match(nightAlertFor(USER), new RegExp(`^<@${USER}> `));
});

test('avertissement du rappel de nuit : parle du détecteur de robots et du ban', () => {
  assert.match(NIGHT_WARNING, /2 h/);
  assert.match(NIGHT_WARNING, /robot/);
  assert.match(NIGHT_WARNING, /banni/);
  assert.match(NIGHT_WARNING, /J'ai ouvert mes boosters/);
  assert.ok(NIGHT_WARNING.length < 2000, 'tient dans un message Discord');
});

test('confirmation du rappel de nuit : rappelle le bouton et comment arrêter', () => {
  assert.match(NIGHT_ENABLED, /J'ai ouvert mes boosters/);
  assert.match(NIGHT_ENABLED, /\/kyara nuit etat:Désactiver/);
});
