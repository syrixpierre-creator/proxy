'use strict';
const crypto = require('crypto');
const config = require('../config');
const { AppError } = require('../lib/errors');
const { parse, z, name, pseudonym } = require('../lib/validate');
const { virtualAge } = require('../lib/time');
const { xpForLevel } = require('../lib/levels');
const ledger = require('./ledger');
const audit = require('./audit');
const { notify } = require('./notifications');
const { currentNeeds } = require('./life');

const STREETS = ['rue des Papillons', 'avenue de la Chrysalide', 'boulevard des Ailes', 'allée du Monarque',
  'place des Lumières', 'rue de l’Aurore', 'quai des Rêves', 'chemin des Jardins'];

const FREE_AVATARS = ['🦋', '🙂', '😎', '🧑‍💼', '👩‍💼', '🧑‍🎓', '🧑‍🔬', '🧑‍🎨', '🧑‍🚀', '🧑‍🍳', '🧑‍🌾', '🦊'];
const PREMIUM_AVATARS = ['👑', '💎', '🦄', '🐉', '🌟', '🔥', '🌈', '🪐', '🏆', '🎩', '🦚', '🌸'];

function randomDigits(n) {
  let s = '';
  for (let i = 0; i < n; i++) s += crypto.randomInt(0, 10);
  return s;
}

/** Crée ou met à jour l'utilisateur Telegram (identité issue de données vérifiées côté serveur). */
async function upsertUser(client, tgUser) {
  const { rows } = await client.query(
    `INSERT INTO users(telegram_id, tg_username, tg_first_name, language_code)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (telegram_id) DO UPDATE SET tg_username=EXCLUDED.tg_username,
       tg_first_name=EXCLUDED.tg_first_name, language_code=EXCLUDED.language_code, last_seen_at=now()
     RETURNING *`,
    [tgUser.id, tgUser.username || null, tgUser.first_name || null, tgUser.language_code || null]);
  return rows[0];
}

async function getCitizenByUserId(client, userId, { forUpdate = false } = {}) {
  const { rows } = await client.query(
    `SELECT * FROM citizens WHERE user_id=$1 ${forUpdate ? 'FOR UPDATE' : ''}`, [userId]);
  return rows[0] || null;
}

async function requireCitizen(client, userId, opts) {
  const c = await getCitizenByUserId(client, userId, opts);
  if (!c) throw new AppError('NOT_REGISTERED', 'Tu dois d’abord créer ton citoyen.', 403);
  return c;
}

const registerSchema = z.object({
  firstName: name,
  lastName: name,
  pseudonym,
  cityId: z.coerce.number().int().positive(),
  acceptTerms: z.literal(true, { errorMap: () => ({ message: 'Les conditions doivent être acceptées' }) }),
});

