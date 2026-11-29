'use strict';
// Boîte d'envoi transactionnelle : la notification n'existe que si la transaction SQL est validée,
// puis le répartiteur l'envoie via le bot.
const { pool } = require('../db/pool');

async function notify(client, userId, kind, title, body) {
  await client.query(
    'INSERT INTO notifications(user_id, kind, title, body) VALUES ($1,$2,$3,$4)', [userId, kind, title, body]);
}

async function list(client, userId, limit = 30) {
  const { rows } = await client.query(
    'SELECT id, kind, title, body, read_at, created_at FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT $2',
    [userId, limit]);
  return rows;
}

async function markAllRead(client, userId) {
  await client.query('UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL', [userId]);
}

/** Envoie les notifications en attente. sendFn(telegramId, text) */
async function dispatchPending(sendFn, batch = 25) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT n.id, n.title, n.body, u.telegram_id, u.notify_enabled
         FROM notifications n JOIN users u ON u.id = n.user_id
        WHERE n.sent_at IS NULL ORDER BY n.id LIMIT $1 FOR UPDATE OF n SKIP LOCKED`, [batch]);
    for (const n of rows) {
      if (n.notify_enabled) {
        try {
          await sendFn(n.telegram_id, `<b>${escapeHtml(n.title)}</b>\n${escapeHtml(n.body)}`);
        } catch (e) {
          console.warn(`[notif] échec d'envoi ${n.id} : ${e.message}`);
        }
      }
      await client.query('UPDATE notifications SET sent_at=now() WHERE id=$1', [n.id]);
    }
    await client.query('COMMIT');
    return rows.length;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

module.exports = { notify, list, markAllRead, dispatchPending, escapeHtml };
