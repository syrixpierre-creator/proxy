'use strict';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://postgres@localhost:55432/bf_test';
process.env.BOT_TOKEN = '123456:TEST_TOKEN_for_unit_tests_only';
process.env.ADMIN_TELEGRAM_IDS = '999000';
process.env.VIRTUAL_DAY_MS = String(24 * 3600 * 1000);
const { pool } = require('../src/db/pool');
const { migrate } = require('../src/db/migrate');
const { createApp } = require('../src/app');
const { signInitData } = require('../src/lib/telegramAuth');

async function resetDb() {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate();
}

function fakeTelegram() {
  const calls = [];
  return {
    calls,
    createInvoiceLink: async (...args) => { calls.push(['createInvoiceLink', ...args]); return 'https://t.me/$invoice-test'; },
    refundStarPayment: async (...args) => { calls.push(['refundStarPayment', ...args]); return true; },
    getMyStarBalance: async () => ({ amount: 42 }),
  };
}

async function startServer(telegram = fakeTelegram()) {
  const app = createApp({ telegram });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const client = (tgUser) => {
    const initData = signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: tgUser }, process.env.BOT_TOKEN);
    const call = async (method, path, body) => {
      const res = await fetch(base + path, {
        method, headers: { authorization: `tma ${initData}`, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const json = await res.json();
      return { status: res.status, body: json };
    };
    return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b ?? {}), patch: (p, b) => call('PATCH', p, b), put: (p, b) => call('PUT', p, b) };
  };
  return { server, base, client, telegram, close: () => new Promise((r) => server.close(r)) };
}

async function register(api, pseudonym, cityId = 1) {
  const r = await api.post('/register', { firstName: 'Léa', lastName: 'Martin', pseudonym, cityId, acceptTerms: true });
  if (r.status !== 200) throw new Error(JSON.stringify(r.body));
  return r.body;
}

/** Vérifie l'invariant comptable : chaque transaction est équilibrée par devise et les soldes = somme des écritures. */
async function assertLedgerConsistent(assert) {
  const { rows: unbalanced } = await pool.query(
    `SELECT e.tx_id, a.currency, SUM(e.amount) s FROM ledger_entries e JOIN accounts a ON a.id=e.account_id
      GROUP BY e.tx_id, a.currency HAVING SUM(e.amount) <> 0`);
  assert.deepStrictEqual(unbalanced, []);
  const { rows: drift } = await pool.query(
    `SELECT a.code FROM accounts a LEFT JOIN (SELECT account_id, SUM(amount) s FROM ledger_entries GROUP BY account_id) x
       ON x.account_id=a.id WHERE a.balance <> COALESCE(x.s,0)`);
  assert.deepStrictEqual(drift, []);
}

module.exports = { pool, resetDb, startServer, register, fakeTelegram, assertLedgerConsistent };
