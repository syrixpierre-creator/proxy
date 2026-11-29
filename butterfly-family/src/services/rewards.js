'use strict';
// Programme de récompenses. Six soldes strictement séparés :
//   BC_BALANCE (citizen:*:wallet)  · REWARD_POINTS (citizen:*:points)
//   BOT_STARS_REVENUE (sys:xtr:revenue + sys:xtr:commission) · REWARD_RESERVE (sys:xtr:reward_reserve)
//   PENDING_REWARDS (sys:xtr:pending_rewards) · DISTRIBUTED_REWARDS (sys:xtr:distributed_rewards)
// Aucune Star n'est jamais « payée » sans preuve d'une distribution par un mécanisme officiel Telegram.
const config = require('../config');
const { AppError } = require('../lib/errors');
const { parse, z } = require('../lib/validate');
const ledger = require('./ledger');
const audit = require('./audit');
const settings = require('./settings');
const { notify } = require('./notifications');

const MIN_ACCOUNT_AGE_DAYS = 7;
const OPEN = ['pending', 'reviewing', 'approved', 'distributing'];

async function status(client, citizen) {
  const points = await ledger.balanceOf(client, ledger.citizenAccountCode(citizen.id, 'points'));
  const rate = await settings.get(client, 'reward_points_per_star');
  const distributionEnabled = await settings.get(client, 'rewards_distribution_enabled', false);
  const { rows: requests } = await client.query(
    `SELECT id, points, stars_amount, status, decision_reason, created_at, updated_at
       FROM reward_requests WHERE citizen_id=$1 ORDER BY id DESC LIMIT 20`, [citizen.id]);
  const ageMs = Date.now() - new Date(citizen.created_at).getTime();
  return {
    points,
    minPoints: config.rewardMinPoints,
    pointsPerStar: rate,
    distributionEnabled,
    eligibleAfter: new Date(new Date(citizen.created_at).getTime() + MIN_ACCOUNT_AGE_DAYS * config.virtualDayMs),
    accountOldEnough: ageMs >= MIN_ACCOUNT_AGE_DAYS * config.virtualDayMs,
    openRequest: requests.find((r) => OPEN.includes(r.status)) || null,
    requests,
  };
}

async function request(client, user, citizen, input) {
  const points = parse(z.coerce.number().int().min(config.rewardMinPoints), input);
  if (user.status !== 'active') throw new AppError('SUSPENDED', 'Compte suspendu.', 403);
  const ageMs = Date.now() - new Date(citizen.created_at).getTime();
  if (ageMs < MIN_ACCOUNT_AGE_DAYS * config.virtualDayMs) {
    throw new AppError('ACCOUNT_TOO_NEW', `Ton compte doit avoir au moins ${MIN_ACCOUNT_AGE_DAYS} jours virtuels (anti-fraude).`);
  }
  const ins = await client.query(
    `INSERT INTO reward_requests(citizen_id, points) VALUES ($1,$2)
     ON CONFLICT (citizen_id) WHERE status IN ('pending','reviewing','approved','distributing') DO NOTHING
     RETURNING id`, [citizen.id, points]);
  if (!ins.rowCount) throw new AppError('REQUEST_OPEN', 'Tu as déjà une demande en cours.');
  const id = ins.rows[0].id;
  const { txId } = await ledger.transfer(client, {
    kind: 'reward_lock', idempotencyKey: `rlock:${id}`, memo: '🎁 Points bloqués pour une demande de récompense',
    from: ledger.citizenAccountCode(citizen.id, 'points'), to: 'sys:rp:locked', amount: points,
  });
  await client.query('UPDATE reward_requests SET lock_tx_id=$2 WHERE id=$1', [id, txId]);
  await audit.log(client, { actorType: 'user', actorId: user.telegram_id, action: 'reward.request', targetType: 'reward_request', targetId: id, after: { points }, ledgerTxId: txId });
  return { id, points, status: 'pending' };
}

