'use strict';
// Registre comptable en partie double. SEUL point d'entrée pour modifier un solde.
const { AppError } = require('../lib/errors');

const citizenAccountCode = (citizenId, kind) => `citizen:${citizenId}:${kind}`;
const cityTreasuryCode = (cityId) => `city:${cityId}:treasury`;

async function createCitizenAccounts(client, citizenId) {
  const specs = [['wallet', 'BC'], ['savings', 'BC'], ['points', 'RP']];
  for (const [kind, currency] of specs) {
    await client.query(
      `INSERT INTO accounts(code, currency, kind, owner_type, owner_id)
       VALUES ($1,$2,$3,'citizen',$4) ON CONFLICT (code) DO NOTHING`,
      [citizenAccountCode(citizenId, kind), currency, kind, citizenId]);
  }
}

async function getAccount(client, code) {
  const { rows } = await client.query('SELECT * FROM accounts WHERE code=$1', [code]);
  if (!rows[0]) throw new AppError('ACCOUNT_NOT_FOUND', `Compte introuvable : ${code}`, 500);
  return rows[0];
}

async function balanceOf(client, code) {
  return (await getAccount(client, code)).balance;
}

/**
 * Publie une transaction. entries = [{ account: code, amount: entier signé }].
 * - Idempotente : une même idempotencyKey ne produit qu'une seule transaction.
 * - Équilibrée : la somme des montants par devise doit valoir 0.
 * - Atomique : doit être appelée dans une transaction SQL (client de withTx).
 * Retourne { txId, duplicate }.
 */
async function post(client, { kind, idempotencyKey, memo = '', metadata = {}, entries }) {
  if (!idempotencyKey) throw new Error('idempotencyKey requis');
  const clean = entries.filter((e) => e.amount !== 0);
  if (clean.length < 2) throw new Error('au moins deux écritures non nulles requises');
  for (const e of clean) {
    if (!Number.isSafeInteger(e.amount)) throw new Error(`montant non entier : ${e.amount}`);
  }

  const ins = await client.query(
    `INSERT INTO ledger_transactions(kind, idempotency_key, memo, metadata)
     VALUES ($1,$2,$3,$4) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
    [kind, idempotencyKey, memo, metadata]);
  if (!ins.rows[0]) {
    const { rows } = await client.query('SELECT id FROM ledger_transactions WHERE idempotency_key=$1', [idempotencyKey]);
    return { txId: rows[0].id, duplicate: true };
  }
  const txId = ins.rows[0].id;

  // Verrouille les comptes dans un ordre stable (évite les interblocages)
  const codes = [...new Set(clean.map((e) => e.account))].sort();
  const { rows: accts } = await client.query(
    'SELECT * FROM accounts WHERE code = ANY($1) ORDER BY id FOR UPDATE', [codes]);
  const byCode = new Map(accts.map((a) => [a.code, a]));
  for (const c of codes) if (!byCode.has(c)) throw new AppError('ACCOUNT_NOT_FOUND', `Compte introuvable : ${c}`, 500);

  const sums = {};
  for (const e of clean) {
    const a = byCode.get(e.account);
    sums[a.currency] = (sums[a.currency] || 0) + e.amount;
  }
  for (const [cur, s] of Object.entries(sums)) {
    if (s !== 0) throw new Error(`transaction déséquilibrée en ${cur} (${s})`);
  }

  for (const e of clean) {
    const a = byCode.get(e.account);
    const next = a.balance + e.amount;
    if (!a.allow_negative && next < 0) {
      throw new AppError('INSUFFICIENT_FUNDS', 'Solde insuffisant.', 400,
        { account: a.kind, currency: a.currency, available: a.balance, required: -e.amount });
    }
    a.balance = next;
    await client.query('UPDATE accounts SET balance=$2 WHERE id=$1', [a.id, next]);
    await client.query(
      'INSERT INTO ledger_entries(tx_id, account_id, amount, balance_after) VALUES ($1,$2,$3,$4)',
      [txId, a.id, e.amount, next]);
  }
  return { txId, duplicate: false };
}

/** Déplacement simple from -> to */
function transfer(client, { from, to, amount, ...rest }) {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new AppError('VALIDATION', 'Montant invalide.');
  return post(client, { ...rest, entries: [{ account: from, amount: -amount }, { account: to, amount }] });
}

async function history(client, accountIds, limit = 50) {
  const { rows } = await client.query(
    `SELECT e.id, e.amount, e.balance_after, e.created_at, a.kind AS account_kind, a.currency,
            t.kind AS tx_kind, t.memo
       FROM ledger_entries e
       JOIN accounts a ON a.id = e.account_id
       JOIN ledger_transactions t ON t.id = e.tx_id
      WHERE e.account_id = ANY($1)
      ORDER BY e.id DESC LIMIT $2`, [accountIds, limit]);
  return rows;
}

/** Masse monétaire BC réelle, calculée depuis le registre. */
async function bcSupply(client) {
  const { rows } = await client.query(
    `SELECT code, balance FROM accounts WHERE code IN ('sys:bc:mint','sys:bc:burn')`);
  const m = Object.fromEntries(rows.map((r) => [r.code, r.balance]));
  const issued = -(m['sys:bc:mint'] || 0);
  const destroyed = m['sys:bc:burn'] || 0;
  return { issued, destroyed, circulating: issued - destroyed };
}

module.exports = { post, transfer, history, getAccount, balanceOf, bcSupply, createCitizenAccounts, citizenAccountCode, cityTreasuryCode };
