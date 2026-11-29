'use strict';
const config = require('./config');
const { pool } = require('./db/pool');
const { migrate } = require('./db/migrate');
const { createApp } = require('./app');
const scheduler = require('./scheduler');
const { dispatchPending } = require('./services/notifications');

async function main() {
  if (!config.botToken) throw new Error('BOT_TOKEN est obligatoire (validation des sessions Telegram).');
  if (!config.adminTelegramIds.length) console.warn('[boot] ADMIN_TELEGRAM_IDS vide : aucun administrateur.');
  if (!config.publicUrl) console.warn('[boot] PUBLIC_URL vide : les boutons Mini App seront masqués.');
  await migrate();

  let bot = null;
  if (config.botEnabled) {
    const { createBot, configureBot } = require('./bot');
    bot = createBot();
    await bot.init();
    await configureBot(bot).catch((e) => console.warn('[bot] configuration :', e.message));
    bot.start({
      allowed_updates: ['message', 'callback_query', 'pre_checkout_query'],
      onStart: (me) => console.log(`[bot] @${me.username} en écoute`),
    }).catch((e) => { console.error('[bot] arrêt :', e.message); process.exit(1); });
    // Répartiteur des notifications (boîte d'envoi)
    setInterval(() => dispatchPending((chatId, text) => bot.api.sendMessage(chatId, text, { parse_mode: 'HTML' }))
      .catch((e) => console.error('[notif]', e.message)), 4000);
  }

  const app = createApp({ telegram: bot ? bot.api : null });
  const server = app.listen(config.port, () => console.log(`[http] ${config.appName} sur le port ${config.port}`));

  if (config.schedulerEnabled) scheduler.start();

  const shutdown = async (sig) => {
    console.log(`[boot] ${sig} reçu, arrêt propre…`);
    server.close();
    if (bot) await bot.stop().catch(() => {});
    await pool.end().catch(() => {});
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((e) => {
  console.error('[boot] échec du démarrage :', e);
  process.exit(1);
});
