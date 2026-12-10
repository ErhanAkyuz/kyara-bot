import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';

async function withTempDir(fn) {
  const dir = await mkdtemp(path.join(tmpdir(), 'kyara-store-'));
  try { await fn(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

const sub = (userId) => ({ userId, guildId: 'g', channelId: 'c', endpoint: 'https://e', keys: { publicKey: 'p', privateKey: 'k', auth: 'a' } });

test('un fichier absent donne un état vide', async () => {
  await withTempDir(async (dir) => {
    const store = await Store.load(path.join(dir, 'sub', 'state.json'));
    assert.equal(store.uaid, null);
    assert.deepEqual(store.all(), []);
  });
});

test('save puis load retrouve l’identité et les liaisons', async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, 'data', 'state.json');
    const store = await Store.load(file);
    store.uaid = 'uaid-1';
    store.set('chan-1', sub('alice'));
    store.set('chan-2', sub('bob'));
    await store.save();

    const again = await Store.load(file);
    assert.equal(again.uaid, 'uaid-1');
    assert.equal(again.all().length, 2);
    assert.equal(again.get('chan-2').userId, 'bob');
    JSON.parse(await readFile(file, 'utf8')); // fichier JSON valide
  });
});

test('findByUser et delete', async () => {
  await withTempDir(async (dir) => {
    const store = await Store.load(path.join(dir, 'state.json'));
    store.set('chan-1', sub('alice'));
    assert.deepEqual(store.findByUser('alice')?.channelID, 'chan-1');
    assert.equal(store.findByUser('bob'), null);
    store.delete('chan-1');
    assert.equal(store.findByUser('alice'), null);
  });
});

test('des sauvegardes simultanées ne cassent pas le fichier', async () => {
  await withTempDir(async (dir) => {
    const file = path.join(dir, 'state.json');
    const store = await Store.load(file);
    await Promise.all(Array.from({ length: 20 }, (_, i) => { store.set(`chan-${i}`, sub(`u${i}`)); return store.save(); }));
    const again = await Store.load(file);
    assert.equal(again.all().length, 20);
  });
});
