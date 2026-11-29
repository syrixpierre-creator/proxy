'use strict';
// Validation officielle des données d'initialisation des Mini Apps Telegram.
// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
const crypto = require('crypto');

function secretKey(botToken) {
  return crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
}

/**
 * Vérifie la signature d'initData. Retourne { user, authDate, startParam } ou lance une erreur.
 * L'identifiant utilisateur n'est JAMAIS pris ailleurs que dans ces données signées.
 */
function validateInitData(initData, botToken, { maxAgeSec = 86400, now = Date.now() } = {}) {
  if (!botToken) throw new Error('BOT_TOKEN manquant');
  if (typeof initData !== 'string' || initData.length === 0 || initData.length > 4096) {
    throw new Error('initData absent ou invalide');
  }
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[a-f0-9]{64}$/.test(hash)) throw new Error('hash manquant');
  params.delete('hash');
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const expected = crypto.createHmac('sha256', secretKey(botToken)).update(dataCheckString).digest();
  const given = Buffer.from(hash, 'hex');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    throw new Error('signature invalide');
  }
  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate)) throw new Error('auth_date invalide');
  if (now / 1000 - authDate > maxAgeSec) throw new Error('initData expiré');
  let user;
  try {
    user = JSON.parse(params.get('user') || 'null');
  } catch {
    throw new Error('user invalide');
  }
  if (!user || !Number.isSafeInteger(user.id)) throw new Error('user manquant');
  return { user, authDate, startParam: params.get('start_param') || null };
}

/** Utilitaire de test : fabrique un initData signé. */
function signInitData(fields, botToken) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) params.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const hash = crypto.createHmac('sha256', secretKey(botToken)).update(dataCheckString).digest('hex');
  params.set('hash', hash);
  return params.toString();
}

module.exports = { validateInitData, signInitData };
