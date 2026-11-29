'use strict';
const crypto = require('crypto');
const config = require('../config');
const { AppError } = require('../lib/errors');
const { parse, amount: amountSchema, z } = require('../lib/validate');
const { dayStart } = require('../lib/time');
const ledger = require('./ledger');
const audit = require('./audit');
const missions = require('./missions');
const { notify } = require('./notifications');

const code = ledger.citizenAccountCode;

async function summary(client, citizen) {
  const { rows } = await client.query(
    `SELECT id, kind, currency, balance FROM accounts WHERE owner_type='citizen' AND owner_id=$1`, [citizen.id]);
  const by = Object.fromEntries(rows.map((r) => [r.kind, r]));
  const sentToday = await sentSince(client, citizen.id, dayStart());
  const e = config.economy;
  return {
    wallet: by.wallet.balance,
    savings: by.savings.balance,
    points: by.points.balance,
    rules: {
      transferFeeBps: e.transferFeeBps, transferMinFee: e.transferMinFee,
      transferDailyLimit: e.transferDailyLimit, transferredToday: sentToday,
      savingsDailyInterestBps: e.savingsDailyInterestBps, savingsInterestCap: e.savingsInterestCap,
    },
    history: await ledger.history(client, rows.map((r) => r.id), 40),
  };
}

async function sentSince(client, citizenId, since) {
  const { rows: [r] } = await client.query(
    `SELECT COALESCE(SUM(-e.amount),0)::bigint AS s FROM ledger_entries e
       JOIN accounts a ON a.id=e.account_id JOIN ledger_transactions t ON t.id=e.tx_id
      WHERE a.code=$1 AND t.kind='p2p_transfer' AND e.amount < 0 AND e.created_at >= $2`,
    [code(citizenId, 'wallet'), since]);
  // la somme inclut les frais ; on la compare au plafond, ce qui reste conservateur
  return Number(r.s);
}

async function deposit(client, citizen, input) {
  const amount = parse(amountSchema, input);
  await ledger.transfer(client, {
    kind: 'savings_deposit', idempotencyKey: `dep:${crypto.randomUUID()}`, memo: '🏦 Dépôt sur l’épargne',
    from: code(citizen.id, 'wallet'), to: code(citizen.id, 'savings'), amount,
  });
  await missions.track(client, citizen.id, 'savings_deposit');
  return { ok: true };
}

async function withdraw(client, citizen, input) {
  const amount = parse(amountSchema, input);
  await ledger.transfer(client, {
    kind: 'savings_withdraw', idempotencyKey: `wd:${crypto.randomUUID()}`, memo: '🏦 Retrait de l’épargne',
    from: code(citizen.id, 'savings'), to: code(citizen.id, 'wallet'), amount,
  });
  return { ok: true };
}

const transferSchema = z.object({
  to: z.string().trim().min(3).max(20),
  amount: amountSchema,
  requestId: z.string().uuid(),
});

function transferFee(amount) {
  const e = config.economy;
  return Math.max(e.transferMinFee, Math.floor((amount * e.transferFeeBps) / 10000));
}

/** Virement entre citoyens. Frais détruits (anti-inflation). requestId côté client empêche les doublons. */
async function transfer(client, user, citizen, input) {
  const { to, amount, requestId } = parse(transferSchema, input);
  const { rows: [dest] } = await client.query(
    `SELECT c.id, c.pseudonym, u.id AS uid, u.status FROM citizens c JOIN users u ON u.id=c.user_id
      WHERE lower(c.pseudonym)=lower($1)`, [to]);
  if (!dest) throw new AppError('NOT_FOUND', 'Aucun citoyen avec ce pseudonyme.', 404);
  if (dest.id === citizen.id) throw new AppError('VALIDATION', 'Impossible de te virer de l’argent à toi-même.');
  if (dest.status !== 'active') throw new AppError('RECIPIENT_SUSPENDED', 'Ce compte ne peut pas recevoir de virement.');
  const fee = transferFee(amount);
  // Verrou du citoyen émetteur pour un contrôle de plafond cohérent
  await client.query('SELECT id FROM citizens WHERE id=$1 FOR UPDATE', [citizen.id]);
  const already = await sentSince(client, citizen.id, dayStart());
  if (already + amount + fee > config.economy.transferDailyLimit) {
    throw new AppError('DAILY_LIMIT', `Plafond journalier de ${config.economy.transferDailyLimit} BC atteint.`);
  }
  const { txId, duplicate } = await ledger.post(client, {
    kind: 'p2p_transfer', idempotencyKey: `p2p:${citizen.id}:${requestId}`,
    memo: `💸 Virement ${citizen.pseudonym} → ${dest.pseudonym}`, metadata: { from: citizen.id, to: dest.id, fee },
    entries: [
      { account: code(citizen.id, 'wallet'), amount: -(amount + fee) },
      { account: code(dest.id, 'wallet'), amount },
      { account: 'sys:bc:burn', amount: fee },
    ],
  });
  if (!duplicate) {
    await audit.log(client, { actorType: 'user', actorId: user.telegram_id, action: 'bank.transfer', targetType: 'citizen', targetId: dest.id, after: { amount, fee }, ledgerTxId: txId });
    await notify(client, dest.uid, 'transfer', '💸 Virement reçu', `${citizen.pseudonym} t’a envoyé ${amount} BC.`);
  }
  return { amount, fee, duplicate };
}

/** Intérêts journaliers de l'épargne (tâche planifiée, idempotente par compte et par jour). */
async function payInterest(client, periodKey) {
  const e = config.economy;
  const { rows } = await client.query(
    `SELECT id, code, owner_id, balance FROM accounts WHERE kind='savings' AND currency='BC' AND balance > 0`);
  let paid = 0;
  for (const a of rows) {
    const base = Math.min(a.balance, e.savingsInterestCap);
    const interest = Math.floor((base * e.savingsDailyInterestBps) / 10000);
    if (interest <= 0) continue;
    const r = await ledger.transfer(client, {
      kind: 'savings_interest', idempotencyKey: `interest:${a.id}:${periodKey}`, memo: '📈 Intérêts de l’épargne',
      from: 'sys:bc:mint', to: a.code, amount: interest,
    });
    if (!r.duplicate) paid++;
  }
  return paid;
}

module.exports = { summary, deposit, withdraw, transfer, transferFee, payInterest };
