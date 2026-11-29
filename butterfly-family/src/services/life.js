'use strict';
// Simulation de la vie quotidienne. Les besoins évoluent lentement et ont des planchers :
// un joueur absent n'est jamais puni au-delà d'un état « fatigué / affamé » récupérable.
const { AppError } = require('../lib/errors');

const HOUR = 3600 * 1000;
const FLOORS = { satiety: 20, health: 50, mood: 40 };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Calcule l'état actuel des besoins sans écrire en base. */
function currentNeeds(c, now = Date.now()) {
  const hours = Math.max(0, (now - new Date(c.needs_updated_at).getTime()) / HOUR);
  let satiety = c.satiety;
  let health = c.health;
  let mood = c.mood;
  // La satiété baisse de 3/h jusqu'au plancher.
  satiety = Math.max(Math.min(satiety, FLOORS.satiety), satiety - 3 * hours);
  // L'énergie se régénère d'elle-même (5/h).
  const energy = clamp(c.energy + 5 * hours, 0, 100);
  // La santé suit la satiété moyenne, doucement.
  const avgSat = (c.satiety + satiety) / 2;
  if (avgSat < 35) health = Math.max(Math.min(health, FLOORS.health), health - 1 * hours);
  else if (avgSat >= 50) health = Math.min(100, health + 1 * hours);
  // L'humeur revient vers 60.
  if (mood > 60) mood = Math.max(60, mood - 1 * hours);
  else if (mood < 60) mood = Math.min(60, mood + 0.5 * hours);
  mood = Math.max(Math.min(c.mood, FLOORS.mood), mood);
  const r = (x) => Math.round(clamp(x, 0, 100));
  return { satiety: r(satiety), energy: r(energy), health: r(health), mood: r(mood) };
}

async function saveNeeds(client, citizenId, n) {
  await client.query(
    'UPDATE citizens SET satiety=$2, energy=$3, health=$4, mood=$5, needs_updated_at=now() WHERE id=$1',
    [citizenId, n.satiety, n.energy, n.health, n.mood]);
}

// Actions de vie. cost en BC (détruits : ce sont des services consommés), cooldown en minutes réelles.
const ACTIONS = {
  meal: { label: 'Prendre un repas', emoji: '🍲', cost: 120, cooldownMin: 0, event: 'meal',
    check: (n) => (n.satiety >= 95 ? 'Tu n’as pas faim.' : null),
    apply: (n) => ({ ...n, satiety: Math.min(100, n.satiety + 45), mood: Math.min(100, n.mood + 3) }) },
  rest: { label: 'Se reposer', emoji: '🛌', cost: 0, cooldownMin: 120, event: 'rest',
    check: (n) => (n.energy >= 95 ? 'Tu es déjà en pleine forme.' : null),
    apply: (n) => ({ ...n, energy: Math.min(100, n.energy + 35), health: Math.min(100, n.health + 2) }) },
  leisure: { label: 'Moment de loisir', emoji: '🎳', cost: 200, cooldownMin: 180, event: 'leisure',
    check: (n) => (n.energy < 10 ? 'Tu es trop fatigué.' : null),
    apply: (n) => ({ ...n, mood: Math.min(100, n.mood + 20), energy: Math.max(0, n.energy - 5) }) },
};

async function lastActionAt(client, citizenId, event) {
  const { rows } = await client.query(
    'SELECT created_at FROM activity_events WHERE citizen_id=$1 AND event_type=$2 ORDER BY id DESC LIMIT 1',
    [citizenId, event]);
  return rows[0] ? new Date(rows[0].created_at).getTime() : 0;
}

async function performAction(client, citizen, actionKey, deps) {
  const a = ACTIONS[actionKey];
  if (!a) throw new AppError('VALIDATION', 'Action inconnue.');
  const needs = currentNeeds(citizen);
  const reason = a.check(needs);
  if (reason) throw new AppError('ACTION_REFUSED', reason);
  if (a.cooldownMin) {
    const last = await lastActionAt(client, citizen.id, a.event);
    const next = last + a.cooldownMin * 60000;
    if (Date.now() < next) {
      const mins = Math.ceil((next - Date.now()) / 60000);
      throw new AppError('COOLDOWN', `Disponible dans ${mins} min.`);
    }
  }
  if (a.cost > 0) {
    await deps.ledger.transfer(client, {
      kind: `life_${actionKey}`, idempotencyKey: `life:${require('crypto').randomUUID()}`,
      memo: `${a.emoji} ${a.label}`, from: deps.ledger.citizenAccountCode(citizen.id, 'wallet'), to: 'sys:bc:burn',
      amount: a.cost,
    });
  }
  const next = a.apply(needs);
  await saveNeeds(client, citizen.id, next);
  await deps.missions.track(client, citizen.id, a.event);
  return next;
}

function actionCatalog() {
  return Object.entries(ACTIONS).map(([key, a]) => ({ key, label: a.label, emoji: a.emoji, cost: a.cost, cooldownMin: a.cooldownMin }));
}

module.exports = { currentNeeds, saveNeeds, performAction, actionCatalog, ACTIONS };
