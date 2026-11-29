'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { validateInitData, signInitData } = require('../src/lib/telegramAuth');
const { computeCommission } = require('../src/lib/commission');
const { levelForXp, xpForLevel } = require('../src/lib/levels');
const { currentNeeds } = require('../src/services/life');

const TOKEN = '123:abc';

test('initData : signature valide acceptée', () => {
  const d = signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: { id: 42, first_name: 'A' } }, TOKEN);
  assert.strictEqual(validateInitData(d, TOKEN).user.id, 42);
});

test('initData : identifiant falsifié rejeté', () => {
  const d = signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: { id: 42 } }, TOKEN);
  const forged = d.replace(encodeURIComponent('{"id":42}'), encodeURIComponent('{"id":5550001111}'));
  assert.notStrictEqual(forged, d);
  assert.throws(() => validateInitData(forged, TOKEN), /signature/);
});

test('initData : mauvais token et expiration rejetés', () => {
  const d = signInitData({ auth_date: String(Math.floor(Date.now() / 1000) - 90000), user: { id: 1 } }, TOKEN);
  assert.throws(() => validateInitData(d, 'autre:token'), /signature/);
  assert.throws(() => validateInitData(d, TOKEN, { maxAgeSec: 86400 }), /expiré/);
});

test('commission 20 % : exemples du cahier des charges', () => {
  for (const [g, c] of [[10, 2], [20, 4], [50, 10], [100, 20], [500, 100], [1000, 200]]) {
    assert.strictEqual(computeCommission(g, 2000).commission, c);
  }
});

test('commission : arrondi explicite (demi vers le haut)', () => {
  assert.deepStrictEqual(computeCommission(13, 2000), { gross: 13, rateBps: 2000, commission: 3, net: 10 });
  assert.strictEqual(computeCommission(12, 2000).commission, 2);
  assert.strictEqual(computeCommission(25, 2000).commission, 5);
  assert.strictEqual(computeCommission(1, 2000).commission, 0);
  assert.strictEqual(computeCommission(250, 2000).net, 200);
});

test('niveaux', () => {
  assert.strictEqual(levelForXp(0), 1);
  assert.strictEqual(levelForXp(99), 1);
  assert.strictEqual(levelForXp(100), 2);
  assert.strictEqual(levelForXp(xpForLevel(8)), 8);
});

test('besoins : un joueur absent n’est jamais puni au-delà des planchers', () => {
  const longAgo = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const n = currentNeeds({ satiety: 100, energy: 10, health: 100, mood: 80, needs_updated_at: longAgo });
  assert.strictEqual(n.satiety, 20);
  assert.strictEqual(n.energy, 100);
  assert.ok(n.health >= 50);
  assert.ok(n.mood >= 40);
});