async function lockRequest(client, id) {
  const { rows: [r] } = await client.query(
    `SELECT r.*, c.user_id FROM reward_requests r JOIN citizens c ON c.id=r.citizen_id WHERE r.id=$1 FOR UPDATE OF r`, [id]);
  if (!r) throw new AppError('NOT_FOUND', 'Demande introuvable.', 404);
  return r;
}

async function unlockPoints(client, r, key) {
  await ledger.transfer(client, {
    kind: 'reward_unlock', idempotencyKey: key, memo: '🎁 Points restitués',
    from: 'sys:rp:locked', to: ledger.citizenAccountCode(r.citizen_id, 'points'), amount: Number(r.points),
  });
}

async function cancel(client, user, citizen) {
  const { rows: [open] } = await client.query(
    `SELECT id FROM reward_requests WHERE citizen_id=$1 AND status='pending'`, [citizen.id]);
  if (!open) throw new AppError('NOT_FOUND', 'Aucune demande annulable (seules les demandes « en attente » le sont).', 404);
  const r = await lockRequest(client, open.id);
  await unlockPoints(client, r, `runlock:${r.id}`);
  await client.query(`UPDATE reward_requests SET status='cancelled', updated_at=now() WHERE id=$1`, [r.id]);
  await audit.log(client, { actorType: 'user', actorId: user.telegram_id, action: 'reward.cancel', targetType: 'reward_request', targetId: r.id });
  return { ok: true };
}

// ─────────────── Actions administrateur ───────────────

async function adminReview(client, adminId, id) {
  const r = await lockRequest(client, id);
  if (r.status !== 'pending') throw new AppError('BAD_STATUS', `Statut actuel : ${r.status}.`);
  await client.query(`UPDATE reward_requests SET status='reviewing', decided_by=$2, updated_at=now() WHERE id=$1`, [id, adminId]);
  await audit.log(client, { actorType: 'admin', actorId: adminId, action: 'reward.review', targetType: 'reward_request', targetId: id });
  await notify(client, r.user_id, 'reward', '🎁 Demande en vérification', 'Ta demande de récompense est en cours d’examen.');
  return { status: 'reviewing' };
}

/** Approuve : exige un taux de conversion défini et une réserve suffisante (réservée immédiatement). */
async function adminApprove(client, adminId, id) {
  const r = await lockRequest(client, id);
  if (!['pending', 'reviewing'].includes(r.status)) throw new AppError('BAD_STATUS', `Statut actuel : ${r.status}.`);
  const rate = await settings.get(client, 'reward_points_per_star');
  if (!rate || !Number.isInteger(rate) || rate <= 0) {
    throw new AppError('RATE_UNDEFINED', 'Le taux points → Stars n’est pas défini. Vérifiez d’abord le mécanisme officiel de distribution.');
  }
  const stars = Math.floor(Number(r.points) / rate);
  if (stars < 1) throw new AppError('TOO_FEW_POINTS', 'Pas assez de points pour 1 Star au taux actuel.');
  const reserve = await ledger.balanceOf(client, 'sys:xtr:reward_reserve');
  if (reserve < stars) throw new AppError('RESERVE_INSUFFICIENT', `Réserve insuffisante : ${reserve} ⭐ disponibles, ${stars} ⭐ requises.`);
  const { txId } = await ledger.transfer(client, {
    kind: 'reward_reserve_hold', idempotencyKey: `rhold:${id}`, memo: `Réserve affectée à la demande #${id}`,
    from: 'sys:xtr:reward_reserve', to: 'sys:xtr:pending_rewards', amount: stars,
  });
  await client.query(
    `UPDATE reward_requests SET status='approved', stars_amount=$2, decided_by=$3, updated_at=now() WHERE id=$1`, [id, stars, adminId]);
  await audit.log(client, { actorType: 'admin', actorId: adminId, action: 'reward.approve', targetType: 'reward_request', targetId: id, after: { stars, rate }, ledgerTxId: txId });
  await notify(client, r.user_id, 'reward', '🎁 Demande approuvée', `${stars} ⭐ réservées pour toi. Tu seras notifié dès la distribution confirmée.`);
  return { status: 'approved', stars };
}

