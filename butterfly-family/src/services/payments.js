'use strict';
// Paiements numériques en Telegram Stars (devise XTR), conformément aux règles Telegram :
// facture -> pre_checkout_query (validation) -> successful_payment (confirmation serveur).
// Rien n'est accordé ni comptabilisé avant la confirmation du paiement par Telegram.
const crypto = require('crypto');
const config = require('../config');
const { AppError } = require('../lib/errors');
const { computeCommission } = require('../lib/commission');
const ledger = require('./ledger');
const audit = require('./audit');
const { notify } = require('./notifications');

function presentProduct(p) {
  const rate = p.commission_eligible ? config.commissionRateBps : 0;
  const c = computeCommission(p.price_stars, rate);
  return {
    code: p.code, category: p.category, title: p.title, description: p.description,
    priceStars: p.price_stars, durationDays: p.duration_days,
    commission: { rateBps: rate, stars: c.commission, net: c.net },
  };
}

async function listProducts(client) {
  const { rows } = await client.query('SELECT * FROM products WHERE active ORDER BY sort');
  return rows.map(presentProduct);
}

/** Crée une facture Stars. telegram = API du bot (createInvoiceLink). */
async function createInvoice(client, telegram, user, productCode) {
  const { rows: [p] } = await client.query('SELECT * FROM products WHERE code=$1 AND active', [productCode]);
  if (!p) throw new AppError('NOT_FOUND', 'Produit indisponible.', 404);
  if (user.status !== 'active') throw new AppError('SUSPENDED', 'Compte suspendu.', 403);
  const rate = p.commission_eligible ? config.commissionRateBps : 0;
  const c = computeCommission(p.price_stars, rate);
  const payload = `bf:${crypto.randomUUID()}`;
  await client.query(
    `INSERT INTO payment_transactions(user_id, product_code, amount_stars, commission_rate_bps, commission_stars, invoice_payload)
     VALUES ($1,$2,$3,$4,$5,$6)`, [user.id, p.code, p.price_stars, rate, c.commission, payload]);
  const link = await telegram.createInvoiceLink(
    p.title.slice(0, 32), p.description.slice(0, 255), payload, '', 'XTR',
    [{ label: p.title.slice(0, 32), amount: p.price_stars }]);
  return { link, payload, product: presentProduct(p) };
}

/** Réponse à pre_checkout_query : renvoie null si OK, sinon un message d'erreur pour l'utilisateur. */
async function validatePreCheckout(client, { payload, currency, totalAmount, telegramId }) {
  const { rows: [pt] } = await client.query(
    `SELECT pt.*, u.telegram_id, u.status AS user_status, p.active FROM payment_transactions pt
       JOIN users u ON u.id=pt.user_id JOIN products p ON p.code=pt.product_code WHERE pt.invoice_payload=$1`, [payload]);
  if (!pt) return 'Facture inconnue.';
  if (pt.status !== 'created') return 'Cette facture a déjà été réglée.';
  if (currency !== 'XTR' || totalAmount !== pt.amount_stars) return 'Montant invalide.';
  if (Number(pt.telegram_id) !== Number(telegramId)) return 'Cette facture appartient à un autre compte.';
  if (pt.user_status !== 'active') return 'Compte suspendu.';
  if (!pt.active) return 'Produit retiré de la vente.';
  return null;
}

/** Applique un paiement confirmé par Telegram. Idempotent (charge id unique + clé de registre). */
async function confirmPayment(client, { payload, currency, totalAmount, chargeId, telegramId }) {
  const { rows: [pt] } = await client.query(
    `SELECT pt.*, u.telegram_id FROM payment_transactions pt JOIN users u ON u.id=pt.user_id
      WHERE pt.invoice_payload=$1 FOR UPDATE OF pt`, [payload]);
  if (!pt) throw new AppError('NOT_FOUND', `Paiement inconnu : ${payload}`, 404);
  if (pt.status !== 'created') return { duplicate: true, paymentId: pt.id };
  if (currency !== 'XTR' || totalAmount !== pt.amount_stars || Number(pt.telegram_id) !== Number(telegramId)) {
    // Ne devrait jamais arriver après pre_checkout : on journalise sans rien accorder.
    await audit.log(client, { actorType: 'system', action: 'payment.mismatch', targetType: 'payment', targetId: pt.id,
      after: { currency, totalAmount, chargeId, telegramId } });
    throw new AppError('PAYMENT_MISMATCH', 'Paiement incohérent', 400);
  }
  const { rows: [p] } = await client.query('SELECT * FROM products WHERE code=$1', [pt.product_code]);
  const c = computeCommission(pt.amount_stars, pt.commission_rate_bps);

  const { txId } = await ledger.post(client, {
    kind: 'stars_payment', idempotencyKey: `payment:${pt.id}`, memo: `⭐ ${p.title}`,
    metadata: { paymentId: pt.id, chargeId },
    entries: [
      { account: 'sys:xtr:telegram', amount: -c.gross },
      { account: 'sys:xtr:commission', amount: c.commission },
      { account: 'sys:xtr:revenue', amount: c.net },
    ],
  });
  await client.query(
    `UPDATE payment_transactions SET status='paid', telegram_payment_charge_id=$2, paid_at=now(), ledger_tx_id=$3 WHERE id=$1`,
    [pt.id, chargeId, txId]);
  await client.query(
    `INSERT INTO commission_records(payment_id, category, gross_stars, rate_bps, commission_stars, net_stars)
     VALUES ($1,$2,$3,$4,$5,$6)`, [pt.id, p.category, c.gross, c.rateBps, c.commission, c.net]);

  // Octroi des avantages achetés
  if (p.grants.tier && p.duration_days) {
    const { rows: [last] } = await client.query(
      `SELECT max(ends_at) AS ends FROM subscriptions WHERE user_id=$1 AND revoked_at IS NULL AND ends_at > now()`, [pt.user_id]);
    const start = last && last.ends ? new Date(last.ends) : new Date();
    const end = new Date(start.getTime() + p.duration_days * 86400000);
    await client.query(
      `INSERT INTO subscriptions(user_id, tier, starts_at, ends_at, payment_id) VALUES ($1,$2,$3,$4,$5)`,
      [pt.user_id, p.grants.tier, start, end, pt.id]);
  }
  if (p.grants.cosmetic) {
    await client.query(
      `INSERT INTO cosmetics_owned(user_id, item_code, payment_id) VALUES ($1,$2,$3)
       ON CONFLICT (user_id, item_code) DO UPDATE SET revoked_at=NULL, payment_id=EXCLUDED.payment_id`,
      [pt.user_id, p.grants.cosmetic, pt.id]);
  }
  await audit.log(client, { actorType: 'user', actorId: telegramId, action: 'payment.paid', targetType: 'payment', targetId: pt.id,
    after: { product: p.code, stars: c.gross, commission: c.commission, chargeId }, ledgerTxId: txId });
  await notify(client, pt.user_id, 'payment', '⭐ Paiement confirmé', `${p.title} — ${c.gross} ⭐. Merci !`);
  return { duplicate: false, paymentId: pt.id };
}

