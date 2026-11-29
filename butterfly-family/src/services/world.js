'use strict';
// Statistiques du monde calculées UNIQUEMENT à partir des données réelles du jeu.
// Les indicateurs des modules non encore développés sont renvoyés à null (affichés « En développement »).
const { AppError } = require('../lib/errors');
const ledger = require('./ledger');

async function countries(client) {
  const { rows } = await client.query(
    `SELECT co.id, co.code, co.name, co.flag, co.description, ct.name AS continent, ct.code AS continent_code
       FROM countries co JOIN continents ct ON ct.id=co.continent_id ORDER BY ct.id, co.id`);
  return rows;
}

async function citiesWithStats(client, { countryId = null } = {}) {
  const { rows } = await client.query(
    `SELECT ci.id, ci.code, ci.name, ci.description, ci.map_x, ci.map_y, ci.is_open, ci.income_tax_bps, ci.move_in_fee,
            co.id AS country_id, co.name AS country, co.flag, r.name AS region,
            (SELECT count(*) FROM citizens c WHERE c.residence_city_id=ci.id)::int AS population,
            (SELECT count(*) FROM employments e WHERE e.city_id=ci.id AND e.ended_at IS NULL)::int AS employed,
            a.balance AS treasury
       FROM cities ci JOIN countries co ON co.id=ci.country_id JOIN regions r ON r.id=ci.region_id
       JOIN accounts a ON a.code = 'city:' || ci.id || ':treasury'
      WHERE ($1::int IS NULL OR ci.country_id=$1) ORDER BY co.id, ci.id`, [countryId]);
  return rows;
}

async function overview(client) {
  const [cs, cities] = [await countries(client), await citiesWithStats(client)];
  return {
    continents: [...new Map(cs.map((c) => [c.continent_code, { code: c.continent_code, name: c.continent }])).values()],
    countries: cs.map((c) => ({ ...c, cities: cities.filter((ci) => ci.country_id === c.id) })),
  };
}

async function cityDetail(client, cityId) {
  const id = Number.parseInt(cityId, 10);
  if (!Number.isFinite(id)) throw new AppError('VALIDATION', 'Ville invalide.');
  const [city] = (await citiesWithStats(client)).filter((c) => c.id === id);
  if (!city) throw new AppError('NOT_FOUND', 'Ville introuvable.', 404);
  const { rows: districts } = await client.query(
    `SELECT d.id, d.name, (SELECT count(*) FROM citizens c WHERE c.district_id=d.id AND c.residence_city_id=$1)::int AS population
       FROM districts d WHERE d.city_id=$1 ORDER BY d.id`, [id]);
  const { rows: [tax] } = await client.query(
    `SELECT COALESCE(SUM(tax),0)::bigint AS total FROM work_shifts ws JOIN employments e ON e.id=ws.employment_id WHERE e.city_id=$1`, [id]);
  const { rows: jobs } = await client.query(
    `SELECT p.title, p.emoji, count(*)::int AS n FROM employments e JOIN professions p ON p.code=e.profession_code
      WHERE e.city_id=$1 AND e.ended_at IS NULL GROUP BY p.title, p.emoji ORDER BY n DESC`, [id]);
  const { rows: newest } = await client.query(
    `SELECT id, pseudonym, avatar FROM citizens WHERE residence_city_id=$1 ORDER BY id DESC LIMIT 8`, [id]);
  return {
    ...city,
    unemploymentRate: city.population ? Math.round(((city.population - city.employed) / city.population) * 1000) / 10 : null,
    taxesCollected: tax.total,
    districts,
    jobs,
    newestCitizens: newest,
    government: null,      // Phase 3 — élections
    businesses: null,      // Phase 2b — entreprises privées
    housing: null,         // Phase 2b — immobilier
    indices: { education: null, health: null, security: null, infrastructure: null, environment: null, tourism: null, development: null },
  };
}

async function economy(client) {
  const supply = await ledger.bcSupply(client);
  const { rows: [s] } = await client.query(
    `SELECT
       (SELECT COALESCE(SUM(balance),0) FROM accounts WHERE kind='wallet' AND currency='BC')::bigint AS wallets,
       (SELECT COALESCE(SUM(balance),0) FROM accounts WHERE kind='savings')::bigint AS savings,
       (SELECT COALESCE(SUM(balance),0) FROM accounts WHERE kind='treasury')::bigint AS treasuries`);
  const { rows: flows } = await client.query(
    `SELECT t.kind, COALESCE(SUM(CASE WHEN a.code='sys:bc:mint' THEN -e.amount ELSE 0 END),0)::bigint AS minted,
            COALESCE(SUM(CASE WHEN a.code='sys:bc:burn' THEN e.amount ELSE 0 END),0)::bigint AS burned
       FROM ledger_entries e JOIN accounts a ON a.id=e.account_id JOIN ledger_transactions t ON t.id=e.tx_id
      WHERE a.code IN ('sys:bc:mint','sys:bc:burn') AND e.created_at > now() - interval '24 hours'
      GROUP BY t.kind ORDER BY t.kind`);
  return { supply, holdings: s, last24h: flows };
}

async function leaderboards(client) {
  const q = (sql) => client.query(sql).then((r) => r.rows);
  return {
    // Plusieurs critères, pas seulement la richesse.
    topLevel: await q(`SELECT c.id, c.pseudonym, c.avatar, c.level, c.xp FROM citizens c JOIN users u ON u.id=c.user_id
                        WHERE u.status='active' ORDER BY c.xp DESC, c.id LIMIT 10`),
    topWorkersWeek: await q(`SELECT c.id, c.pseudonym, c.avatar, count(ws.id)::int AS shifts FROM work_shifts ws
                              JOIN citizens c ON c.id=ws.citizen_id JOIN users u ON u.id=c.user_id
                             WHERE u.status='active' AND ws.created_at > now() - interval '7 days'
                             GROUP BY c.id ORDER BY shifts DESC, c.id LIMIT 10`),
    topCitiesPopulation: await q(`SELECT ci.id, ci.name, co.flag, count(c.id)::int AS population FROM cities ci
                                   JOIN countries co ON co.id=ci.country_id LEFT JOIN citizens c ON c.residence_city_id=ci.id
                                  GROUP BY ci.id, co.flag ORDER BY population DESC, ci.id LIMIT 10`),
    topCitiesTreasury: await q(`SELECT ci.id, ci.name, co.flag, a.balance AS treasury FROM cities ci
                                 JOIN countries co ON co.id=ci.country_id JOIN accounts a ON a.code='city:' || ci.id || ':treasury'
                                ORDER BY a.balance DESC, ci.id LIMIT 10`),
  };
}

/** Instantané quotidien réel des villes (tâche planifiée). */
async function snapshotCities(client, periodKey) {
  const cities = await citiesWithStats(client);
  for (const c of cities) {
    const { rows: [t] } = await client.query(
      `SELECT COALESCE(SUM(tax),0)::bigint AS total FROM work_shifts ws JOIN employments e ON e.id=ws.employment_id
        WHERE e.city_id=$1 AND ws.period_key=$2`, [c.id, periodKey]);
    await client.query(
      `INSERT INTO city_metrics(city_id, period_key, population, employed, treasury, taxes_collected)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`, [c.id, periodKey, c.population, c.employed, c.treasury, t.total]);
  }
  return cities.length;
}

module.exports = { countries, citiesWithStats, overview, cityDetail, economy, leaderboards, snapshotCities };
