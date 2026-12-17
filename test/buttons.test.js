import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nightConfirmRow, openedButtonRow, parseButtonId } from '../src/buttons.js';

const firstButton = (row) => row.toJSON().components[0];

test('bouton « J’ai ouvert mes boosters » : propre à la personne, valide pour Discord', () => {
  const button = firstButton(openedButtonRow('111'));
  assert.match(button.label, /ouvert/);
  assert.ok(button.label.length <= 80);
  assert.deepEqual(parseButtonId(button.custom_id), { action: 'ouverts', userId: '111' });
});

test('bouton de confirmation du rappel de nuit', () => {
  const button = firstButton(nightConfirmRow('222'));
  assert.ok(button.label.length <= 80);
  assert.deepEqual(parseButtonId(button.custom_id), { action: 'nuit', userId: '222' });
});

test('bouton d’un autre bot ou inconnu → null', () => {
  assert.equal(parseButtonId('autre:chose'), null);
  assert.equal(parseButtonId('kyara:inconnu:111'), null);
  assert.equal(parseButtonId('kyara:ouverts:'), null);
});
