'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { pool, resetDb, startServer, register, assertLedgerConsistent } = require('./helpers');
const { withTx } = require('../src/db/pool');
const payments = require('../src/services/payments');
const scheduler = require('../src/scheduler');

let srv;
const ADMIN = { id: 999000, first_name: 'Admin' };

test.before(async () => { await resetDb(); srv = await startServer(); });
test.after(async () => { await srv.close(); await pool.end(); });

test('authentification obligatoire et signature vérifiée', async () => {
  const r = await fetch(`${srv.base}/me`);
  assert.strictEqual(r.status, 401);
  const r2 = await fetch(`${srv.base}/me`, { headers: { authorization: 'tma user=%7B%22id%22%3A1%7D&hash=' + 'a'.repeat(64) } });
  assert.strictEqual(r2.status, 401);
});

test('inscription : profil, passeport, allocation de bienvenue', async () => {
  const api = srv.client({ id: 1001, first_name: 'Léa' });
  const before = await api.get('/me');
  assert.strictEqual(before.body.citizen, null);
  const me = await register(api, 'lea_m');
  assert.strictEqual(me.citizen.pseudonym, 'lea_m');
  assert.strictEqual(me.citizen.balances.wallet, 2000);
  assert.strictEqual(me.citizen.age, 18);
  assert.match(me.citizen.number, /^BF-\d{8}$/);
  const pass = await api.get('/passport');
  assert.match(pass.body.passport.number, /^[A-Z]{3}\d{7}$/);
  // doublon refusé
  const again = await api.post('/register', { firstName: 'X', lastName: 'Y', pseudonym: 'autre', cityId: 1, acceptTerms: true });
  assert.strictEqual(again.status, 409);
  // pseudonyme pris (insensible à la casse)
  const other = srv.client({ id: 1002 });
  const taken = await other.post('/register', { firstName: 'Tom', lastName: 'Roy', pseudonym: 'LEA_M', cityId: 2, acceptTerms: true });
  assert.strictEqual(taken.body.error, 'PSEUDONYM_TAKEN');
  // conditions non acceptées
  const noTerms = await other.post('/register', { firstName: 'Tom', lastName: 'Roy', pseudonym: 'tom', cityId: 2, acceptTerms: false });
  assert.strictEqual(noTerms.status, 400);
  await register(other, 'tom_r', 2);
  await assertLedgerConsistent(assert);
});

test('profil public respecte la confidentialité', async () => {
  const api = srv.client({ id: 1001 });
  const me = (await api.get('/me')).body;
  let p = (await srv.client({ id: 1002 }).get(`/citizens/${me.citizen.id}`)).body;
  assert.strictEqual(p.realName, null);
  await api.patch('/me/privacy', { show_real_name: true, show_city: false });
  p = (await srv.client({ id: 1002 }).get(`/citizens/${me.citizen.id}`)).body;
  assert.strictEqual(p.realName, 'Léa Martin');
  assert.strictEqual(p.city, null);
});

test('emploi : niveau requis, un seul service par jour, impôt versé à la ville', async () => {
  const api = srv.client({ id: 1001 });
  const offers = (await api.get('/jobs')).body;
  assert.ok(offers.offers.find((o) => o.code === 'medecin' && !o.eligible));
  assert.strictEqual((await api.post('/jobs/apply', { code: 'medecin' })).body.error, 'LEVEL_TOO_LOW');
  assert.strictEqual((await api.post('/jobs/apply', { code: 'employe' })).status, 200);
  assert.strictEqual((await api.post('/jobs/apply', { code: 'fonctionnaire' })).body.error, 'ALREADY_EMPLOYED');
  const s = await api.post('/jobs/shift');
  assert.strictEqual(s.status, 200);
  assert.deepStrictEqual([s.body.gross, s.body.tax, s.body.net], [300, 30, 270]);
  assert.strictEqual((await api.post('/jobs/shift')).body.error, 'ALREADY_WORKED');
  const me = (await api.get('/me')).body;
  assert.strictEqual(me.citizen.balances.wallet, 2270);
  const city = (await api.get(`/cities/${me.citizen.cityId}`)).body;
  assert.strictEqual(city.treasury, 30);
  assert.strictEqual(city.employed, 1);
  await assertLedgerConsistent(assert);
});

test('service : requêtes concurrentes → un seul salaire', async () => {
  const api = srv.client({ id: 1003 });
  await register(api, 'speedy', 3);
  await api.post('/jobs/apply', { code: 'employe' });
  const res = await Promise.all(Array.from({ length: 6 }, () => api.post('/jobs/shift')));
  assert.strictEqual(res.filter((r) => r.status === 200).length, 1);
  assert.strictEqual((await api.get('/me')).body.citizen.balances.wallet, 2270);
});