/** Inscription d'un nouveau citoyen. tgUser provient d'initData validé ou d'une mise à jour du bot. */
async function register(client, tgUser, input) {
  const data = parse(registerSchema, input);
  const user = await upsertUser(client, tgUser);
  if (user.status !== 'active') throw new AppError('SUSPENDED', 'Compte suspendu.', 403);
  if (await getCitizenByUserId(client, user.id)) throw new AppError('ALREADY_REGISTERED', 'Tu es déjà citoyen.', 409);

  const { rows: [city] } = await client.query(
    `SELECT c.*, co.code AS country_code FROM cities c JOIN countries co ON co.id=c.country_id WHERE c.id=$1`, [data.cityId]);
  if (!city || !city.is_open) throw new AppError('CITY_UNAVAILABLE', 'Cette ville n’accueille pas de nouveaux citoyens.');

  const taken = await client.query('SELECT 1 FROM citizens WHERE lower(pseudonym)=lower($1)', [data.pseudonym]);
  if (taken.rowCount) throw new AppError('PSEUDONYM_TAKEN', 'Ce pseudonyme est déjà utilisé.', 409);

  const { rows: districts } = await client.query('SELECT id, name FROM districts WHERE city_id=$1 ORDER BY id', [city.id]);
  const district = districts[crypto.randomInt(0, districts.length)];
  const address = `${crypto.randomInt(1, 200)} ${STREETS[crypto.randomInt(0, STREETS.length)]}, ${district.name}, ${city.name}`;
  const birth = new Date();
  birth.setUTCFullYear(birth.getUTCFullYear() - 18);

  let citizen;
  for (let attempt = 0; attempt < 5 && !citizen; attempt++) {
    const number = `BF-${randomDigits(8)}`;
    const r = await client.query(
      `INSERT INTO citizens(user_id, citizen_number, first_name, last_name, pseudonym, origin_city_id,
         residence_city_id, district_id, address, virtual_birth_date, terms_accepted_at)
       VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8,$9,now())
       ON CONFLICT (citizen_number) DO NOTHING RETURNING *`,
      [user.id, number, data.firstName, data.lastName, data.pseudonym, city.id, district.id, address,
        birth.toISOString().slice(0, 10)]);
    citizen = r.rows[0];
  }
  if (!citizen) throw new Error('impossible de générer un numéro de citoyen');

  await client.query(
    'INSERT INTO residences(citizen_id, city_id, district_id) VALUES ($1,$2,$3)', [citizen.id, city.id, district.id]);

  const expires = new Date();
  expires.setUTCFullYear(expires.getUTCFullYear() + 10);
  for (let attempt = 0; attempt < 5; attempt++) {
    const r = await client.query(
      `INSERT INTO passports(citizen_id, number, expires_at) VALUES ($1,$2,$3)
       ON CONFLICT (number) DO NOTHING RETURNING id`,
      [citizen.id, `${city.country_code}${randomDigits(7)}`, expires]);
    if (r.rowCount) break;
  }

  await ledger.createCitizenAccounts(client, citizen.id);
  const { txId } = await ledger.transfer(client, {
    kind: 'starter_grant', idempotencyKey: `starter:${citizen.id}`,
    memo: 'Allocation de bienvenue', from: 'sys:bc:mint',
    to: ledger.citizenAccountCode(citizen.id, 'wallet'), amount: config.economy.starterGrant,
  });

  await audit.log(client, {
    actorType: 'user', actorId: tgUser.id, action: 'citizen.register', targetType: 'citizen', targetId: citizen.id,
    after: { pseudonym: citizen.pseudonym, city: city.code }, ledgerTxId: txId,
  });
  await notify(client, user.id, 'welcome', `🦋 Bienvenue à ${city.name} !`,
    `Ton passeport et ton compte bancaire sont prêts. ${config.economy.starterGrant} BC de bienvenue t’attendent.`);
  return citizen;
}

async function activeTier(client, userId) {
  const { rows } = await client.query(
    `SELECT tier, ends_at FROM subscriptions
      WHERE user_id=$1 AND revoked_at IS NULL AND starts_at <= now() AND ends_at > now()
      ORDER BY ends_at DESC LIMIT 1`, [userId]);
  return rows[0] ? { tier: rows[0].tier, endsAt: rows[0].ends_at } : { tier: 'free', endsAt: null };
}

async function cosmetics(client, userId) {
  const { rows } = await client.query(
    'SELECT item_code FROM cosmetics_owned WHERE user_id=$1 AND revoked_at IS NULL', [userId]);
  return rows.map((r) => r.item_code);
}

async function currentJob(client, citizenId) {
  const { rows } = await client.query(
    `SELECT e.id, e.daily_salary, e.started_at, p.code, p.title, p.emoji, p.energy_cost
       FROM employments e JOIN professions p ON p.code=e.profession_code
      WHERE e.citizen_id=$1 AND e.ended_at IS NULL`, [citizenId]);
  return rows[0] || null;
}

