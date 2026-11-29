'use strict';
async function get(client, key, def = null) {
  const { rows } = await client.query('SELECT value FROM settings WHERE key=$1', [key]);
  return rows[0] ? rows[0].value : def;
}
async function set(client, key, value) {
  await client.query(
    `INSERT INTO settings(key, value, updated_at) VALUES ($1,$2,now())
     ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`, [key, JSON.stringify(value)]);
}
module.exports = { get, set };