async function adminReject(client, adminId, id, reason) {
  const why = parse(z.string().trim().min(3).max(300), reason);
  const r = await lockRequest(client, id);
  if (!['pending', 'reviewing', 'approved'].includes(r.status)) throw new AppError('BAD_STATUS', `Statut actuel : ${r.status}.`);
  if (r.status === 'approved') {
    await ledger.transfer(client, {
      kind: 'reward_reserve_release', idempotencyKey: `rrelease:${id}`, memo: `Libération de la réserve (#${id})`,
      from: 'sys:xtr:pending_rewards', to: 'sys:xtr:reward_reserve', amount: Number(r.stars_amount),
    });
  }
  await unlockPoints(client, r, `runlock:${id}`);
  await client.query(
    `UPDATE reward_requests SET status='rejected', decision_reason=$2, decided_by=$3, updated_at=now() WHERE id=$1`, [id, why, adminId]);
  await audit.log(client, { actorType: 'admin', actorId: adminId, action: 'reward.reject', targetType: 'reward_request', targetId: id, reason: why });
  await notify(client, r.user_id, 'reward', '🎁 Demande refusée', `Motif : ${why}. Tes points t’ont été restitués.`);
  return { status: 'rejected' };
}

/**
 * Marque comme distribuée UNIQUEMENT avec la référence de preuve d'un mécanisme officiel Telegram
 * (ex. identifiant d'un cadeau envoyé, d'un giveaway…). Sans preuve, rien n'est affiché comme payé.
 */
async function adminMarkDistributed(client, adminId, id, proof) {
  const ref = parse(z.string().trim().min(4).max(200), proof);
  if (!(await settings.get(client, 'rewards_distribution_enabled', false))) {
    throw new AppError('DISTRIBUTION_DISABLED', 'La distribution est désactivée dans les paramètres.');
  }
  const r = await lockRequest(client, id);
  if (r.status !== 'approved') throw new AppError('BAD_STATUS', `Statut actuel : ${r.status}.`);
  const { txId } = await ledger.post(client, {
    kind: 'reward_distributed', idempotencyKey: `rdist:${id}`, memo: `Récompense #${id} distribuée`,
    metadata: { proof: ref },
    entries: [
      { account: 'sys:xtr:pending_rewards', amount: -Number(r.stars_amount) },
      { account: 'sys:xtr:distributed_rewards', amount: Number(r.stars_amount) },
      { account: 'sys:rp:locked', amount: -Number(r.points) },
      { account: 'sys:rp:burn', amount: Number(r.points) },
    ],
  });
  await client.query(
    `UPDATE reward_requests SET status='distributed', proof_reference=$2, decided_by=$3, updated_at=now() WHERE id=$1`, [id, ref, adminId]);
  await audit.log(client, { actorType: 'admin', actorId: adminId, action: 'reward.distributed', targetType: 'reward_request', targetId: id, after: { proof: ref, stars: r.stars_amount }, ledgerTxId: txId });
  await notify(client, r.user_id, 'reward', '🎉 Récompense distribuée', `${r.stars_amount} ⭐ t’ont été distribuées.`);
  return { status: 'distributed' };
}

/** Affecte des Stars réellement encaissées (part nette) à la réserve de récompenses. */
async function adminAllocateReserve(client, adminId, amount, reason) {
  const n = parse(z.coerce.number().int().positive(), amount);
  const why = parse(z.string().trim().min(3).max(300), reason);
  const { txId } = await ledger.transfer(client, {
    kind: 'reserve_allocation', idempotencyKey: `ralloc:${require('crypto').randomUUID()}`, memo: why,
    from: 'sys:xtr:revenue', to: 'sys:xtr:reward_reserve', amount: n,
  });
  await audit.log(client, { actorType: 'admin', actorId: adminId, action: 'reserve.allocate', after: { amount: n }, reason: why, ledgerTxId: txId });
  return { ok: true };
}

module.exports = { status, request, cancel, adminReview, adminApprove, adminReject, adminMarkDistributed, adminAllocateReserve };