test('banque : épargne, virement avec frais détruits, idempotence, solde insuffisant', async () => {
  const lea = srv.client({ id: 1001 });
  assert.strictEqual((await lea.post('/bank/deposit', { amount: 1000 })).status, 200);
  assert.strictEqual((await lea.post('/bank/withdraw', { amount: 5000 })).body.error, 'INSUFFICIENT_FUNDS');
  const requestId = crypto.randomUUID();
  const t1 = await lea.post('/bank/transfer', { to: 'TOM_R', amount: 500, requestId });
  assert.strictEqual(t1.status, 200);
  assert.strictEqual(t1.body.fee, 5);
  const t2 = await lea.post('/bank/transfer', { to: 'tom_r', amount: 500, requestId });
  assert.strictEqual(t2.body.duplicate, true);
  const bank = (await lea.get('/bank')).body;
  assert.strictEqual(bank.wallet, 2270 - 1000 - 505);
  assert.strictEqual(bank.savings, 1000);
  assert.strictEqual((await srv.client({ id: 1002 }).get('/bank')).body.wallet, 2500);
  assert.strictEqual((await lea.post('/bank/transfer', { to: 'lea_m', amount: 5, requestId: crypto.randomUUID() })).status, 400);
  assert.strictEqual((await lea.post('/bank/transfer', { to: 'tom_r', amount: 999999, requestId: crypto.randomUUID() })).body.error, 'DAILY_LIMIT');
  const eco = (await lea.get('/economy')).body;
  assert.strictEqual(eco.supply.circulating, eco.holdings.wallets + eco.holdings.savings + eco.holdings.treasuries);
  await assertLedgerConsistent(assert);
});

test('missions : progression vérifiée côté serveur, récompense une seule fois', async () => {
  const lea = srv.client({ id: 1001 });
  let list = (await lea.get('/missions')).body;
  const work = list.find((m) => m.code === 'd_work');
  assert.strictEqual(work.claimable, true);
  assert.strictEqual(list.find((m) => m.code === 'd_meal').progress, 0);
  assert.strictEqual((await lea.post('/missions/d_meal/claim')).body.error, 'NOT_COMPLETED');
  const c1 = await lea.post('/missions/d_work/claim');
  assert.deepStrictEqual(c1.body, { rewardBc: 150, rewardPoints: 3 });
  assert.strictEqual((await lea.post('/missions/d_work/claim')).body.error, 'ALREADY_CLAIMED');
  // la consultation de sa ville compte une fois par jour
  const me = (await lea.get('/me')).body;
  await lea.get(`/cities/${me.citizen.cityId}`);
  await lea.get(`/cities/${me.citizen.cityId}`);
  list = (await lea.get('/missions')).body;
  assert.strictEqual(list.find((m) => m.code === 'd_city_view').progress, 1);
  assert.strictEqual(list.find((m) => m.code === 'd_save').claimable, true);
});

test('vie quotidienne : repas payant, repos avec délai', async () => {
  const lea = srv.client({ id: 1001 });
  await pool.query(`UPDATE citizens SET satiety=40 WHERE pseudonym='lea_m'`);
  const r = await lea.post('/life/meal');
  assert.strictEqual(r.status, 200);
  assert.ok(r.body.satiety >= 80);
  assert.strictEqual((await lea.post('/life/unknown')).status, 400);
  await pool.query(`UPDATE citizens SET energy=30 WHERE pseudonym='lea_m'`);
  assert.strictEqual((await lea.post('/life/rest')).status, 200);
  assert.strictEqual((await lea.post('/life/rest')).body.error, 'COOLDOWN');
});