/** Vue complète et privée du citoyen connecté. */
async function getMe(client, user) {
  const c = await getCitizenByUserId(client, user.id);
  const base = {
    user: { telegramId: user.telegram_id, username: user.tg_username, status: user.status, notifyEnabled: user.notify_enabled },
    isAdmin: config.isAdmin(user.telegram_id),
    citizen: null,
  };
  if (!c) return base;
  const { rows: [loc] } = await client.query(
    `SELECT ci.id AS city_id, ci.name AS city, co.name AS country, co.flag, d.name AS district,
            oc.name AS origin_city
       FROM cities ci JOIN countries co ON co.id=ci.country_id
       LEFT JOIN districts d ON d.id=$2
       JOIN cities oc ON oc.id=$3
      WHERE ci.id=$1`, [c.residence_city_id, c.district_id, c.origin_city_id]);
  const { rows: accts } = await client.query(
    `SELECT kind, balance FROM accounts WHERE owner_type='citizen' AND owner_id=$1`, [c.id]);
  const bal = Object.fromEntries(accts.map((a) => [a.kind, a.balance]));
  const tier = await activeTier(client, user.id);
  const unread = await client.query('SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND read_at IS NULL', [user.id]);
  return {
    ...base,
    tier,
    cosmetics: await cosmetics(client, user.id),
    unreadNotifications: unread.rows[0].n,
    citizen: {
      id: c.id,
      number: c.citizen_number,
      firstName: c.first_name,
      lastName: c.last_name,
      pseudonym: c.pseudonym,
      avatar: c.avatar,
      age: virtualAge(c.created_at),
      level: c.level,
      xp: c.xp,
      xpNextLevel: xpForLevel(c.level + 1),
      xpLevelStart: xpForLevel(c.level),
      reputation: c.reputation,
      needs: currentNeeds(c),
      address: c.address,
      cityId: loc.city_id,
      city: loc.city,
      country: loc.country,
      flag: loc.flag,
      district: loc.district,
      originCity: loc.origin_city,
      privacy: c.privacy,
      createdAt: c.created_at,
      balances: { wallet: bal.wallet || 0, savings: bal.savings || 0, points: bal.points || 0 },
      job: await currentJob(client, c.id),
    },
  };
}

/** Profil public : n'expose que ce que le citoyen a choisi de montrer. */
async function publicProfile(client, citizenId) {
  const { rows: [c] } = await client.query(
    `SELECT c.*, ci.name AS city, co.flag, co.name AS country, u.id AS uid, u.status
       FROM citizens c JOIN cities ci ON ci.id=c.residence_city_id JOIN countries co ON co.id=ci.country_id
       JOIN users u ON u.id=c.user_id WHERE c.id=$1`, [citizenId]);
  if (!c) throw new AppError('NOT_FOUND', 'Citoyen introuvable.', 404);
  const p = c.privacy || {};
  const job = p.show_job ? await currentJob(client, c.id) : null;
  const tier = await activeTier(client, c.uid);
  return {
    id: c.id,
    pseudonym: c.pseudonym,
    avatar: c.avatar,
    premium: tier.tier !== 'free',
    frameGold: (await cosmetics(client, c.uid)).includes('frame_gold'),
    realName: p.show_real_name ? `${c.first_name} ${c.last_name}` : null,
    city: p.show_city ? `${c.flag} ${c.city}, ${c.country}` : null,
    level: p.show_level ? c.level : null,
    job: job ? `${job.emoji} ${job.title}` : null,
    since: c.created_at,
    suspended: c.status !== 'active',
  };
}

const privacySchema = z.object({
  show_real_name: z.boolean(), show_city: z.boolean(), show_job: z.boolean(), show_level: z.boolean(),
}).partial();

async function updatePrivacy(client, user, input) {
  const patch = parse(privacySchema, input);
  const c = await requireCitizen(client, user.id, { forUpdate: true });
  const next = { ...c.privacy, ...patch };
  await client.query('UPDATE citizens SET privacy=$2 WHERE id=$1', [c.id, next]);
  return next;
}

async function updateAvatar(client, user, avatar) {
  const c = await requireCitizen(client, user.id, { forUpdate: true });
  if (FREE_AVATARS.includes(avatar)) {
    // ok
  } else if (PREMIUM_AVATARS.includes(avatar)) {
    const t = await activeTier(client, user.id);
    if (t.tier === 'free') throw new AppError('PREMIUM_REQUIRED', 'Cet avatar est réservé aux membres Premium.', 403);
  } else {
    throw new AppError('VALIDATION', 'Avatar inconnu.');
  }
  await client.query('UPDATE citizens SET avatar=$2 WHERE id=$1', [c.id, avatar]);
  return avatar;
}

