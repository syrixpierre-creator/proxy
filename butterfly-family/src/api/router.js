'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const config = require('../config');
const { pool, withTx } = require('../db/pool');
const { AppError } = require('../lib/errors');
const { validateInitData } = require('../lib/telegramAuth');
const { dayKey } = require('../lib/time');
const citizens = require('../services/citizens');
const world = require('../services/world');
const bank = require('../services/bank');
const jobs = require('../services/jobs');
const life = require('../services/life');
const missions = require('../services/missions');
const rewards = require('../services/rewards');
const payments = require('../services/payments');
const notifications = require('../services/notifications');
const admin = require('../services/admin');
const settings = require('../services/settings');
const ledger = require('../services/ledger');

function createApiRouter({ telegram }) {
  const r = express.Router();
  r.use(express.json({ limit: '32kb' }));

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).then((data) => {
    if (!res.headersSent) res.json(data ?? { ok: true });
  }).catch(next);

  // ── Public ──
  r.get('/health', wrap(async () => {
    await pool.query('SELECT 1');
    return { status: 'ok', time: new Date().toISOString() };
  }));
  r.get('/public/config', wrap(async () => ({
    appName: config.appName, supportUrl: config.supportUrl, virtualDayMs: config.virtualDayMs,
    rewardMinPoints: config.rewardMinPoints, commissionRateBps: config.commissionRateBps,
  })));

  // ── Authentification : initData Telegram signé, vérifié côté serveur ──
  const auth = async (req, res, next) => {
    try {
      const h = req.get('authorization') || '';
      if (!h.startsWith('tma ')) throw new AppError('UNAUTHORIZED', 'Authentification Telegram requise.', 401);
      let data;
      try {
        data = validateInitData(h.slice(4), config.botToken, { maxAgeSec: config.initDataMaxAgeSec });
      } catch (e) {
        throw new AppError('UNAUTHORIZED', `Session Telegram invalide (${e.message}). Rouvre la Mini App.`, 401);
      }
      req.tg = data.user;
      req.user = await citizens.upsertUser(pool, data.user);
      req.isAdmin = config.isAdmin(data.user.id);
      next();
    } catch (e) {
      next(e);
    }
  };

  const limiter = rateLimit({
    windowMs: 60_000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false,
    keyGenerator: (req) => (req.tg ? `u:${req.tg.id}` : req.ip),
    handler: (req, res) => res.status(429).json({ error: 'RATE_LIMITED', message: 'Trop de requêtes, patiente un instant.' }),
  });

  const api = express.Router();
  api.use(auth, limiter);

  // Mutation interdite aux comptes suspendus et pendant la maintenance (sauf admin)
  api.use(async (req, res, next) => {
    try {
      if (req.method !== 'GET' && !req.isAdmin) {
        if (req.user.status !== 'active') throw new AppError('SUSPENDED', `Compte suspendu : ${req.user.suspended_reason || ''}`, 403);
        if (await settings.get(pool, 'maintenance', false)) throw new AppError('MAINTENANCE', 'Maintenance en cours, réessaie plus tard.', 503);
      }
      next();
    } catch (e) {
      next(e);
    }
  });

  // Exécute une action d'un citoyen dans une transaction, avec verrou sur sa ligne.
  const asCitizen = (fn) => wrap((req) => withTx(async (client) => {
    const c = await citizens.requireCitizen(client, req.user.id, { forUpdate: true });
    return fn(client, c, req);
  }));

  api.get('/me', wrap((req) => citizens.getMe(pool, req.user)));
  api.post('/register', wrap(async (req) => {
    await withTx((client) => citizens.register(client, req.tg, req.body));
    return citizens.getMe(pool, req.user);
  }));
  api.patch('/me/privacy', wrap((req) => withTx((c) => citizens.updatePrivacy(c, req.user, req.body))));
  api.patch('/me/avatar', wrap((req) => withTx((c) => citizens.updateAvatar(c, req.user, req.body && req.body.avatar))));
  api.patch('/me/notifications', wrap(async (req) => {
    const enabled = Boolean(req.body && req.body.enabled);
    await pool.query('UPDATE users SET notify_enabled=$2 WHERE id=$1', [req.user.id, enabled]);
    return { enabled };
  }));
  api.get('/avatars', wrap(() => ({ free: citizens.FREE_AVATARS, premium: citizens.PREMIUM_AVATARS })));
  api.get('/passport', wrap((req) => citizens.passport(pool, req.user)));
  api.post('/residence/move', wrap((req) => withTx((c) => citizens.moveResidence(c, req.user, req.body && req.body.cityId))));
  api.get('/citizens/:id', wrap((req) => citizens.publicProfile(pool, Number.parseInt(req.params.id, 10) || 0)));

  // Monde
  api.get('/world', wrap(() => world.overview(pool)));
  api.get('/cities/:id', wrap(async (req) => {
    const detail = await world.cityDetail(pool, req.params.id);
    const me = await citizens.getCitizenByUserId(pool, req.user.id);
    if (me && me.residence_city_id === detail.id) {
      await withTx((c) => missions.track(c, me.id, 'city_view', `city_view:${me.id}:${dayKey()}`));
    }
    return detail;
  }));
  api.get('/economy', wrap(() => world.economy(pool)));
  api.get('/leaderboards', wrap(() => world.leaderboards(pool)));

  // Banque
  api.get('/bank', wrap(async (req) => bank.summary(pool, await citizens.requireCitizen(pool, req.user.id))));
  api.post('/bank/deposit', asCitizen((client, c, req) => bank.deposit(client, c, req.body && req.body.amount)));
  api.post('/bank/withdraw', asCitizen((client, c, req) => bank.withdraw(client, c, req.body && req.body.amount)));
  api.post('/bank/transfer', wrap((req) => withTx(async (client) => {
    const c = await citizens.requireCitizen(client, req.user.id);
    return bank.transfer(client, req.user, c, req.body);
  })));

  // Emploi & vie
  api.get('/jobs', wrap(async (req) => {
    const c = await citizens.requireCitizen(pool, req.user.id);
    return { ...(await jobs.offers(pool, c)), current: await citizens.currentJob(pool, c.id) };
  }));
  api.post('/jobs/apply', asCitizen((client, c, req) => jobs.apply(client, req.user, c, req.body && req.body.code)));
  api.post('/jobs/resign', asCitizen((client, c, req) => jobs.resign(client, req.user, c)));
  api.post('/jobs/shift', asCitizen((client, c) => jobs.shift(client, c)));
  api.get('/life', wrap(async (req) => {
    const c = await citizens.requireCitizen(pool, req.user.id);
    return { needs: life.currentNeeds(c), actions: life.actionCatalog() };
  }));
  api.post('/life/:action', asCitizen((client, c, req) => life.performAction(client, c, req.params.action, { ledger, missions })));

  // Missions & récompenses
  api.get('/missions', wrap(async (req) => missions.list(pool, (await citizens.requireCitizen(pool, req.user.id)).id)));
  api.post('/missions/:code/claim', asCitizen((client, c, req) => missions.claim(client, c.id, req.params.code)));
  api.get('/rewards', wrap(async (req) => rewards.status(pool, await citizens.requireCitizen(pool, req.user.id))));
  api.post('/rewards/request', asCitizen((client, c, req) => rewards.request(client, req.user, c, req.body && req.body.points)));
  api.post('/rewards/cancel', asCitizen((client, c, req) => rewards.cancel(client, req.user, c)));

  // Boutique Stars
  api.get('/shop', wrap(async (req) => ({
    products: await payments.listProducts(pool),
    tier: await citizens.activeTier(pool, req.user.id),
    cosmetics: (await pool.query('SELECT item_code FROM cosmetics_owned WHERE user_id=$1 AND revoked_at IS NULL', [req.user.id])).rows.map((x) => x.item_code),
  })));
  api.post('/shop/:code/invoice', wrap(async (req) => {
    if (!telegram) throw new AppError('UNAVAILABLE', 'Paiements indisponibles (bot non connecté).', 503);
    return withTx((client) => payments.createInvoice(client, telegram, req.user, req.params.code));
  }));

  // Notifications
  api.get('/notifications', wrap((req) => notifications.list(pool, req.user.id)));
  api.post('/notifications/read', wrap(async (req) => { await notifications.markAllRead(pool, req.user.id); return { ok: true }; }));

  // ── Administration (identité vérifiée côté serveur + liste ADMIN_TELEGRAM_IDS) ──
  const adm = express.Router();
  adm.use((req, res, next) => (req.isAdmin ? next() : next(new AppError('FORBIDDEN', 'Accès réservé.', 403))));
  const aid = (req) => req.tg.id;
  adm.get('/overview', wrap(() => admin.overview(pool, telegram)));
  adm.get('/citizens', wrap((req) => admin.searchCitizens(pool, req.query.q)));
  adm.get('/citizens/:id', wrap((req) => admin.citizenDetail(pool, Number.parseInt(req.params.id, 10) || 0)));
  adm.post('/citizens/:id/suspend', wrap((req) => withTx((c) => admin.setSuspension(c, aid(req), req.params.id, true, req.body.reason))));
  adm.post('/citizens/:id/unsuspend', wrap((req) => withTx((c) => admin.setSuspension(c, aid(req), req.params.id, false, req.body.reason))));
  adm.get('/products', wrap(async () => (await pool.query('SELECT * FROM products ORDER BY sort')).rows));
  adm.patch('/products/:code', wrap((req) => withTx((c) => admin.updateProduct(c, aid(req), req.params.code, req.body))));
  adm.put('/settings/:key', wrap((req) => withTx((c) => admin.updateSetting(c, aid(req), req.params.key, req.body.value, req.body.reason))));
  adm.put('/cities/:id/tax', wrap((req) => withTx((c) => admin.updateCityTax(c, aid(req), req.params.id, req.body.bps, req.body.reason))));
  adm.get('/rewards', wrap((req) => admin.listRewardRequests(pool, req.query.status)));
  adm.post('/rewards/:id/review', wrap((req) => withTx((c) => rewards.adminReview(c, aid(req), req.params.id))));
  adm.post('/rewards/:id/approve', wrap((req) => withTx((c) => rewards.adminApprove(c, aid(req), req.params.id))));
  adm.post('/rewards/:id/reject', wrap((req) => withTx((c) => rewards.adminReject(c, aid(req), req.params.id, req.body.reason))));
  adm.post('/rewards/:id/distributed', wrap((req) => withTx((c) => rewards.adminMarkDistributed(c, aid(req), req.params.id, req.body.proof))));
  adm.post('/reserve/allocate', wrap((req) => withTx((c) => rewards.adminAllocateReserve(c, aid(req), req.body.amount, req.body.reason))));
  adm.get('/payments', wrap(() => admin.listPayments(pool)));
  adm.post('/payments/:id/refund', wrap((req) => {
    if (!telegram) throw new AppError('UNAVAILABLE', 'Bot non connecté.', 503);
    return withTx((c) => payments.adminRefund(c, telegram, aid(req), req.params.id, req.body.reason));
  }));
  adm.get('/audit', wrap((req) => admin.listAudit(pool, Number.parseInt(req.query.limit, 10) || 100)));
  api.use('/admin', adm);

  r.use(api);

  r.use((req, res) => res.status(404).json({ error: 'NOT_FOUND', message: 'Route inconnue.' }));
  // eslint-disable-next-line no-unused-vars
  r.use((err, req, res, next) => {
    if (err instanceof AppError) {
      return res.status(err.status).json({ error: err.code, message: err.message, details: err.details });
    }
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'BAD_JSON', message: 'JSON invalide.' });
    console.error('[api]', err);
    return res.status(500).json({ error: 'INTERNAL', message: 'Erreur interne. L’incident a été journalisé.' });
  });
  return r;
}

module.exports = { createApiRouter };