test('paiement Stars : facture, pre-checkout, confirmation idempotente, commission, remboursement', async () => {
  const lea = srv.client({ id: 1001 });
  const shop = (await lea.get('/shop')).body;
  const premium = shop.products.find((p) => p.code === 'premium_30d');
  assert.deepStrictEqual(premium.commission, { rateBps: 2000, stars: 50, net: 200 });
  // avatar premium refusé avant achat
  assert.strictEqual((await lea.patch('/me/avatar', { avatar: '👑' })).body.error, 'PREMIUM_REQUIRED');

  const inv = await lea.post('/shop/premium_30d/invoice');
  assert.strictEqual(inv.status, 200);
  const call = srv.telegram.calls.find((c) => c[0] === 'createInvoiceLink');
  assert.strictEqual(call[5], 'XTR');
  assert.strictEqual(call[4], '');
  const payload = inv.body.payload;

  assert.strictEqual(await payments.validatePreCheckout(pool, { payload, currency: 'XTR', totalAmount: 250, telegramId: 1001 }), null);
  assert.ok(await payments.validatePreCheckout(pool, { payload, currency: 'XTR', totalAmount: 1, telegramId: 1001 }));
  assert.ok(await payments.validatePreCheckout(pool, { payload, currency: 'XTR', totalAmount: 250, telegramId: 1002 }));

  // Avant confirmation : rien n'est accordé
  assert.strictEqual((await lea.get('/me')).body.tier.tier, 'free');
  const pay = { payload, currency: 'XTR', totalAmount: 250, chargeId: 'charge_1', telegramId: 1001 };
  const r1 = await withTx((c) => payments.confirmPayment(c, pay));
  const r2 = await withTx((c) => payments.confirmPayment(c, pay));
  assert.strictEqual(r1.duplicate, false);
  assert.strictEqual(r2.duplicate, true);
  assert.strictEqual((await lea.get('/me')).body.tier.tier, 'premium');
  assert.strictEqual((await lea.patch('/me/avatar', { avatar: '👑' })).status, 200);
  const { rows: [cr] } = await pool.query('SELECT * FROM commission_records');
  assert.deepStrictEqual([cr.gross_stars, cr.commission_stars, cr.net_stars], [250, 50, 200]);

  const admin = srv.client(ADMIN);
  let ov = (await admin.get('/admin/overview')).body;
  assert.strictEqual(ov.finance.ledger.BOT_STARS_REVENUE, 250);
  assert.strictEqual(ov.finance.ledger.commission, 50);
  assert.strictEqual(ov.finance.botStarBalance, 42);
  assert.strictEqual(ov.finance.declaredCapital.verified, false);

  const pid = (await admin.get('/admin/payments')).body[0].id;
  assert.strictEqual((await admin.post(`/admin/payments/${pid}/refund`, { reason: 'test remboursement' })).status, 200);
  assert.ok(srv.telegram.calls.find((c) => c[0] === 'refundStarPayment' && c[1] === 1001 && c[2] === 'charge_1'));
  assert.strictEqual((await lea.get('/me')).body.tier.tier, 'free');
  ov = (await admin.get('/admin/overview')).body;
  assert.strictEqual(ov.finance.ledger.BOT_STARS_REVENUE, 0);
  assert.strictEqual(ov.finance.commissionStars, 0);
  assert.strictEqual((await admin.post(`/admin/payments/${pid}/refund`, { reason: 'encore' })).body.error, 'BAD_STATUS');
  await assertLedgerConsistent(assert);
});

test('récompenses : seuil, ancienneté, taux, réserve, preuve de distribution', async () => {
  const lea = srv.client({ id: 1001 });
  const admin = srv.client(ADMIN);
  // Donne des points via le registre (simule des missions accomplies)
  await withTx(async (c) => {
    const ledger = require('../src/services/ledger');
    const { rows: [ci] } = await c.query(`SELECT id FROM citizens WHERE pseudonym='lea_m'`);
    await ledger.transfer(c, { kind: 'test', idempotencyKey: 'test:pts', from: 'sys:rp:mint', to: `citizen:${ci.id}:points`, amount: 100 });
  });
  assert.strictEqual((await lea.post('/rewards/request', { points: 49 })).status, 400);
  assert.strictEqual((await lea.post('/rewards/request', { points: 60 })).body.error, 'ACCOUNT_TOO_NEW');
  await pool.query(`UPDATE citizens SET created_at = now() - interval '8 days' WHERE pseudonym='lea_m'`);
  const req = await lea.post('/rewards/request', { points: 60 });
  assert.strictEqual(req.status, 200);
  assert.strictEqual((await lea.post('/rewards/request', { points: 50 })).body.error, 'REQUEST_OPEN');
  let st = (await lea.get('/rewards')).body;
  assert.ok(st.points >= 40);
  const id = req.body.id;

  // Pas de taux défini → approbation impossible
  assert.strictEqual((await admin.post(`/admin/rewards/${id}/approve`)).body.error, 'RATE_UNDEFINED');
  assert.strictEqual((await admin.put('/admin/settings/reward_points_per_star', { value: 10, reason: 'mécanisme vérifié' })).status, 200);
  // Réserve vide → approbation impossible
  assert.strictEqual((await admin.post(`/admin/rewards/${id}/approve`)).body.error, 'RESERVE_INSUFFICIENT');
  // Allouer une réserve exige des Stars réellement encaissées
  assert.strictEqual((await admin.post('/admin/reserve/allocate', { amount: 10, reason: 'réserve' })).body.error, 'INSUFFICIENT_FUNDS');

  // Un vrai paiement encaissé (Tom achète le cadre doré)
  const tom = srv.client({ id: 1002 });
  const inv = await tom.post('/shop/frame_gold/invoice');
  await withTx((c) => payments.confirmPayment(c, { payload: inv.body.payload, currency: 'XTR', totalAmount: 50, chargeId: 'charge_2', telegramId: 1002 }));
  assert.strictEqual((await admin.post('/admin/reserve/allocate', { amount: 40, reason: 'réserve récompenses' })).status, 200);
  const ap = await admin.post(`/admin/rewards/${id}/approve`);
  assert.deepStrictEqual(ap.body, { status: 'approved', stars: 6 });
  st = (await lea.get('/rewards')).body;
  assert.strictEqual(st.openRequest.status, 'approved');

  // Distribution désactivée → refusée ; sans preuve → refusée
  assert.strictEqual((await admin.post(`/admin/rewards/${id}/distributed`, { proof: 'gift:abc123' })).body.error, 'DISTRIBUTION_DISABLED');
  await admin.put('/admin/settings/rewards_distribution_enabled', { value: true, reason: 'ouverture' });
  assert.strictEqual((await admin.post(`/admin/rewards/${id}/distributed`, { proof: '' })).status, 400);
  assert.strictEqual((await admin.post(`/admin/rewards/${id}/distributed`, { proof: 'gift:abc123' })).status, 200);
  const ov = (await admin.get('/admin/overview')).body.finance.ledger;
  assert.deepStrictEqual([ov.REWARD_RESERVE, ov.PENDING_REWARDS, ov.DISTRIBUTED_REWARDS], [34, 0, 6]);
  await assertLedgerConsistent(assert);
});

