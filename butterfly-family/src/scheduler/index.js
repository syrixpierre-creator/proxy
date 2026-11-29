'use strict';
// Moteur automatique : tâches planifiées idempotentes.
// - Un seul planificateur actif à la fois (verrou consultatif PostgreSQL).
// - Chaque (tâche, période) n'est exécutée avec succès qu'une fois (table job_runs).
// - Une tâche échouée est retentée au prochain passage (5 tentatives max), sans double effet :
//   chaque écriture comptable porte sa propre clé d'idempotence.
const { pool, withTx } = require('../db/pool');
const { dayKey, dayIndex } = require('../lib/time');
const bank = require('../services/bank');
const world = require('../services/world');
const { notify } = require('../services/notifications');

const MAX_ATTEMPTS = 5;
const prevDayKey = () => `D${dayIndex() - 1}`;

const JOBS = [
  { name: 'savings_interest', period: dayKey, run: (client, pk) => bank.payInterest(client, pk) },
  { name: 'city_metrics', period: prevDayKey, run: (client, pk) => world.snapshotCities(client, pk) },
  {
    name: 'passport_expiry', period: dayKey,
    run: async (client) => {
      const { rows } = await client.query(
        `UPDATE passports SET status='expired' WHERE status='valid' AND expires_at < now() RETURNING citizen_id`);
      return rows.length;
    },
  },
  {
    name: 'subscription_expiry_notice', period: dayKey,
    run: async (client) => {
      const { rows } = await client.query(
        `SELECT DISTINCT s.user_id FROM subscriptions s WHERE s.revoked_at IS NULL
           AND s.ends_at BETWEEN now() AND now() + interval '3 days'
           AND NOT EXISTS (SELECT 1 FROM subscriptions s2 WHERE s2.user_id=s.user_id AND s2.revoked_at IS NULL AND s2.ends_at > now() + interval '3 days')`);
      for (const r of rows) await notify(client, r.user_id, 'premium', '💎 Premium bientôt expiré', 'Ton abonnement Premium se termine dans moins de 3 jours.');
      return rows.length;
    },
  },
];

async function runJob(job, now = Date.now()) {
  const pk = job.period(now);
  const claim = await pool.query(
    `INSERT INTO job_runs(job, period_key) VALUES ($1,$2)
     ON CONFLICT (job, period_key) DO UPDATE SET status='running', attempts=job_runs.attempts+1, started_at=now(), error=NULL
       WHERE job_runs.status='failed' AND job_runs.attempts < $3
     RETURNING attempts`, [job.name, pk, MAX_ATTEMPTS]);
  if (!claim.rowCount) return { skipped: true };
  try {
    const result = await withTx((client) => job.run(client, pk));
    await pool.query(`UPDATE job_runs SET status='done', finished_at=now() WHERE job=$1 AND period_key=$2`, [job.name, pk]);
    console.log(`[scheduler] ${job.name} ${pk} terminé (${result})`);
    return { done: true, result };
  } catch (e) {
    console.error(`[scheduler] ${job.name} ${pk} échec :`, e.message);
    await pool.query(`UPDATE job_runs SET status='failed', error=$3, finished_at=now() WHERE job=$1 AND period_key=$2`,
      [job.name, pk, String(e.message).slice(0, 500)]);
    return { failed: true };
  }
}

async function tick() {
  const client = await pool.connect();
  try {
    const { rows: [l] } = await client.query('SELECT pg_try_advisory_lock(777001) AS ok');
    if (!l.ok) return;
    try {
      // Les tâches « running » orphelines depuis plus de 15 min (crash) repassent en échec pour être retentées.
      await client.query(`UPDATE job_runs SET status='failed', error='interrompue' WHERE status='running' AND started_at < now() - interval '15 minutes'`);
      for (const job of JOBS) await runJob(job);
    } finally {
      await client.query('SELECT pg_advisory_unlock(777001)');
    }
  } finally {
    client.release();
  }
}

function start({ intervalMs = 60_000 } = {}) {
  const loop = () => tick().catch((e) => console.error('[scheduler]', e.message));
  loop();
  return setInterval(loop, intervalMs);
}

module.exports = { start, tick, runJob, JOBS };
