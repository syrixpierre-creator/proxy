'use strict';
const { AppError } = require('../lib/errors');
const { dayKey } = require('../lib/time');
const { levelForXp } = require('../lib/levels');
const ledger = require('./ledger');
const audit = require('./audit');
const missions = require('./missions');
const { currentNeeds, saveNeeds } = require('./life');
const { notify } = require('./notifications');

async function offers(client, citizen) {
  const { rows: [city] } = await client.query('SELECT id, name, income_tax_bps FROM cities WHERE id=$1', [citizen.residence_city_id]);
  const { rows } = await client.query('SELECT * FROM professions ORDER BY min_level, daily_salary');
  return {
    city: { id: city.id, name: city.name, incomeTaxBps: city.income_tax_bps },
    offers: rows.map((p) => ({
      code: p.code, title: p.title, emoji: p.emoji, description: p.description, minLevel: p.min_level,
      dailySalary: p.daily_salary, energyCost: p.energy_cost, xpPerShift: p.xp_per_shift,
      netSalary: p.daily_salary - Math.floor((p.daily_salary * city.income_tax_bps) / 10000),
      eligible: citizen.level >= p.min_level,
    })),
  };
}

async function apply(client, user, citizen, code) {
  const { rows: [p] } = await client.query('SELECT * FROM professions WHERE code=$1', [code]);
  if (!p) throw new AppError('NOT_FOUND', 'Offre introuvable.', 404);
  if (citizen.level < p.min_level) throw new AppError('LEVEL_TOO_LOW', `Niveau ${p.min_level} requis.`);
  const { rowCount } = await client.query('SELECT 1 FROM employments WHERE citizen_id=$1 AND ended_at IS NULL', [citizen.id]);
  if (rowCount) throw new AppError('ALREADY_EMPLOYED', 'Tu as déjà un emploi. Démissionne d’abord.');
  const { rows: [e] } = await client.query(
    `INSERT INTO employments(citizen_id, profession_code, city_id, daily_salary) VALUES ($1,$2,$3,$4) RETURNING id`,
    [citizen.id, p.code, citizen.residence_city_id, p.daily_salary]);
  await audit.log(client, { actorType: 'user', actorId: user.telegram_id, action: 'job.hire', targetType: 'employment', targetId: e.id, after: { profession: p.code } });
  await notify(client, user.id, 'job', `${p.emoji} Contrat signé`, `Tu es désormais ${p.title}. Salaire : ${p.daily_salary} BC brut par jour virtuel.`);
  return { employmentId: e.id };
}

async function resign(client, user, citizen) {
  const { rows } = await client.query(
    `UPDATE employments SET ended_at=now(), end_reason='resigned' WHERE citizen_id=$1 AND ended_at IS NULL RETURNING id`, [citizen.id]);
  if (!rows.length) throw new AppError('NOT_EMPLOYED', 'Tu n’as pas d’emploi.');
  await audit.log(client, { actorType: 'user', actorId: user.telegram_id, action: 'job.resign', targetType: 'employment', targetId: rows[0].id });
  return { ok: true };
}

/**
 * Un service par jour virtuel. Le salaire brut est créé par l'administration publique,
 * l'impôt sur le revenu est versé au trésor de la ville. Idempotent (clé citoyen + jour).
 */
async function shift(client, citizen, now = Date.now()) {
  const { rows: [job] } = await client.query(
    `SELECT e.*, p.title, p.emoji, p.energy_cost, p.xp_per_shift FROM employments e
       JOIN professions p ON p.code=e.profession_code WHERE e.citizen_id=$1 AND e.ended_at IS NULL`, [citizen.id]);
  if (!job) throw new AppError('NOT_EMPLOYED', 'Tu n’as pas d’emploi. Consulte les offres.');
  const needs = currentNeeds(citizen, now);
  if (needs.energy < job.energy_cost) throw new AppError('TOO_TIRED', `Énergie insuffisante (${job.energy_cost} requise). Repose-toi.`);
  const pk = dayKey(now);
  const { rows: [city] } = await client.query('SELECT income_tax_bps FROM cities WHERE id=$1', [job.city_id]);
  const gross = Number(job.daily_salary);
  const tax = Math.floor((gross * city.income_tax_bps) / 10000);
  const net = gross - tax;
  const ins = await client.query(
    `INSERT INTO work_shifts(citizen_id, employment_id, period_key, gross, tax, net) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (citizen_id, period_key) DO NOTHING RETURNING id`, [citizen.id, job.id, pk, gross, tax, net]);
  if (!ins.rowCount) throw new AppError('ALREADY_WORKED', 'Tu as déjà travaillé aujourd’hui. Reviens demain.');
  const shiftId = ins.rows[0].id;
  const { txId } = await ledger.post(client, {
    kind: 'salary', idempotencyKey: `salary:${citizen.id}:${pk}`, memo: `${job.emoji} Salaire — ${job.title}`,
    metadata: { shiftId, gross, tax },
    entries: [
      { account: 'sys:bc:mint', amount: -gross },
      { account: ledger.citizenAccountCode(citizen.id, 'wallet'), amount: net },
      { account: ledger.cityTreasuryCode(job.city_id), amount: tax },
    ],
  });
  await client.query('UPDATE work_shifts SET ledger_tx_id=$2 WHERE id=$1', [shiftId, txId]);
  const xp = Number(citizen.xp) + job.xp_per_shift;
  const level = levelForXp(xp);
  await client.query('UPDATE citizens SET xp=$2, level=$3 WHERE id=$1', [citizen.id, xp, level]);
  await saveNeeds(client, citizen.id, { ...needs, energy: needs.energy - job.energy_cost });
  await missions.track(client, citizen.id, 'work_shift', `shift:${shiftId}`);
  return { gross, tax, net, xpGained: job.xp_per_shift, level, leveledUp: level > citizen.level };
}

module.exports = { offers, apply, resign, shift };