test('administration : accès réservé, suspension tracée, audit immuable', async () => {
  const lea = srv.client({ id: 1001 });
  assert.strictEqual((await lea.get('/admin/overview')).status, 403);
  const admin = srv.client(ADMIN);
  const found = (await admin.get('/admin/citizens?q=tom')).body;
  assert.strictEqual(found[0].pseudonym, 'tom_r');
  assert.strictEqual((await admin.post(`/admin/citizens/${found[0].id}/suspend`, { reason: 'multi-comptes' })).status, 200);
  const tom = srv.client({ id: 1002 });
  assert.strictEqual((await tom.post('/jobs/apply', { code: 'employe' })).body.error, 'SUSPENDED');
  assert.strictEqual((await tom.get('/me')).status, 200);
  // un suspendu ne reçoit pas de virement
  assert.strictEqual((await lea.post('/bank/transfer', { to: 'tom_r', amount: 10, requestId: crypto.randomUUID() })).body.error, 'RECIPIENT_SUSPENDED');
  const audit = (await admin.get('/admin/audit')).body;
  assert.ok(audit.find((a) => a.action === 'user.suspend' && a.reason === 'multi-comptes'));
  await assert.rejects(pool.query('UPDATE audit_logs SET reason=$1', ['x']), /ajout seul/);
  await assert.rejects(pool.query('DELETE FROM audit_logs'), /ajout seul/);
  await assert.rejects(pool.query('DELETE FROM ledger_entries'), /ajout seul/);
});

test('déménagement : frais, historique, fin de l’emploi public, délai', async () => {
  const lea = srv.client({ id: 1001 });
  const r = await lea.post('/residence/move', { cityId: 5 });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.jobEnded, true);
  assert.strictEqual((await lea.post('/residence/move', { cityId: 6 })).body.error, 'MOVE_COOLDOWN');
  const pass = (await lea.get('/passport')).body;
  assert.strictEqual(pass.residences.length, 2);
  assert.strictEqual((await lea.get('/me')).body.citizen.cityId, 5);
});

test('planificateur : intérêts idempotents', async () => {
  const lea = srv.client({ id: 1001 });
  const before = (await lea.get('/bank')).body.savings;
  await scheduler.tick();
  await scheduler.tick();
  const after = (await lea.get('/bank')).body.savings;
  assert.strictEqual(after - before, Math.floor((before * 20) / 10000));
  const { rows } = await pool.query(`SELECT * FROM job_runs WHERE job='savings_interest'`);
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].status, 'done');
  await assertLedgerConsistent(assert);
});

test('classements calculés sur des données réelles', async () => {
  const lb = (await srv.client({ id: 1001 }).get('/leaderboards')).body;
  assert.ok(lb.topLevel.length >= 1);
  assert.ok(!lb.topLevel.find((c) => c.pseudonym === 'tom_r'), 'les comptes suspendus sont exclus');
});
