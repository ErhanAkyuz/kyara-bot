import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encrypt } from 'web-push';
import { createSubscriptionKeys, decryptPush } from '../src/crypto.js';

test('createSubscriptionKeys produit des clés au format Web Push', () => {
  const keys = createSubscriptionKeys();
  assert.equal(Buffer.from(keys.publicKey, 'base64url').length, 65);
  assert.equal(Buffer.from(keys.privateKey, 'base64url').length, 32);
  assert.equal(Buffer.from(keys.auth, 'base64url').length, 16);
});

test('decryptPush relit un message chiffré en aes128gcm (RFC 8291)', () => {
  const keys = createSubscriptionKeys();
  const payload = JSON.stringify({ kind: 'boosters', count: 10 });
  const { cipherText } = encrypt(keys.publicKey, keys.auth, payload, 'aes128gcm');

  const clear = decryptPush(cipherText, keys);

  assert.equal(clear.toString('utf8'), payload);
});

test('decryptPush gère un long message (accents, plusieurs centaines d’octets)', () => {
  const keys = createSubscriptionKeys();
  const payload = JSON.stringify({ kind: 'boosters', count: 15, note: 'é'.repeat(900) });
  const { cipherText } = encrypt(keys.publicKey, keys.auth, payload, 'aes128gcm');

  assert.equal(decryptPush(cipherText, keys).toString('utf8'), payload);
});

test('decryptPush refuse un message chiffré pour d’autres clés', () => {
  const mine = createSubscriptionKeys();
  const other = createSubscriptionKeys();
  const { cipherText } = encrypt(other.publicKey, other.auth, 'secret', 'aes128gcm');

  assert.throws(() => decryptPush(cipherText, mine));
});

test('decryptPush refuse un message tronqué', () => {
  const keys = createSubscriptionKeys();
  assert.throws(() => decryptPush(Buffer.alloc(10), keys), /trop court/);
});
