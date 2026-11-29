'use strict';
const { AppError } = require('../lib/errors');
const { parse, z } = require('../lib/validate');
const audit = require('./audit');
const settings = require('./settings');
const ledger = require('./ledger');
const world = require('./world');
const { notify } = require('./notifications');

async function overview(client, telegram) {
  const one = async (sql) => (await client.query(sql)).rows[0];
  const counts = await one(`SELECT
      (SELECT count(*) FROM users)::int AS users,
      (SELECT count(*) FROM citizens)::int AS citizens,
      (SELECT count(*) FROM users WHERE last_seen_at > now() - interval '24 hours')::int AS active24h,
      (SELECT count(*) FROM users WHERE status='suspended')::int AS suspended,
      (SELECT count(*) FROM cities)::int AS cities,
      (SELECT count(*) FROM countries)::int AS countries,
      (SELECT count(*) FROM employments WHERE ended_at IS NULL)::int AS employed,
      (SELECT count(*) FROM reward_requests WHERE status IN ('pending','reviewing'))::int AS rewards_to_review,
      (SELECT count(*) FROM reward_requests WHERE status='approved')::int AS rewards_approved`);
  const { rows: xtr } = await client.query(`SELECT code, balance FROM accounts WHERE currency='XTR' ORDER BY id`);
  const stars = Object.fromEntries(xtr.map((a) => [a.code.replace('sys:xtr:', ''), a.balance]));
  const finance = await one(`SELECT
      COALESCE(SUM(amount_stars) FILTER (WHERE status IN ('paid','refunded')),0)::int AS gross,
      COALESCE(SUM(amount_stars) FILTER (WHERE status='refunded'),0)::int AS refunded,
      count(*) FILTER (WHERE status='paid')::int AS paid_count,
      count(*) FILTER (WHERE status='refunded')::int AS refunded_count
    FROM payment_transactions`);
  const commission = await one(`SELECT COALESCE(SUM(commission_stars) FILTER (WHERE reversed_at IS NULL),0)::int AS total FROM commission_records`);
  let botStarBalance = null;
  try {
    if (telegram && telegram.getMyStarBalance) botStarBalance = (await telegram.getMyStarBalance()).amount;
  } catch (e) {
    botStarBalance = null;
  }
  return {
    counts,
    finance: {
      grossStars: finance.gross, refundedStars: finance.refunded, netStars: finance.gross - finance.refunded,
      paidCount: finance.paid_count, refundedCount: finance.refunded_count, commissionStars: commission.total,
      ledger: {
        BOT_STARS_REVENUE: (stars.revenue || 0) + (stars.commission || 0),
        revenueNet: stars.revenue || 0,
        commission: stars.commission || 0,
        REWARD_RESERVE: stars.reward_reserve || 0,
        PENDING_REWARDS: stars.pending_rewards || 0,
        DISTRIBUTED_REWARDS: stars.distributed_rewards || 0,
        refundDeficit: stars.refund_deficit || 0,
      },
      botStarBalance, // solde réel renvoyé par Telegram (getMyStarBalance), null si indisponible
      declaredCapital: await settings.get(client, 'declared_capital'),
      budgetProposal: await settings.get(client, 'budget_proposal'),
    },
    economy: await world.economy(client),
    settings: {
      rewardPointsPerStar: await settings.get(client, 'reward_points_per_star'),
      rewardsDistributionEnabled: await settings.get(client, 'rewards_distribution_enabled', false),
      maintenance: await settings.get(client, 'maintenance', false),
    },
  };
}

async function searchCitizens(client, q) {
  const term = String(q || '').trim().slice(0, 64);
  if (!term) return [];
  const { rows } = await client.query(
    `SELECT c.id, c.citizen_number, c.pseudonym, c.first_name, c.last_name, c.level, u.telegram_id, u.status,
            ci.name AS city
       FROM citizens c JOIN users u ON u.id=c.user_id JOIN cities ci ON ci.id=c.residence_city_id
      WHERE c.pseudonym ILIKE $1 OR c.first_name ILIKE $1 OR c.last_name ILIKE $1 OR c.citizen_number ILIKE $1
         OR u.telegram_id::text = $2
      ORDER BY c.id DESC LIMIT 25`, [`%${term.replace(/[%_\\]/g, '\\$&')}%`, term]);
  return rows;
}

async function citizenDetail(client, citizenId) {
  const { rows: [c] } = await client.query(
    `SELECT c.*, u.telegram_id, u.tg_username, u.status, u.suspended_reason, u.created_at AS user_created_at, u.last_seen_at
       FROM citizens c JOIN users u ON u.id=c.user_id WHERE c.id=$1`, [citizenId]);
  if (!c) throw new AppError('NOT_FOUND', 'Citoyen introuvable.', 404);
  const { rows: accounts } = await client.query(
    `SELECT id, code, kind, currency, balance FROM accounts WHERE owner_type='citizen' AND owner_id=$1`, [c.id]);
  const history = await ledger.history(client, accounts.map((a) => a.id), 50);
  const { rows: payments } = await client.query(
    `SELECT id, product_code, amount_stars, status, created_at, paid_at, refunded_at FROM payment_transactions
      WHERE user_id=$1 ORDER BY id DESC LIMIT 20`, [c.user_id]);
  const { rows: auditRows } = await client.query(
    `SELECT id, actor_type, actor_id, action, reason, created_at FROM audit_logs
      WHERE (target_type='citizen' AND target_id=$1) OR actor_id=$2 ORDER BY id DESC LIMIT 30`, [String(c.id), c.telegram_id]);
  return { citizen: c, accounts, history, payments, audit: auditRows };
}

