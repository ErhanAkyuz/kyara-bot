import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDeliver } from '../src/deliver.js';

const discordError = (code) => Object.assign(new Error(`Discord ${code}`), { code });

// Faux Discord : un salon et un utilisateur dont on peut programmer les échecs.
function fakeDiscord({ dmErrors = [], channelErrors = [], channelExists = true } = {}) {
  const sent = { dm: [], channel: [] };
  const user = {
    async send(msg) {
      const err = dmErrors.shift();
      if (err) throw err;
      sent.dm.push(msg);
    },
  };
  const channel = {
    isSendable: () => true,
    async send(msg) {
      const err = channelErrors.shift();
      if (err) throw err;
      sent.channel.push(msg);
    },
  };
  return {
    sent,
    getUser: async () => user,
    getChannel: async () => { if (!channelExists) throw discordError(10003); return channel; },
  };
}

const SUB_DM = { userId: '111', channelId: 'salon-1', deliverTo: 'dm' };
const SUB_SALON = { userId: '111', channelId: 'salon-1', deliverTo: 'channel' };

const make = (d) => createDeliver({ getUser: d.getUser, getChannel: d.getChannel, log: () => {}, retryDelayMs: 0 });

test('mode MP : le message part en MP, rien dans le salon', async () => {
  const d = fakeDiscord();
  assert.equal(await make(d)(SUB_DM, 'coucou'), true);
  assert.deepEqual(d.sent.dm, [{ content: 'coucou' }]);
  assert.equal(d.sent.channel.length, 0);
});

test('mode MP mais MP fermés → message dans le salon, avec mention et explication', async () => {
  const d = fakeDiscord({ dmErrors: [discordError(50007)] });
  assert.equal(await make(d)(SUB_DM, 'coucou'), true);
  assert.equal(d.sent.channel.length, 1);
  const msg = d.sent.channel[0];
  assert.match(msg.content, /^<@111> /);
  assert.match(msg.content, /MP/);
  assert.match(msg.content, /coucou/);
  assert.deepEqual(msg.allowedMentions, { users: ['111'] });
});

test('mode salon : message dans le salon, mention autorisée pour cette personne seulement', async () => {
  const d = fakeDiscord();
  assert.equal(await make(d)(SUB_SALON, '<@111> coucou'), true);
  assert.deepEqual(d.sent.channel, [{ content: '<@111> coucou', allowedMentions: { users: ['111'] } }]);
  assert.equal(d.sent.dm.length, 0);
});

test('liaison ancienne sans destination → salon', async () => {
  const d = fakeDiscord();
  await make(d)({ userId: '111', channelId: 'salon-1' }, 'coucou');
  assert.equal(d.sent.channel.length, 1);
});

test('mode salon mais salon supprimé → MP', async () => {
  const d = fakeDiscord({ channelExists: false });
  assert.equal(await make(d)(SUB_SALON, 'coucou'), true);
  assert.deepEqual(d.sent.dm, [{ content: 'coucou' }]);
});

test('mode salon mais plus le droit d’écrire → MP', async () => {
  const d = fakeDiscord({ channelErrors: [discordError(50013)] });
  assert.equal(await make(d)(SUB_SALON, 'coucou'), true);
  assert.equal(d.sent.dm.length, 1);
});

test('panne passagère de Discord → nouvel essai', async () => {
  const d = fakeDiscord({ dmErrors: [new Error('ECONNRESET')] });
  assert.equal(await make(d)(SUB_DM, 'coucou'), true);
  assert.equal(d.sent.dm.length, 1);
});

test('ni MP ni salon possibles → false, sans planter', async () => {
  const d = fakeDiscord({ dmErrors: [discordError(50007)], channelExists: false });
  assert.equal(await make(d)(SUB_DM, 'coucou'), false);
});

test('panne qui dure → abandon après 3 essais, sans planter', async () => {
  const d = fakeDiscord({ dmErrors: [new Error('down'), new Error('down'), new Error('down'), new Error('down')] });
  assert.equal(await make(d)(SUB_DM, 'coucou'), false);
  assert.equal(d.sent.dm.length, 0);
});

const buttonIds = (msg) => (msg.components ?? []).flatMap((row) => row.toJSON().components.map((c) => c.custom_id));

test('bouton « J’ai ouvert » demandé → joint au MP', async () => {
  const d = fakeDiscord();
  assert.equal(await make(d)(SUB_DM, 'coucou', { openedButton: true }), true);
  assert.deepEqual(buttonIds(d.sent.dm[0]), ['kyara:ouverts:111']);
});

test('bouton « J’ai ouvert » demandé → joint aussi au message de salon (repli compris)', async () => {
  const d = fakeDiscord({ dmErrors: [discordError(50007)] });
  await make(d)(SUB_DM, 'coucou', { openedButton: true });
  assert.deepEqual(buttonIds(d.sent.channel[0]), ['kyara:ouverts:111']);
});