async function passport(client, user) {
  const c = await requireCitizen(client, user.id);
  const { rows: [p] } = await client.query(
    `SELECT number, issued_at, expires_at, status FROM passports WHERE citizen_id=$1 ORDER BY id DESC LIMIT 1`, [c.id]);
  const { rows: history } = await client.query(
    `SELECT ci.name AS city, co.flag, r.started_at, r.ended_at FROM residences r
       JOIN cities ci ON ci.id=r.city_id JOIN countries co ON co.id=ci.country_id
      WHERE r.citizen_id=$1 ORDER BY r.id DESC`, [c.id]);
  const { rows: [nat] } = await client.query(
    `SELECT co.name, co.flag, ci.name AS origin FROM cities ci JOIN countries co ON co.id=ci.country_id WHERE ci.id=$1`,
    [c.origin_city_id]);
  return {
    holder: `${c.first_name} ${c.last_name}`,
    pseudonym: c.pseudonym,
    citizenNumber: c.citizen_number,
    nationality: `${nat.flag} ${nat.name}`,
    originCity: nat.origin,
    birthDate: c.virtual_birth_date,
    passport: p,
    residences: history,
  };
}

const MOVE_COOLDOWN_DAYS = 7;

/** Déménagement : conditions vérifiées, frais versés à la ville d'arrivée, historique conservé. */
async function moveResidence(client, user, cityId) {
  const c = await requireCitizen(client, user.id, { forUpdate: true });
  const id = parse(z.coerce.number().int().positive(), cityId);
  if (id === c.residence_city_id) throw new AppError('SAME_CITY', 'Tu habites déjà dans cette ville.');
  const { rows: [city] } = await client.query('SELECT * FROM cities WHERE id=$1', [id]);
  if (!city || !city.is_open) throw new AppError('CITY_UNAVAILABLE', 'Cette ville n’accepte pas de nouveaux résidents.');
  if (c.last_moved_at) {
    const next = new Date(c.last_moved_at).getTime() + MOVE_COOLDOWN_DAYS * config.virtualDayMs;
    if (Date.now() < next) {
      throw new AppError('MOVE_COOLDOWN', `Prochain déménagement possible le ${new Date(next).toLocaleString('fr-FR')}.`);
    }
  }
  const { rows: districts } = await client.query('SELECT id, name FROM districts WHERE city_id=$1', [id]);
  const district = districts[crypto.randomInt(0, districts.length)];
  const address = `${crypto.randomInt(1, 200)} ${STREETS[crypto.randomInt(0, STREETS.length)]}, ${district.name}, ${city.name}`;

  const { txId } = await ledger.transfer(client, {
    kind: 'move_fee', idempotencyKey: `move:${crypto.randomUUID()}`, memo: `Frais d’installation à ${city.name}`,
    from: ledger.citizenAccountCode(c.id, 'wallet'), to: ledger.cityTreasuryCode(city.id), amount: Number(city.move_in_fee),
  });

  await client.query('UPDATE residences SET ended_at=now() WHERE citizen_id=$1 AND ended_at IS NULL', [c.id]);
  await client.query('INSERT INTO residences(citizen_id, city_id, district_id) VALUES ($1,$2,$3)', [c.id, id, district.id]);
  await client.query(
    'UPDATE citizens SET residence_city_id=$2, district_id=$3, address=$4, last_moved_at=now() WHERE id=$1',
    [c.id, id, district.id, address]);
  // Un emploi public est rattaché à la ville : il prend fin au départ.
  const ended = await client.query(
    `UPDATE employments SET ended_at=now(), end_reason='moved' WHERE citizen_id=$1 AND ended_at IS NULL RETURNING id`, [c.id]);
  await audit.log(client, {
    actorType: 'user', actorId: user.telegram_id, action: 'citizen.move', targetType: 'citizen', targetId: c.id,
    before: { cityId: c.residence_city_id }, after: { cityId: id }, ledgerTxId: txId,
  });
  await notify(client, user.id, 'move', `🏠 Bienvenue à ${city.name}`,
    `Ta nouvelle adresse : ${address}.${ended.rowCount ? ' Ton ancien emploi public a pris fin.' : ''}`);
  return { cityId: id, address, jobEnded: ended.rowCount > 0 };
}

module.exports = {
  upsertUser, getCitizenByUserId, requireCitizen, register, getMe, publicProfile, updatePrivacy, updateAvatar,
  passport, moveResidence, activeTier, currentJob, FREE_AVATARS, PREMIUM_AVATARS,
};
