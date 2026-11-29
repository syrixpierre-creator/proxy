'use strict';
// Configuration centralisée. Les secrets viennent UNIQUEMENT de l'environnement serveur.

function int(name, def) {
  const v = process.env[name];
  if (v === undefined || v === '') return def;
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n)) throw new Error(`Variable ${name} invalide : ${v}`);
  return n;
}

function list(name) {
  return (process.env[name] || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const config = {
  appName: 'BUTTERFLY FAMILY',
  env: process.env.NODE_ENV || 'development',
  port: int('PORT', 3000),
  databaseUrl: process.env.DATABASE_URL || 'postgres://postgres@localhost:5432/butterfly',
  botToken: process.env.BOT_TOKEN || '',
  // URL publique HTTPS de la Mini App (ex: https://bf.mondomaine.com)
  publicUrl: (process.env.PUBLIC_URL || '').replace(/\/$/, ''),
  // Identifiants Telegram des administrateurs (jamais exposés au frontend)
  adminTelegramIds: list('ADMIN_TELEGRAM_IDS').map((s) => BigInt(s)),
  supportUrl: process.env.SUPPORT_URL || 'https://t.me/Butterfly16TechBot',
  // Durée d'un jour virtuel en millisecondes (par défaut : 24 h réelles)
  virtualDayMs: int('VIRTUAL_DAY_MS', 24 * 60 * 60 * 1000),
  // Âge maximal accepté pour initData Telegram (secondes)
  initDataMaxAgeSec: int('INIT_DATA_MAX_AGE_SEC', 24 * 60 * 60),
  botEnabled: process.env.BOT_ENABLED !== 'false',
  schedulerEnabled: process.env.SCHEDULER_ENABLED !== 'false',
  economy: {
    starterGrant: int('STARTER_GRANT_BC', 2000),
    transferFeeBps: int('TRANSFER_FEE_BPS', 100), // 1 % détruit
    transferMinFee: 1,
    transferDailyLimit: int('TRANSFER_DAILY_LIMIT_BC', 50000),
    savingsDailyInterestBps: int('SAVINGS_DAILY_INTEREST_BPS', 20), // 0,20 % / jour virtuel
    savingsInterestCap: int('SAVINGS_INTEREST_CAP_BC', 100000), // intérêts calculés jusqu'à ce plafond
  },
  commissionRateBps: 2000, // 20 % — règle commerciale du cahier des charges
  rewardMinPoints: 50,
};

config.isAdmin = (telegramId) => {
  try {
    const id = BigInt(telegramId);
    return config.adminTelegramIds.some((a) => a === id);
  } catch {
    return false;
  }
};

module.exports = config;
