import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { encrypt } from 'web-push';
import { Relay } from '../src/relay.js';
import { Store } from '../src/store.js';
import { ACK } from '../src/autopush.js';

// Faux client de notifications : enregistre les appels.
function fakePush() {
  let n = 0;
  return {
    registered: [], unregistered: [], acks: [],
    async register(channelID = `chan-${++n}`) {
      this.registered.push(channelID);
      return { channelID, endpoint: `https://updates.push.services.mozilla.com/wpush/v1/${channelID}-${this.registered.length}` };
    },
    async unregister(channelID) { this.unregistered.push(channelID); },
    ack(channelID, version, code) { this.acks.push({ channelID, version, code }); },
  };
}

async function setup({ now, deliverDelayMs = 0 } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'kyara-relay-'));
  const store = await Store.load(path.join(dir, 'state.json'));
  const push = fakePush();
  const delivered = [];
  const deliver = async (sub, text) => {
    // Un vrai envoi Discord prend du temps : les notifications suivantes arrivent pendant ce temps.
    if (deliverDelayMs) await new Promise((r) => setTimeout(r, deliverDelayMs));
    delivered.push({ sub, text });
  };
  const relay = new Relay({ store, push, deliver, log: () => {}, ...(now && { now }) });
  return { dir, store, push, delivered, relay, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

const ALICE = { userId: '111', guildId: 'g1', channelId: 'salon-1' };

function pushFor(sub, payload, channelID, version = 'v1') {
  const { cipherText } = encrypt(sub.keys.publicKey, sub.keys.auth, JSON.stringify(payload), 'aes128gcm');
  return { channelID, version, data: cipherText, headers: { encoding: 'aes128gcm' } };
}

test('lier crée un abonnement et renvoie la ligne de console avec son adresse', async () => {
  const t = await setup();
  try {
    const text = await t.relay.link(ALICE);
    assert.equal(t.push.registered.length, 1);
    const found = t.store.findByUser('111');
    assert.equal(found.sub.channelId, 'salon-1');
    assert.equal(found.sub.deliverTo, 'dm', 'les alertes arrivent en MP par défaut');
    assert.ok(text.includes(found.sub.endpoint));
    assert.ok(text.includes(found.sub.keys.publicKey));
    assert.ok(!text.includes(found.sub.keys.privateKey), 'la clé privée ne doit jamais être montrée');
  } finally { await t.cleanup(); }
});

test('relier une 2e fois réutilise le même abonnement et change de salon', async () => {
  const t = await setup();
  try {
    await t.relay.link(ALICE);
    await t.relay.link({ ...ALICE, channelId: 'salon-2' });
    assert.equal(t.push.registered.length, 1);
    assert.equal(t.store.all().length, 1);
    assert.equal(t.store.findByUser('111').sub.channelId, 'salon-2');
  } finally { await t.cleanup(); }
});

test('boosters pleins (MP) → message à la bonne personne, sans mention, + acquittement', async () => {
  const t = await setup();
  try {
    await t.relay.link(ALICE);
    await t.relay.link({ userId: '222', guildId: 'g1', channelId: 'salon-9' });
    const { channelID, sub } = t.store.findByUser('111');

    await t.relay.handleNotification(pushFor(sub, { kind: 'boosters', count: 10 }, channelID));

    assert.equal(t.delivered.length, 1);
    assert.equal(t.delivered[0].sub.userId, '111');
    assert.match(t.delivered[0].text, /pleins.*\*\*10\*\*/);
    assert.doesNotMatch(t.delivered[0].text, /<@/, 'pas de mention dans un MP');
    assert.deepEqual(t.push.acks, [{ channelID, version: 'v1', code: ACK.OK }]);
    assert.ok(t.store.findByUser('111').sub.lastAlertAt);
  } finally { await t.cleanup(); }
});

test('notification de test Kyara → confirmation de liaison', async () => {
  const t = await setup();
  try {
    await t.relay.link(ALICE);
    const { channelID, sub } = t.store.findByUser('111');
    await t.relay.handleNotification(pushFor(sub, { kind: 'test', tag: 'test' }, channelID));
    assert.match(t.delivered[0].text, /relié/);
  } finally { await t.cleanup(); }
});

test('abonnement inconnu → acquitté en erreur, personne n’est pingé', async () => {
  const t = await setup();
  try {
    await t.relay.handleNotification({ channelID: 'inconnu', version: 'v9', data: Buffer.alloc(80), headers: {} });
    assert.equal(t.delivered.length, 0);
    assert.equal(t.push.acks[0].code, ACK.OTHER_ERROR);
  } finally { await t.cleanup(); }
});

test('message indéchiffrable ou vide → acquitté en erreur, personne n’est pingé', async () => {
  const t = await setup();
  try {
    await t.relay.link(ALICE);
    const { channelID } = t.store.findByUser('111');
    await t.relay.handleNotification({ channelID, version: 'v2', data: Buffer.alloc(120, 7), headers: {} });
    await t.relay.handleNotification({ channelID, version: 'v3', data: null, headers: {} });
    assert.equal(t.delivered.length, 0);
    assert.deepEqual(t.push.acks.map((a) => a.code), [ACK.DECRYPT_FAILED, ACK.DECRYPT_FAILED]);
  } finally { await t.cleanup(); }
});

test('délier supprime l’abonnement chez Mozilla et dans le fichier', async () => {
  const t = await setup();
  try {
    await t.relay.link(ALICE);
    const { channelID } = t.store.findByUser('111');
    assert.equal(await t.relay.unlink('111'), true);
    assert.deepEqual(t.push.unregistered, [channelID]);
    assert.equal(t.store.findByUser('111'), null);
    assert.equal(await t.relay.unlink('111'), false);
  } finally { await t.cleanup(); }
});

test('identité de notifications perdue → abonnements recréés et chacun est prévenu de refaire la liaison', async () => {
  const t = await setup();
  try {
    await t.relay.handleReady({ uaid: 'uaid-1', changed: false });
    await t.relay.link(ALICE);
    const before = t.store.findByUser('111');
    const oldEndpoint = before.sub.endpoint;

    await t.relay.handleReady({ uaid: 'uaid-2', changed: true });

    const after = t.store.findByUser('111');
    assert.equal(t.store.uaid, 'uaid-2');
    assert.equal(after.channelID, before.channelID);
    assert.notEqual(after.sub.endpoint, oldEndpoint);
    assert.equal(after.sub.needsRelink, true);
    assert.match(t.delivered[0].text, /\/kyara lier/);

    await t.relay.link(ALICE);
    assert.equal(t.store.findByUser('111').sub.needsRelink, undefined);
  } finally { await t.cleanup(); }
});

test('statut', async () => {
  const t = await setup();
  try {
    assert.match(t.relay.status('111'), /pas relié/i);
    await t.relay.link(ALICE);
    assert.match(t.relay.status('111'), /en MP/);
    await t.relay.setDestination('111', { deliverTo: 'channel', guildId: 'g1', channelId: 'salon-1' });
    assert.match(t.relay.status('111'), /<#salon-1>/);
  } finally { await t.cleanup(); }
});

test('alertes dans un salon → message avec mention', async () => {
  const t = await setup();
  try {
    await t.relay.link(ALICE);
    assert.equal(await t.relay.setDestination('111', { deliverTo: 'channel', guildId: 'g2', channelId: 'salon-7' }), true);
    const { channelID, sub } = t.store.findByUser('111');
    assert.equal(sub.deliverTo, 'channel');
    assert.equal(sub.channelId, 'salon-7');

    await t.relay.handleNotification(pushFor(sub, { kind: 'boosters', count: 10 }, channelID));
    assert.match(t.delivered[0].text, /^<@111> .*pleins/);
  } finally { await t.cleanup(); }
});

test('repasser en MP garde le salon comme secours', async () => {
  const t = await setup();
  try {
    await t.relay.link(ALICE);
    await t.relay.setDestination('111', { deliverTo: 'channel', guildId: 'g1', channelId: 'salon-7' });
    await t.relay.setDestination('111', { deliverTo: 'dm', guildId: 'g1', channelId: 'salon-8' });
    const { sub } = t.store.findByUser('111');
    assert.equal(sub.deliverTo, 'dm');
    assert.equal(sub.channelId, 'salon-8');
  } finally { await t.cleanup(); }
});

test('choisir la destination sans être relié → false', async () => {
  const t = await setup();
  try {
    assert.equal(await t.relay.setDestination('999', { deliverTo: 'dm', guildId: 'g', channelId: 'c' }), false);
  } finally { await t.cleanup(); }
});

test('relier à nouveau ne change pas la destination choisie', async () => {
  const t = await setup();
  try {
    await t.relay.link(ALICE);
    await t.relay.setDestination('111', { deliverTo: 'channel', guildId: 'g1', channelId: 'salon-7' });
    await t.relay.link({ ...ALICE, channelId: 'salon-2' });
    assert.equal(t.store.findByUser('111').sub.deliverTo, 'channel');
  } finally { await t.cleanup(); }
});

test('ancienne liaison sans destination enregistrée → reste dans son salon, avec mention', async () => {
  const t = await setup();
  try {
    await t.relay.link(ALICE);
    const { channelID, sub } = t.store.findByUser('111');
    delete sub.deliverTo; // comme les liaisons créées avant l'option MP
    await t.relay.handleNotification(pushFor(sub, { kind: 'boosters', count: 10 }, channelID));
    assert.match(t.delivered[0].text, /^<@111> /);
    assert.match(t.relay.status('111'), /<#salon-1>/);
  } finally { await t.cleanup(); }
});

// Chaque matin vers 9 h, Kyara envoie 3 à 5 fois « boosters pleins » à la même personne
// en moins d'une minute (journal du 11 au 17/12) : on ne doit prévenir qu'une fois.
test('rafale « boosters pleins » du matin → un seul message, tout est acquitté', async () => {
  const t = await setup({ deliverDelayMs: 20 });
  try {
    await t.relay.link(ALICE);
    const { channelID, sub } = t.store.findByUser('111');
    const burst = ['v1', 'v2', 'v3', 'v4', 'v5'].map((v) => pushFor(sub, { kind: 'boosters', count: 10 }, channelID, v));

    await Promise.all(burst.map((n) => t.relay.handleNotification(n)));

    assert.equal(t.delivered.length, 1);
    assert.deepEqual(t.push.acks.map((a) => [a.version, a.code]), burst.map((n) => [n.version, ACK.OK]));
  } finally { await t.cleanup(); }
});

test('nouveau stock plein 10 min plus tard → nouveau message', async () => {
  let clock = Date.parse('2026-12-17T08:23:30Z');
  const t = await setup({ now: () => clock });
  try {
    await t.relay.link(ALICE);
    const { channelID, sub } = t.store.findByUser('111');
    await t.relay.handleNotification(pushFor(sub, { kind: 'boosters', count: 10 }, channelID, 'v1'));
    clock += 10 * 60 * 1000; // un seul booster ouvert : le stock est de nouveau plein 10 min après
    await t.relay.handleNotification(pushFor(sub, { kind: 'boosters', count: 10 }, channelID, 'v2'));
    assert.equal(t.delivered.length, 2);
  } finally { await t.cleanup(); }
});

test('la rafale de quelqu’un ne bloque pas l’alerte d’un autre', async () => {
  const t = await setup({ deliverDelayMs: 20 });
  try {
    await t.relay.link(ALICE);
    await t.relay.link({ userId: '222', guildId: 'g1', channelId: 'salon-9' });
    const a = t.store.findByUser('111');
    const b = t.store.findByUser('222');
    await Promise.all([
      t.relay.handleNotification(pushFor(a.sub, { kind: 'boosters', count: 10 }, a.channelID, 'a1')),
      t.relay.handleNotification(pushFor(a.sub, { kind: 'boosters', count: 10 }, a.channelID, 'a2')),
      t.relay.handleNotification(pushFor(b.sub, { kind: 'boosters', count: 10 }, b.channelID, 'b1')),
    ]);
    assert.deepEqual(t.delivered.map((d) => d.sub.userId).sort(), ['111', '222']);
  } finally { await t.cleanup(); }
});
