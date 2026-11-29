'use strict';
const { AppError } = require('../lib/errors');
const { periodKey, nextDayStart, nextWeekStart } = require('../lib/time');
const ledger = require('./ledger');

/**
 * Enregistre une activité vérifiée côté serveur et fait progresser les missions correspondantes.
 * dedupeKey (optionnelle) garantit qu'une même action n'est comptée qu'une fois.
 */
async function track(client, citizenId, eventType, dedupeKey = null) {
  const ins = await client.query(
    `INSERT INTO activity_events(citizen_id, event_type, dedupe_key) VALUES ($1,$2,$3)
     ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`, [citizenId, eventType, dedupeKey]);
  if (!ins.rowCount) return false;
  const { rows: missions } = await client.query(
    'SELECT code, cadence, target FROM missions WHERE active AND event_type=$1', [eventType]);
  for (const m of missions) {
    await client.query(
      `INSERT INTO mission_progress(citizen_id, mission_code, period_key, progress) VALUES ($1,$2,$3,1)
       ON CONFLICT (citizen_id, mission_code, period_key) DO UPDATE
         SET progress = LEAST(mission_progress.progress + 1, $4), updated_at = now()
         WHERE mission_progress.claimed_at IS NULL`,
      [citizenId, m.code, periodKey(m.cadence), m.target]);
  }
  return true;
}

async function list(client, citizenId) {
  const { rows } = await client.query('SELECT * FROM missions WHERE active ORDER BY sort');
  const out = [];
  for (const m of rows) {
    const pk = periodKey(m.cadence);
    const { rows: [p] } = await client.query(
      'SELECT progress, claimed_at FROM mission_progress WHERE citizen_id=$1 AND mission_code=$2 AND period_key=$3',
      [citizenId, m.code, pk]);
    out.push({
      code: m.code, cadence: m.cadence, title: m.title, description: m.description, target: m.target,
      rewardBc: m.reward_bc, rewardPoints: m.reward_points,
      progress: p ? p.progress : 0, claimed: Boolean(p && p.claimed_at),
      claimable: Boolean(p && !p.claimed_at && p.progress >= m.target),
      resetsAt: m.cadence === 'weekly' ? nextWeekStart() : nextDayStart(),
    });
  }
  return out;
}

async function claim(client, citizenId, code) {
  const { rows: [m] } = await client.query('SELECT * FROM missions WHERE code=$1 AND active', [code]);
  if (!m) throw new AppError('NOT_FOUND', 'Mission introuvable.', 404);
  const pk = periodKey(m.cadence);
  const { rows: [p] } = await client.query(
    `SELECT * FROM mission_progress WHERE citizen_id=$1 AND mission_code=$2 AND period_key=$3 FOR UPDATE`,
    [citizenId, code, pk]);
  if (!p || p.progress < m.target) throw new AppError('NOT_COMPLETED', 'Mission pas encore terminée.');
  if (p.claimed_at) throw new AppError('ALREADY_CLAIMED', 'Récompense déjà récupérée.');
  await client.query(
    'UPDATE mission_progress SET claimed_at=now() WHERE citizen_id=$1 AND mission_code=$2 AND period_key=$3',
    [citizenId, code, pk]);
  const entries = [];
  if (m.reward_bc > 0) {
    entries.push({ account: 'sys:bc:mint', amount: -m.reward_bc },
      { account: ledger.citizenAccountCode(citizenId, 'wallet'), amount: m.reward_bc });
  }
  if (m.reward_points > 0) {
    entries.push({ account: 'sys:rp:mint', amount: -m.reward_points },
      { account: ledger.citizenAccountCode(citizenId, 'points'), amount: m.reward_points });
  }
  if (entries.length) {
    await ledger.post(client, {
      kind: 'mission_reward', idempotencyKey: `mission:${citizenId}:${code}:${pk}`, memo: `🎯 ${m.title}`, entries,
    });
  }
  return { rewardBc: m.reward_bc, rewardPoints: m.reward_points };
}

module.exports = { track, list, claim };
