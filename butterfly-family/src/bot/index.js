'use strict';
const { Bot, InlineKeyboard, GrammyError } = require('grammy');
const config = require('../config');
const { pool, withTx } = require('../db/pool');
const { AppError } = require('../lib/errors');
const citizens = require('../services/citizens');
const world = require('../services/world');
const payments = require('../services/payments');
const missions = require('../services/missions');
const rewards = require('../services/rewards');
const settings = require('../services/settings');
const admin = require('../services/admin');
const { escapeHtml: h } = require('../services/notifications');

const COMMANDS = [
  ['start', 'Inscription et accès'],
  ['city', 'Ma ville'],
  ['profile', 'Mon profil citoyen'],
  ['bank', 'Banque et portefeuille'],
  ['jobs', 'Emploi'],
  ['missions', 'Missions'],
  ['rewards', 'Récompenses'],
  ['business', 'Entreprise'],
  ['elections', 'Élections'],
  ['travel', 'Voyages'],
  ['settings', 'Paramètres'],
  ['help', 'Aide'],
  ['support', 'Support'],
  ['paysupport', 'Assistance paiements'],
];

const fmt = (n) => Number(n || 0).toLocaleString('fr-FR');

function appButton(text, route = '') {
  if (!config.publicUrl) return null;
  return { text, web_app: { url: `${config.publicUrl}/${route ? `#/${route}` : ''}` } };
}

function kb(...rows) {
  const ik = new InlineKeyboard();
  for (const row of rows) {
    const btns = row.filter(Boolean);
    if (!btns.length) continue;
    for (const b of btns) {
      if (b.web_app) ik.webApp(b.text, b.web_app.url);
      else if (b.url) ik.url(b.text, b.url);
      else ik.text(b.text, b.data);
    }
    ik.row();
  }
  return ik;
}

const supportBtn = () => ({ text: '🛟 Support', url: config.supportUrl });

function createBot() {
  if (!config.botToken) throw new Error('BOT_TOKEN manquant');
  const bot = new Bot(config.botToken);

  // Charge (ou crée) l'utilisateur à chaque mise à jour privée
  bot.use(async (ctx, next) => {
    if (ctx.from && !ctx.from.is_bot) {
      ctx.state = { user: await citizens.upsertUser(pool, ctx.from) };
      ctx.state.citizen = await citizens.getCitizenByUserId(pool, ctx.state.user.id);
    } else {
      ctx.state = {};
    }
    // Maintenance (les admins passent)
    if (ctx.message && !config.isAdmin(ctx.from?.id) && (await settings.get(pool, 'maintenance', false))
      && !ctx.message.successful_payment && !ctx.message.refunded_payment) {
      return ctx.reply('🔧 Butterfly Family est en maintenance. Reviens un peu plus tard !');
    }
    return next();
  });

  // Les paiements ne doivent jamais être bloqués par d'autres filtres : traités en premier.
  bot.on('pre_checkout_query', async (ctx) => {
    const q = ctx.preCheckoutQuery;
    let err;
    try {
      err = await payments.validatePreCheckout(pool, {
        payload: q.invoice_payload, currency: q.currency, totalAmount: q.total_amount, telegramId: q.from.id,
      });
    } catch (e) {
      console.error('[bot] pre_checkout', e);
      err = 'Erreur temporaire, réessaie.';
    }
    await ctx.answerPreCheckoutQuery(!err, err ? { error_message: err } : undefined);
  });

  bot.on('message:successful_payment', async (ctx) => {
    const p = ctx.message.successful_payment;
    await withTx((client) => payments.confirmPayment(client, {
      payload: p.invoice_payload, currency: p.currency, totalAmount: p.total_amount,
      chargeId: p.telegram_payment_charge_id, telegramId: ctx.from.id,
    }));
  });

  bot.on('message:refunded_payment', async (ctx) => {
    const p = ctx.message.refunded_payment;
    await withTx((client) => payments.onRefundedPayment(client, {
      payload: p.invoice_payload, chargeId: p.telegram_payment_charge_id,
    }));
  });

  // Les commandes ne fonctionnent qu'en conversation privée (données personnelles).
  const priv = bot.chatType('private');

  priv.command('start', async (ctx) => {
    const { citizen } = ctx.state;
    if (citizen) {
      const me = await citizens.getMe(pool, ctx.state.user);
      return ctx.reply(
        `🦋 <b>Bon retour, ${h(me.citizen.pseudonym)} !</b>\n\n📍 ${h(me.citizen.flag)} ${h(me.citizen.city)}, ${h(me.citizen.country)}\n`
        + `💰 ${fmt(me.citizen.balances.wallet)} BC · 🎯 ${fmt(me.citizen.balances.points)} points\n\nOuvre ta vie dans la Mini App 👇`,
        { parse_mode: 'HTML', reply_markup: kb([appButton('🦋 Ouvrir Butterfly Family')], [supportBtn()]) });
    }
    await setDraft(ctx.from.id, 'first_name', {});
    await ctx.reply(
      `🦋 <b>Bienvenue dans BUTTERFLY FAMILY</b>\n\n`
      + `Une civilisation virtuelle où tu deviens citoyen : travaille, épargne, progresse et fais grandir ta ville.\n\n`
      + `<i>Les Billion Coins (BC) sont une monnaie fictive du jeu, sans valeur réelle.</i>\n\n`
      + `Créons ton citoyen. <b>Quel est ton prénom ?</b> (prénom fictif accepté)`,
      { parse_mode: 'HTML', reply_markup: kb([appButton('📝 S’inscrire dans la Mini App')]) });
  });

  priv.command('help', (ctx) => ctx.reply(
    '🦋 <b>Commandes</b>\n' + COMMANDS.map(([c, d]) => `/${c} — ${h(d)}`).join('\n')
    + '\n\nLes fonctions complètes sont dans la Mini App.',
    { parse_mode: 'HTML', reply_markup: kb([appButton('🦋 Ouvrir')], [supportBtn()]) }));

  priv.command('support', (ctx) => ctx.reply(
    `🛟 Besoin d’aide ? Contacte le support Butterfly Family : ${config.supportUrl}`,
    { reply_markup: kb([supportBtn()]) }));

  priv.command('paysupport', (ctx) => ctx.reply(
    '⭐ <b>Assistance paiements</b>\n\n'
    + 'Tous les achats se font en Telegram Stars pour des biens numériques (Premium, cosmétiques).\n'
    + 'Pour un problème de paiement ou une demande de remboursement, contacte le support en précisant la date et l’objet de l’achat. '
    + 'Chaque demande est examinée ; un remboursement retire les avantages associés.\n\n'
    + `Support : ${config.supportUrl}`,
    { parse_mode: 'HTML', reply_markup: kb([supportBtn()]) }));

  // Garde : les commandes suivantes exigent un citoyen
  const needCitizen = (fn) => async (ctx) => {
    if (!ctx.state.citizen) return ctx.reply('🦋 Tu n’es pas encore citoyen. Tape /start pour t’inscrire.');
    return fn(ctx, await citizens.getMe(pool, ctx.state.user));
  };

  priv.command('profile', needCitizen((ctx, me) => {
    const c = me.citizen;
    return ctx.reply(
      `${c.avatar} <b>${h(c.pseudonym)}</b>${me.tier.tier !== 'free' ? ' 💎' : ''}\n`
      + `🪪 ${h(c.number)} · ${c.age} ans · Niveau ${c.level}\n`
      + `📍 ${h(c.flag)} ${h(c.city)} — ${h(c.district)}\n`
      + `💼 ${c.job ? `${c.job.emoji} ${h(c.job.title)}` : 'Sans emploi'}\n`
      + `❤️ ${c.needs.health} · ⚡ ${c.needs.energy} · 🍲 ${c.needs.satiety} · 🙂 ${c.needs.mood}`,
      { parse_mode: 'HTML', reply_markup: kb([appButton('👤 Mon citoyen', 'citizen')]) });
  }));

  priv.command('city', needCitizen(async (ctx, me) => {
    const city = await world.cityDetail(pool, me.citizen.cityId);
    return ctx.reply(
      `🏙️ <b>${h(city.name)}</b> — ${h(city.flag)} ${h(city.country)}\n<i>${h(city.description)}</i>\n\n`
      + `👥 Population : ${fmt(city.population)}\n💼 Emplois occupés : ${fmt(city.employed)}\n`
      + `🏦 Trésor municipal : ${fmt(city.treasury)} BC\n🧾 Impôt sur le revenu : ${city.income_tax_bps / 100} %`,
      { parse_mode: 'HTML', reply_markup: kb([appButton('🏙️ Voir ma ville', 'city')]) });
  }));

  priv.command('bank', needCitizen((ctx, me) => ctx.reply(
    `🏦 <b>Banque</b>\n💰 Disponible : ${fmt(me.citizen.balances.wallet)} BC\n🐖 Épargne : ${fmt(me.citizen.balances.savings)} BC\n🎯 Points : ${fmt(me.citizen.balances.points)}`,
    { parse_mode: 'HTML', reply_markup: kb([appButton('🏦 Ouvrir la banque', 'bank')]) })));

  priv.command('jobs', needCitizen((ctx, me) => ctx.reply(
    me.citizen.job
      ? `💼 Tu es <b>${h(me.citizen.job.title)}</b> (${fmt(me.citizen.job.daily_salary)} BC brut / jour). Pense à faire ton service du jour !`
      : '💼 Tu n’as pas encore d’emploi. Consulte les offres de ta ville.',
    { parse_mode: 'HTML', reply_markup: kb([appButton('💼 Emploi', 'jobs')]) })));

  priv.command('missions', needCitizen(async (ctx, me) => {
    const list = await missions.list(pool, me.citizen.id);
    const lines = list.map((m) => `${m.claimed ? '✅' : m.claimable ? '🎁' : '▫️'} ${h(m.title)} — ${m.progress}/${m.target}`);
    return ctx.reply(`🎯 <b>Missions</b>\n${lines.join('\n')}`,
      { parse_mode: 'HTML', reply_markup: kb([appButton('🎯 Mes missions', 'missions')]) });
  }));

  priv.command('rewards', needCitizen(async (ctx, me) => {
    const s = await rewards.status(pool, ctx.state.citizen);
    return ctx.reply(
      `🎁 <b>Récompenses</b>\nPoints : ${fmt(s.points)} / seuil ${s.minPoints}\n`
      + (s.pointsPerStar ? `Taux actuel : ${s.pointsPerStar} points = 1 ⭐\n` : 'Conversion en Stars : pas encore ouverte (vérification du mécanisme officiel en cours).\n')
      + (s.openRequest ? `Demande en cours : ${s.openRequest.status}` : ''),
      { parse_mode: 'HTML', reply_markup: kb([appButton('🎁 Récompenses', 'rewards')]) });
  }));

  for (const [cmd, label, route] of [['business', '🏢 Entreprises', 'business'], ['elections', '🗳️ Élections', 'elections'], ['travel', '✈️ Voyages', 'travel']]) {
    priv.command(cmd, (ctx) => ctx.reply(`${label} — <b>En développement</b>. Ce module arrive dans une prochaine phase.`,
      { parse_mode: 'HTML', reply_markup: kb([appButton('🦋 Ouvrir', route)]) }));
  }

  priv.command('settings', needCitizen((ctx, me) => ctx.reply(
    `⚙️ Notifications du bot : <b>${me.user.notifyEnabled ? 'activées' : 'désactivées'}</b>`,
    { parse_mode: 'HTML', reply_markup: kb(
      [{ text: me.user.notifyEnabled ? '🔕 Désactiver' : '🔔 Activer', data: `notif:${me.user.notifyEnabled ? 'off' : 'on'}` }],
      [appButton('⚙️ Paramètres', 'settings')]) })));

  priv.command('admin', async (ctx) => {
    if (!config.isAdmin(ctx.from.id)) return; // silencieux pour les non-admins
    const o = await admin.overview(pool, bot.api);
    const L = o.finance.ledger;
    return ctx.reply(
      `🛡️ <b>Administration</b>\n👥 Utilisateurs : ${o.counts.users} · Citoyens : ${o.counts.citizens} · Actifs 24 h : ${o.counts.active24h}\n`
      + `⭐ Encaissé : ${o.finance.grossStars} · Remboursé : ${o.finance.refundedStars} · Commission : ${o.finance.commissionStars}\n`
      + `🎁 Réserve : ${L.REWARD_RESERVE} · En attente : ${L.PENDING_REWARDS} · Distribué : ${L.DISTRIBUTED_REWARDS}\n`
      + `📋 Demandes à examiner : ${o.counts.rewards_to_review}\n`
      + `💰 BC en circulation : ${fmt(o.economy.supply.circulating)}`,
      { parse_mode: 'HTML', reply_markup: kb([appButton('🛡️ Tableau de bord', 'admin')]) });
  });

  // ── Callbacks ──
  bot.callbackQuery(/^notif:(on|off)$/, async (ctx) => {
    const on = ctx.match[1] === 'on';
    await pool.query('UPDATE users SET notify_enabled=$2 WHERE id=$1', [ctx.state.user.id, on]);
    await ctx.answerCallbackQuery(on ? 'Notifications activées' : 'Notifications désactivées');
    await ctx.editMessageText(`⚙️ Notifications du bot : <b>${on ? 'activées' : 'désactivées'}</b>`, { parse_mode: 'HTML' }).catch(() => {});
  });

  bot.callbackQuery(/^reg:country:(\d+)$/, async (ctx) => {
    const d = await getDraft(ctx.from.id);
    if (!d || d.step !== 'country') return ctx.answerCallbackQuery('Tape /start pour recommencer.');
    const cities = await world.citiesWithStats(pool, { countryId: Number(ctx.match[1]) });
    const open = cities.filter((c) => c.is_open);
    if (!open.length) return ctx.answerCallbackQuery('Aucune ville ouverte dans ce pays.');
    await setDraft(ctx.from.id, 'city', { ...d.data, countryId: Number(ctx.match[1]) });
    const ik = new InlineKeyboard();
    open.forEach((c, i) => { ik.text(`${c.name} (${c.population} hab.)`, `reg:city:${c.id}`); if (i % 2) ik.row(); });
    ik.row().text('⬅️ Autre pays', 'reg:back');
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(`🏙️ <b>Choisis ta ville en ${h(open[0].flag)} ${h(open[0].country)}</b>\n\n`
      + open.map((c) => `• <b>${h(c.name)}</b> — ${h(c.description)}`).join('\n'), { parse_mode: 'HTML', reply_markup: ik });
  });

  bot.callbackQuery('reg:back', async (ctx) => {
    const d = await getDraft(ctx.from.id);
    if (!d) return ctx.answerCallbackQuery('Tape /start pour recommencer.');
    await setDraft(ctx.from.id, 'country', d.data);
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(...(await countryPrompt()));
  });

  bot.callbackQuery(/^reg:city:(\d+)$/, async (ctx) => {
    const d = await getDraft(ctx.from.id);
    if (!d || d.step !== 'city') return ctx.answerCallbackQuery('Tape /start pour recommencer.');
    await setDraft(ctx.from.id, 'terms', { ...d.data, cityId: Number(ctx.match[1]) });
    await ctx.answerCallbackQuery();
    const termsUrl = config.publicUrl ? `${config.publicUrl}/terms.html` : null;
    await ctx.editMessageText(
      '📜 <b>Conditions d’utilisation et confidentialité</b>\n\n'
      + '• Butterfly Family est un jeu : les BC sont fictifs et ne sont jamais convertibles en argent réel.\n'
      + '• Nous conservons ton identifiant Telegram et les informations fictives que tu choisis. Aucun document d’identité n’est demandé.\n'
      + '• Les achats en Telegram Stars concernent des biens numériques ; les récompenses ne sont distribuées que par les mécanismes officiels Telegram, lorsqu’ils sont disponibles.\n'
      + '• Faux comptes, automatisation et manipulation sont interdits.\n\nAcceptes-tu ces conditions ?',
      { parse_mode: 'HTML', reply_markup: kb(
        [{ text: '✅ J’accepte', data: 'reg:accept' }, { text: '❌ Annuler', data: 'reg:cancel' }],
        [termsUrl && { text: '📄 Lire les conditions complètes', url: termsUrl }]) });
  });

  bot.callbackQuery('reg:cancel', async (ctx) => {
    await pool.query('DELETE FROM registration_drafts WHERE telegram_id=$1', [ctx.from.id]);
    await ctx.answerCallbackQuery();
    await ctx.editMessageText('Inscription annulée. Tape /start quand tu veux recommencer.');
  });

  bot.callbackQuery('reg:accept', async (ctx) => {
    const d = await getDraft(ctx.from.id);
    if (!d || d.step !== 'terms') return ctx.answerCallbackQuery('Tape /start pour recommencer.');
    try {
      await withTx((client) => citizens.register(client, ctx.from, { ...d.data, acceptTerms: true }));
    } catch (e) {
      if (e instanceof AppError && e.code === 'PSEUDONYM_TAKEN') {
        await setDraft(ctx.from.id, 'pseudonym', d.data);
        await ctx.answerCallbackQuery();
        return ctx.editMessageText('😕 Ce pseudonyme vient d’être pris. Envoie un autre pseudonyme :');
      }
      if (e instanceof AppError) {
        await ctx.answerCallbackQuery();
        return ctx.editMessageText(`⚠️ ${e.message}\nTape /start pour recommencer.`);
      }
      throw e;
    }
    await pool.query('DELETE FROM registration_drafts WHERE telegram_id=$1', [ctx.from.id]);
    await ctx.answerCallbackQuery('Bienvenue !');
    const me = await citizens.getMe(pool, await citizens.upsertUser(pool, ctx.from));
    await ctx.editMessageText(
      `🎉 <b>Bienvenue, citoyen ${h(me.citizen.pseudonym)} !</b>\n\n`
      + `🪪 N° ${h(me.citizen.number)}\n📍 ${h(me.citizen.address)}\n💰 ${fmt(me.citizen.balances.wallet)} BC de bienvenue\n\n`
      + 'Ton passeport est prêt. Trouve un emploi et commence ta vie 👇',
      { parse_mode: 'HTML', reply_markup: kb([appButton('🦋 Ouvrir Butterfly Family')]) });
  });

  // ── Saisie texte de l'inscription ──
  priv.on('message:text', async (ctx, next) => {
    if (ctx.message.text.startsWith('/')) return next();
    const d = await getDraft(ctx.from.id);
    if (!d || ctx.state.citizen) return next();
    const t = ctx.message.text.trim();
    const { name, pseudonym } = require('../lib/validate');
    if (d.step === 'first_name' || d.step === 'last_name') {
      const r = name.safeParse(t);
      if (!r.success) return ctx.reply('⚠️ 1 à 32 caractères : lettres, espaces, tirets, apostrophes. Réessaie :');
      if (d.step === 'first_name') {
        await setDraft(ctx.from.id, 'last_name', { firstName: r.data });
        return ctx.reply(`Enchanté, ${h(r.data)} ! <b>Quel est ton nom de famille ?</b>`, { parse_mode: 'HTML' });
      }
      await setDraft(ctx.from.id, 'pseudonym', { ...d.data, lastName: r.data });
      return ctx.reply('<b>Choisis ton pseudonyme public</b> (3 à 20 caractères, visible par tous) :', { parse_mode: 'HTML' });
    }
    if (d.step === 'pseudonym') {
      const r = pseudonym.safeParse(t);
      if (!r.success) return ctx.reply('⚠️ 3 à 20 caractères : lettres, chiffres, « _ », « . », « - ». Réessaie :');
      const taken = await pool.query('SELECT 1 FROM citizens WHERE lower(pseudonym)=lower($1)', [r.data]);
      if (taken.rowCount) return ctx.reply('😕 Ce pseudonyme est déjà pris. Essaie un autre :');
      await setDraft(ctx.from.id, 'country', { ...d.data, pseudonym: r.data });
      return ctx.reply(...(await countryPrompt()));
    }
    return ctx.reply('Utilise les boutons ci-dessus pour continuer, ou /start pour recommencer.');
  });

  priv.on('message', (ctx) => {
    if (!ctx.state.citizen) return ctx.reply('🦋 Tape /start pour devenir citoyen de Butterfly Family.');
    return ctx.reply('Tape /help pour voir les commandes.', { reply_markup: kb([appButton('🦋 Ouvrir')]) });
  });

  bot.catch((err) => {
    const e = err.error;
    if (e instanceof GrammyError) console.error('[bot] Telegram :', e.description);
    else console.error('[bot]', e);
  });

  return bot;
}

async function countryPrompt() {
  const { countries } = await world.overview(pool);
  const ik = new InlineKeyboard();
  countries.forEach((c, i) => { ik.text(`${c.flag} ${c.name}`, `reg:country:${c.id}`); if (i % 2) ik.row(); });
  const text = '🌍 <b>Choisis ton pays</b>\n\n' + countries.map((c) => `${c.flag} <b>${h(c.name)}</b> — ${h(c.description)}`).join('\n');
  return [text, { parse_mode: 'HTML', reply_markup: ik }];
}

async function getDraft(telegramId) {
  const { rows } = await pool.query('SELECT step, data FROM registration_drafts WHERE telegram_id=$1', [telegramId]);
  return rows[0] || null;
}
async function setDraft(telegramId, step, data) {
  await pool.query(
    `INSERT INTO registration_drafts(telegram_id, step, data, updated_at) VALUES ($1,$2,$3,now())
     ON CONFLICT (telegram_id) DO UPDATE SET step=EXCLUDED.step, data=EXCLUDED.data, updated_at=now()`,
    [telegramId, step, data]);
}

async function configureBot(bot) {
  await bot.api.setMyCommands(COMMANDS.map(([command, description]) => ({ command, description })));
  await bot.api.setMyDescription(
    '🦋 BUTTERFLY FAMILY — une civilisation virtuelle : deviens citoyen, travaille, épargne, fais grandir ta ville. Monnaie fictive, sans valeur réelle.').catch(() => {});
  await bot.api.setMyShortDescription('🦋 Construis ta vie. Construis ta ville. Construis ton monde.').catch(() => {});
  if (config.publicUrl) {
    await bot.api.setChatMenuButton({ menu_button: { type: 'web_app', text: '🦋 Ouvrir', web_app: { url: `${config.publicUrl}/` } } });
  }
}

module.exports = { createBot, configureBot, COMMANDS };
