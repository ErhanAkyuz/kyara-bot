import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FULL_REFILL_MS, inNightWindow } from '../src/night.js';

test('un stock vide met 100 min à se remplir (10 boosters, 1 toutes les 10 min)', () => {
  assert.equal(FULL_REFILL_MS, 100 * 60 * 1000);
});

test('fenêtre de nuit en hiver (Paris = UTC+1) : de 22 h 50 à 9 h', () => {
  assert.equal(inNightWindow(Date.parse('2026-12-17T21:49:00Z')), false, '22 h 49');
  assert.equal(inNightWindow(Date.parse('2026-12-17T21:50:00Z')), true, '22 h 50');
  assert.equal(inNightWindow(Date.parse('2026-12-17T23:30:00Z')), true, '0 h 30');
  assert.equal(inNightWindow(Date.parse('2026-12-18T07:59:00Z')), true, '8 h 59');
  assert.equal(inNightWindow(Date.parse('2026-12-18T08:00:00Z')), false, '9 h');
  assert.equal(inNightWindow(Date.parse('2026-12-18T12:00:00Z')), false, '13 h');
});

test('fenêtre de nuit en été (Paris = UTC+2)', () => {
  assert.equal(inNightWindow(Date.parse('2026-07-01T20:49:00Z')), false, '22 h 49');
  assert.equal(inNightWindow(Date.parse('2026-07-01T20:50:00Z')), true, '22 h 50');
  assert.equal(inNightWindow(Date.parse('2026-07-02T06:59:00Z')), true, '8 h 59');
  assert.equal(inNightWindow(Date.parse('2026-07-02T07:00:00Z')), false, '9 h');
});