async function setSuspension(client, adminId, citizenId, suspend, reason) {
  const why = parse(z.string().trim().min(3).max(300), reason);
  const { rows: [u] } = await client.query(
    `SELECT u.* FROM users u JOIN citizens c ON c.user_id=u.id WHERE c.id=$1 FOR UPDATE OF u`, [citizenId]);
  if (!u) throw new AppError('NOT_FOUND', 'Citoyen introuvable.', 404);
  const status = suspend ? 'suspended' : 'active';
  await client.query('UPDATE users SET status=$2, suspended_reason=$3 WHERE id=$1', [u.id, status, suspend ? why : null]);
  await audit.log(client, { actorType: 'admin', actorId: adminId, action: suspend ? 'user.suspend' : 'user.unsuspend',
    targetType: 'citizen', targetId: citizenId, before: { status: u.status }, after: { status }, reason: why });
  await notify(client, u.id, 'account', suspend ? '⛔ Compte suspendu' : '✅ Compte rétabli',
    suspend ? `Motif : ${why}. Tu peux contester via le support.` : 'Ton compte est de nouveau actif.');
  return { status };
}

const productPatch = z.object({
  priceStars: z.coerce.number().int().min(1).max(100000).optional(),
  active: z.boolean().optional(),
});

async function updateProduct(client, adminId, code, input) {
  const patch = parse(productPatch, input);
  const { rows: [p] } = await client.query('SELECT * FROM products WHERE code=$1 FOR UPDATE', [code]);
  if (!p) throw new AppError('NOT_FOUND', 'Produit introuvable.', 404);
  const next = { price_stars: patch.priceStars ?? p.price_stars, active: patch.active ?? p.active };
  await client.query('UPDATE products SET price_stars=$2, active=$3 WHERE code=$1', [code, next.price_stars, next.active]);
  await audit.log(client, { actorType: 'admin', actorId: adminId, action: 'product.update', targetType: 'product', targetId: code,
    before: { price_stars: p.price_stars, active: p.active }, after: next });
  return next;
}

const SETTING_SCHEMAS = {
  reward_points_per_star: z.union([z.null(), z.coerce.number().int().min(1).max(100000)]),
  rewards_distribution_enabled: z.boolean(),
  maintenance: z.boolean(),
  declared_capital: z.object({ stars: z.number().int().min(0), verified: z.boolean(), note: z.string().max(500) }),
};

async function updateSetting(client, adminId, key, value, reason) {
  const schema = SETTING_SCHEMAS[key];
  if (!schema) throw new AppError('VALIDATION', 'Paramètre non modifiable.');
  const v = parse(schema, value);
  const why = parse(z.string().trim().min(3).max(300), reason);
  const before = await settings.get(client, key);
  await settings.set(client, key, v);
  await audit.log(client, { actorType: 'admin', actorId: adminId, action: 'setting.update', targetType: 'setting', targetId: key, before, after: v, reason: why });
  return v;
}

async function updateCityTax(client, adminId, cityId, bps, reason) {
  const v = parse(z.coerce.number().int().min(0).max(4000), bps);
  const why = parse(z.string().trim().min(3).max(300), reason);
  const { rows: [c] } = await client.query('SELECT income_tax_bps FROM cities WHERE id=$1 FOR UPDATE', [cityId]);
  if (!c) throw new AppError('NOT_FOUND', 'Ville introuvable.', 404);
  await client.query('UPDATE cities SET income_tax_bps=$2 WHERE id=$1', [cityId, v]);
  await audit.log(client, { actorType: 'admin', actorId: adminId, action: 'city.tax', targetType: 'city', targetId: cityId, before: c, after: { income_tax_bps: v }, reason: why });
  return { incomeTaxBps: v };
}

async function listRewardRequests(client, status) {
  const { rows } = await client.query(
    `SELECT r.*, c.pseudonym, c.citizen_number, c.created_at AS citizen_since, u.telegram_id
       FROM reward_requests r JOIN citizens c ON c.id=r.citizen_id JOIN users u ON u.id=c.user_id
      WHERE ($1::text IS NULL OR r.status=$1) ORDER BY r.id DESC LIMIT 100`, [status || null]);
  return rows;
}

async function listPayments(client) {
  const { rows } = await client.query(
    `SELECT pt.id, pt.product_code, pt.amount_stars, pt.commission_stars, pt.status, pt.created_at, pt.paid_at, pt.refunded_at,
            u.telegram_id, c.pseudonym
       FROM payment_transactions pt JOIN users u ON u.id=pt.user_id LEFT JOIN citizens c ON c.user_id=u.id
      WHERE pt.status <> 'created' ORDER BY pt.id DESC LIMIT 100`);
  return rows;
}

async function listAudit(client, limit = 100) {
  const { rows } = await client.query('SELECT * FROM audit_logs ORDER BY id DESC LIMIT $1', [Math.min(500, limit)]);
  return rows;
}

module.exports = { overview, searchCitizens, citizenDetail, setSuspension, updateProduct, updateSetting, updateCityTax, listRewardRequests, listPayments, listAudit };
