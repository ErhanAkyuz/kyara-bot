import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kyaraCommand } from '../src/commands.js';

test('la commande /kyara est valide pour Discord (lier, alertes, delier, statut)', () => {
  const json = kyaraCommand.toJSON(); // lève une erreur si un nom ou une description est invalide
  assert.equal(json.name, 'kyara');
  assert.deepEqual(json.options.map((o) => o.name), ['lier', 'alertes', 'delier', 'statut']);
  for (const o of [json, ...json.options]) assert.ok(o.description.length <= 100, o.name);
});

test('/kyara alertes propose MP ou ce salon', () => {
  const alertes = kyaraCommand.toJSON().options.find((o) => o.name === 'alertes');
  const [destination] = alertes.options;
  assert.equal(destination.name, 'destination');
  assert.equal(destination.required, true);
  assert.deepEqual(destination.choices.map((c) => c.value), ['mp', 'salon']);
});