/**
 * Contre-passe un paiement remboursé : écritures inverses, commission annulée, avantages retirés.
 * La part nette est reprise sur le revenu, puis sur la réserve ; tout reste non couvert est
 * isolé dans sys:xtr:refund_deficit pour être visible dans le tableau de bord.
 */
async function reverseRefund(client, pt, actor) {
  const c = computeCommission(pt.amount_stars, pt.commission_rate_bps);
  const revenue = await ledger.balanceOf(client, 'sys:xtr:revenue');
  const reserve = await ledger.balanceOf(client, 'sys:xtr:reward_reserve');
  const fromRevenue = Math.min(revenue, c.net);
  const fromReserve = Math.min(reserve, c.net - fromRevenue);
  const deficit = c.net - fromRevenue - fromReserve;
  const { txId } = await ledger.post(client, {
    kind: 'stars_refund', idempotencyKey: `refund:${pt.id}`, memo: `↩️ Remboursement paiement #${pt.id}`,
    entries: [
      { account: 'sys:xtr:telegram', amount: c.gross },
      { account: 'sys:xtr:commission', amount: -c.commission },
      { account: 'sys:xtr:revenue', amount: -fromRevenue },
      { account: 'sys:xtr:reward_reserve', amount: -fromReserve },
      { account: 'sys:xtr:refund_deficit', amount: -deficit },
    ],
  });
  await client.query(`UPDATE payment_transactions SET status='refunded', refunded_at=now() WHERE id=$1`, [pt.id]);
  await client.query(`UPDATE commission_records SET reversed_at=now() WHERE payment_id=$1`, [pt.id]);
  await client.query(`UPDATE subscriptions SET revoked_at=now() WHERE payment_id=$1`, [pt.id]);
  await client.query(`UPDATE cosmetics_owned SET revoked_at=now() WHERE payment_id=$1`, [pt.id]);
  await audit.log(client, { ...actor, action: 'payment.refunded', targetType: 'payment', targetId: pt.id,
    after: { stars: c.gross, fromRevenue, fromReserve, deficit }, ledgerTxId: txId });
  await notify(client, pt.user_id, 'payment', '↩️ Paiement remboursé', `${c.gross} ⭐ remboursées. Les avantages associés ont été retirés.`);
  return { refunded: true, deficit };
}

/** Remboursement demandé par un administrateur : appelle Telegram puis contre-passe. */
async function adminRefund(client, telegram, adminId, paymentId, reason) {
  if (!reason || String(reason).trim().length < 3) throw new AppError('VALIDATION', 'Motif requis.');
  const { rows: [pt] } = await client.query(
    `SELECT pt.*, u.telegram_id FROM payment_transactions pt JOIN users u ON u.id=pt.user_id WHERE pt.id=$1 FOR UPDATE OF pt`, [paymentId]);
  if (!pt) throw new AppError('NOT_FOUND', 'Paiement introuvable.', 404);
  if (pt.status !== 'paid') throw new AppError('BAD_STATUS', `Statut actuel : ${pt.status}.`);
  await telegram.refundStarPayment(Number(pt.telegram_id), pt.telegram_payment_charge_id);
  return reverseRefund(client, pt, { actorType: 'admin', actorId: adminId, reason: String(reason).trim() });
}

/** Remboursement signalé par Telegram (mise à jour refunded_payment). */
async function onRefundedPayment(client, { payload, chargeId }) {
  const { rows: [pt] } = await client.query(
    `SELECT pt.*, u.telegram_id FROM payment_transactions pt JOIN users u ON u.id=pt.user_id
      WHERE pt.invoice_payload=$1 OR pt.telegram_payment_charge_id=$2 FOR UPDATE OF pt`, [payload, chargeId]);
  if (!pt || pt.status !== 'paid') return { refunded: false };
  return reverseRefund(client, pt, { actorType: 'system', reason: 'refunded_payment Telegram' });
}

module.exports = { listProducts, createInvoice, validatePreCheckout, confirmPayment, adminRefund, onRefundedPayment, presentProduct };
